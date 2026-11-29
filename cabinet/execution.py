"""Actual compiler, simulator and SMT processes, with bounded owned lifetimes."""

import random
import shutil
import subprocess
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

from .toolchain import ROOT, Tools, save_json, sha, sources
from .trace import analyze, cycles_from_vcd

LOADED_SOURCES = sources()
VARIANTS = {
    "correct": 0,
    "stalled-head": 1,
    "biased-arbiter": 2,
    "ignored-flush": 3,
    "no-admission": 4,
}
EXPECTED_FAILURE = {
    "stalled-head": "order",
    "biased-arbiter": "round_robin",
    "ignored-flush": "count",
    "no-admission": "admission",
}


def configuration(value):
    if type(value) is not dict or set(value) != {
        "variant",
        "mode",
        "seed",
        "cycles",
        "depth",
    }:
        raise ValueError("Expected exactly variant, mode, seed, cycles and depth")
    if not isinstance(value["variant"], str) or value["variant"] not in VARIANTS:
        raise ValueError("Unknown RTL variant")
    if value["mode"] not in ("simulation", "bounded", "cover"):
        raise ValueError("Unknown execution mode")
    for name, low, high in (
        ("seed", 0, 4294967295),
        ("cycles", 64, 8192),
        ("depth", 8, 16),
    ):
        if type(value[name]) is not int or not low <= value[name] <= high:
            raise ValueError(f"{name} must be an integer in {low}..{high}")
    if value["mode"] == "cover" and value["variant"] != "correct":
        raise ValueError("Cover witnesses are enabled for the correct variant only")
    return dict(value)


def offers(seed, cycles):
    random_source = random.Random(seed)
    result = []
    for cycle in range(cycles):
        # Directed prefix guarantees stalls, full exchange, contention and a
        # nonempty flush before seeded traffic. Offers are held by the SV driver
        # until the DUT actually accepts them, even for faulty variants.
        if cycle == 0:
            reset, flush, av, bv, ready = 1, 0, 0, 0, 0
        elif cycle < 7:
            reset, flush, av, bv, ready = 0, 0, 1, 1, 0
        elif cycle < 16:
            reset, flush, av, bv, ready = 0, 0, 1, 1, 1
        elif cycle == 16:
            reset, flush, av, bv, ready = 0, 1, 1, 1, 1
        elif cycle >= cycles - 8:
            reset, flush, av, bv, ready = 0, 0, 0, 0, 1
        else:
            reset = int(cycle % 257 == 0)
            flush = int(random_source.randrange(43) == 0 and not reset)
            av, bv = (int(random_source.random() < 0.72) for _ in range(2))
            ready = int(random_source.random() < 0.61)
        result.append(
            [
                reset,
                flush,
                av,
                random_source.randrange(256),
                bv,
                random_source.randrange(256),
                ready,
            ]
        )
    return result


def command(argv, work, env, log, cancel, timeout):
    start = time.monotonic()
    with Path(log).open("wb") as output:
        process = subprocess.Popen(
            argv,
            cwd=work,
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=output,
            stderr=subprocess.STDOUT,
        )
        try:
            while process.poll() is None:
                if cancel.is_set():
                    raise InterruptedError("Run cancelled")
                if time.monotonic() - start > timeout:
                    raise TimeoutError(f"Tool exceeded {timeout} seconds")
                if Path(log).stat().st_size > 8 * 1024 * 1024:
                    raise RuntimeError("Tool log exceeded 8 MiB")
                time.sleep(0.03)
            return {
                "argv": argv,
                "returncode": process.returncode,
                "seconds": round(time.monotonic() - start, 6),
            }
        finally:
            if process.poll() is None:
                process.kill()
            process.wait(timeout=10)
            # The outer worker's job/process group owns compiler/solver children.
            # Its parent closes that ownership after this worker has exited.


