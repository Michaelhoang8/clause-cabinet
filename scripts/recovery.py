"""Real service-process kill/restart and cancellation drill in a fresh workspace."""

import argparse
import json
import os
import re
import sqlite3
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cabinet.toolchain import ROOT, save_json, sources


def request(base, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    query = urllib.request.Request(
        base + path, data=data, headers={"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(query, timeout=5) as response:
        return json.load(response)


def alive(pid):
    if os.name == "nt":
        import ctypes
        from ctypes import wintypes

        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        kernel.OpenProcess.restype = wintypes.HANDLE
        kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        handle = kernel.OpenProcess(0x100000, False, pid)
        if not handle:
            return False
        try:
            return kernel.WaitForSingleObject(handle, 0) == 258
        finally:
            kernel.CloseHandle(handle)
    status = Path(f"/proc/{pid}/stat")
    if status.exists() and status.read_text().rsplit(")", 1)[1].split()[0] == "Z":
        return False
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False


def wait_for(condition, seconds=15):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        value = condition()
        if value:
            return value
        time.sleep(0.02)
    raise TimeoutError("Drill condition did not occur before its deadline")


def launch(workspace, log_path):
    log = log_path.open("wb")
    process = subprocess.Popen(
        [
            sys.executable,
            "-B",
            "-m",
            "cabinet.server",
            "--port",
            "0",
            "--workspace",
            str(workspace),
        ],
        cwd=ROOT,
        stdout=log,
        stderr=log,
    )
    try:
        match = wait_for(
            lambda: re.search(r"http://127\.0\.0\.1:\d+", log_path.read_text(encoding="utf-8"))
        )
        return process, log, match[0]
    except BaseException:
        process.kill()
        process.wait(5)
        log.close()
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "docs/validation/recovery.json")
    args = parser.parse_args()
    workspace = ROOT / ".runtime" / ("recovery-" + uuid.uuid4().hex)
    workspace.mkdir(parents=True)
    processes, logs = [], []
    config = {"variant": "correct", "mode": "bounded", "seed": 2606, "cycles": 64, "depth": 16}
    try:
        first, log, base = launch(workspace, workspace / "first.log")
        processes.append(first)
        logs.append(log)
        item = request(base, "/api/runs", {"request_key": "kill-during-solver", "config": config})
        identifier = item["id"]
        solver = workspace / "runs" / identifier / "solver.log"
        wait_for(lambda: solver.exists() and solver.stat().st_size > 0)
        before = request(base, f"/api/runs/{identifier}")
        assert before["state"] == "running", before
        first.kill()
        first.wait(5)
        wait_for(lambda: not alive(before["pid"]), 8)
        with sqlite3.connect(workspace / "catalog.sqlite") as db:
            after_kill = db.execute(
                "SELECT state,report_sha FROM runs WHERE id=?", (identifier,)
            ).fetchone()
        assert after_kill == ("running", None), after_kill
        second, log2, base2 = launch(workspace, workspace / "second.log")
        processes.append(second)
        logs.append(log2)
        recovered = request(base2, f"/api/runs/{identifier}")
        assert recovered["state"] == "interrupted" and "report" not in recovered
        try:
            request(base2, f"/api/runs/{identifier}/artifacts/report.json")
            raise AssertionError("Interrupted report became downloadable")
        except urllib.error.HTTPError as error:
            assert error.code == 409
        retry = request(base2, "/api/runs", {"request_key": "kill-during-solver", "config": config})
        assert retry["id"] == identifier and retry["state"] == "interrupted"
        clean = request(
            base2,
            "/api/runs",
            {"request_key": "fresh-after-restart", "config": {**config, "mode": "simulation"}},
        )

        def finished():
            result = request(base2, f"/api/runs/{clean['id']}")
            return result if result["state"] not in ("queued", "running") else None

        complete = wait_for(finished, 30)
        assert complete["state"] == "completed" and complete["outcome"] == "passed"
        cancel = request(
            base2, "/api/runs", {"request_key": "actual-cancellation", "config": config}
        )
        cancel_solver = workspace / "runs" / cancel["id"] / "solver.log"
        wait_for(lambda: cancel_solver.exists() and cancel_solver.stat().st_size > 0)
        cancelling = request(base2, f"/api/runs/{cancel['id']}")
        cancelled = request(base2, f"/api/runs/{cancel['id']}/cancel", {})
        assert cancelled["state"] == "cancelled"
        wait_for(lambda: not alive(cancelling["pid"]), 8)
        final = request(base2, f"/api/runs/{cancel['id']}")
        assert final["state"] == "cancelled" and "report" not in final
        save_json(
            args.output,
            {
                "schema": 1,
                "sources": sources(),
                "platform": sys.platform,
                "first_service_pid": first.pid,
                "second_service_pid": second.pid,
                "killed_worker_pid": before["pid"],
                "cancelled_worker_pid": cancelling["pid"],
                "worker_exit_verified": True,
                "before_kill": before,
                "catalog_after_kill": {"state": after_kill[0], "report_sha": after_kill[1]},
                "after_restart": recovered,
                "exact_retry": retry,
                "fresh_run": {key: value for key, value in complete.items() if key != "report"},
                "cancellation": final,
                "solver_observation": solver.read_text(encoding="utf-8")[-2000:],
                "limits": "Forced process termination and owned worker cleanup; not a power-loss, filesystem-fault or physical hardware test.",
            },
        )
        print(
            "Actual process kill/restart, exact request retry, fresh simulation and solver cancellation passed"
        )
    finally:
        for process in reversed(processes):
            if process.poll() is None:
                process.kill()
            process.wait(5)
        for log in logs:
            log.close()


if __name__ == "__main__":
    main()