def execute(config, work, cancel=None):
    config = configuration(config)
    cancel = cancel or threading.Event()
    work = Path(work).resolve()
    work.mkdir(parents=True, exist_ok=True)
    tools = Tools()
    started = datetime.now(timezone.utc).isoformat()
    source_hashes = sources()
    if source_hashes != LOADED_SOURCES:
        raise RuntimeError("Source changed after worker import; restart before execution")
    tool_identity = tools.provenance()
    for source in ("rtl/stream_queue.sv", "formal/contract.sv", "sim/testbench.sv"):
        shutil.copyfile(ROOT / source, work / Path(source).name)
    records = []
    variant = VARIANTS[config["variant"]]
    mode = config["mode"]
    traces = []
    if mode == "simulation":
        stimuli = offers(config["seed"], config["cycles"])
        (work / "offers.txt").write_text(
            "".join(" ".join(map(str, row)) + "\n" for row in stimuli), encoding="utf-8"
        )
        records.append(
            command(
                [
                    str(tools.exe("iverilog")),
                    "-g2012",
                    "-s",
                    "testbench",
                    f"-Ptestbench.BUG={variant}",
                    "-o",
                    "simulation.vvp",
                    "stream_queue.sv",
                    "testbench.sv",
                ],
                work,
                tools.env,
                work / "compile.log",
                cancel,
                30,
            )
        )
        if records[-1]["returncode"]:
            raise RuntimeError("Icarus compilation failed; inspect compile.log")
        records.append(
            command(
                [
                    str(tools.exe("vvp")),
                    "simulation.vvp",
                    "+stimuli=offers.txt",
                    "+samples=samples.csv",
                    "+vcd=simulation.vcd",
                ],
                work,
                tools.env,
                work / "simulation.log",
                cancel,
                30,
            )
        )
        if records[-1]["returncode"]:
            raise RuntimeError("RTL simulation failed; inspect simulation.log")
        rows = cycles_from_vcd(work / "simulation.vcd", mode, config["cycles"])
        trace = analyze(rows)
        trace.update({"file": "simulation.vcd", "kind": "observed simulation"})
        traces.append(trace)
        outcome = "counterexample" if trace["violations"] else "passed"
    else:
        script = (
            "read_verilog -formal -sv stream_queue.sv contract.sv; "
            f"hierarchy -top contract -chparam BUG {variant}; "
            "prep -top contract; flatten; async2sync; formalff -clk2ff; dffunmap; "
            "write_smt2 -wires model.smt2"
        )
        records.append(
            command(
                [str(tools.exe("yosys")), "-Q", "-T", "-p", script],
                work,
                tools.env,
                work / "compile.log",
                cancel,
                30,
            )
        )
        if records[-1]["returncode"]:
            raise RuntimeError("Yosys translation failed; inspect compile.log")
        arguments = tools.smtbmc() + [
            "-s",
            "yices",
            "-t",
            str(config["depth"]),
            "--dump-vcd",
            "witness%.vcd" if mode == "cover" else "counterexample.vcd",
        ]
        if mode == "cover":
            arguments += ["-c"]
        records.append(
            command(
                arguments + ["model.smt2"],
                work,
                tools.env,
                work / "solver.log",
                cancel,
                90,
            )
        )
        log = (work / "solver.log").read_text(encoding="utf-8")
        if "Status: PASSED" in log and records[-1]["returncode"] == 0:
            outcome = "covered" if mode == "cover" else "bounded-pass"
        elif mode == "bounded" and "Status: FAILED" in log and records[-1]["returncode"] == 1:
            outcome = "counterexample"
        else:
            raise RuntimeError(
                "Solver did not produce a complete recognized result; inspect solver.log"
            )
        for vcd in sorted(work.glob("*.vcd")):
            trace = analyze(cycles_from_vcd(vcd, "formal"))
            trace.update(
                {
                    "file": vcd.name,
                    "kind": "cover witness" if mode == "cover" else "solver counterexample",
                }
            )
            traces.append(trace)
        if outcome == "counterexample" and not any(t["violations"] for t in traces):
            raise RuntimeError("Solver failure was not reproduced by the executable trace contract")
        if mode == "cover" and (len(traces) != 3 or any(t["violations"] for t in traces)):
            raise RuntimeError("Expected three independently checked cover witnesses")
    if cancel.is_set():
        raise InterruptedError("Run cancelled before publication")
    if any(v["property"] == "source_assumption" for trace in traces for v in trace["violations"]):
        outcome = "invalid-assumptions"
    if source_hashes != sources():
        raise RuntimeError("Source changed during execution; result is not publishable")
    if tools.provenance() != tool_identity:
        raise RuntimeError("Tool binaries changed during execution; result is not publishable")
    inventory = {
        p.name: {"sha256": sha(p), "bytes": p.stat().st_size}
        for p in sorted(work.iterdir())
        if p.is_file() and p.suffix in (".log", ".vcd", ".sv", ".csv", ".txt", ".smt2")
    }
    report = {
        "schema": 1,
        "started_at": started,
        "finished_at": datetime.now(timezone.utc).isoformat(),
        "config": config,
        "outcome": outcome,
        "tools": tool_identity,
        "sources": source_hashes,
        "commands": records,
        "traces": traces,
        "artifacts": inventory,
        "assumptions": [
            "Synchronous single clock; first sampled cycle asserts reset.",
            "A stalled producer keeps valid and data stable unless reset or flush occurs.",
            "Reset/flush discard queued words and suppress all handshakes.",
            "No eventual-ready assumption: fairness is counted in accepted competitors.",
        ],
        "scope": "Four entries, two producers, eight payload bits plus one source bit. Bounded safety only; no physical timing or unbounded liveness claim.",
    }
    save_json(work / "report.json", report)
    return report
