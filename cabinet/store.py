"""Single-owner SQLite run catalog, with fenced publication after cancellation."""

import hashlib
import json
import os
import re
import sqlite3
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path

from .execution import LOADED_SOURCES, configuration
from .owned import OwnedWorker, worker_command
from .toolchain import ROOT, save_json, sha, sources


class Conflict(ValueError):
    pass


def now():
    return datetime.now(timezone.utc).isoformat()


class Store:
    def __init__(self, directory):
        self.directory = Path(directory).resolve()
        self.directory.mkdir(parents=True, exist_ok=True)
        self.runs = self.directory / "runs"
        self.runs.mkdir(exist_ok=True)
        self.lock_file = (self.directory / "owner.lock").open("a+b")
        self.lock_file.seek(0)
        try:
            if os.name == "nt":
                import msvcrt

                msvcrt.locking(self.lock_file.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(self.lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
            if os.fstat(self.lock_file.fileno()).st_size == 0:
                self.lock_file.write(b"1")
                self.lock_file.flush()
        except OSError:
            self.lock_file.close()
            raise Conflict("Workspace is already owned by another service") from None
        self.lock = threading.RLock()
        try:
            self.db = self._open_catalog()
        except BaseException:
            self.lock_file.close()
            raise
        self.thread = None
        self.threads = []
        self.worker = None
        self.closed = False

    def _open_catalog(self):
        database = None
        try:
            database = sqlite3.connect(
                self.directory / "catalog.sqlite",
                check_same_thread=False,
                isolation_level=None,
            )
            database.row_factory = sqlite3.Row
            database.execute("PRAGMA journal_mode=WAL")
            database.execute("PRAGMA synchronous=FULL")
            database.executescript("""
                CREATE TABLE IF NOT EXISTS runs (
                    id TEXT PRIMARY KEY, request_key TEXT NOT NULL UNIQUE,
                    config TEXT NOT NULL, created TEXT NOT NULL, finished TEXT,
                    state TEXT NOT NULL, outcome TEXT, error TEXT,
                    report_sha TEXT, pid INTEGER
                );
            """)
            database.execute(
                "UPDATE runs SET state='interrupted',finished=?,error='Service stopped before durable result publication' WHERE state IN ('queued','running')",
                (now(),),
            )
            return database
        except BaseException:
            if database is not None:
                database.close()
            raise

    def list(self):
        with self.lock:
            return [
                self._decode(row)
                for row in self.db.execute("SELECT * FROM runs ORDER BY created DESC,id DESC")
            ]

    @staticmethod
    def _decode(row):
        result = dict(row)
        result["config"] = json.loads(result["config"])
        return result

    def get(self, identifier):
        if not isinstance(identifier, str) or not re.fullmatch(r"[0-9a-f]{32}", identifier):
            raise ValueError("Invalid run ID")
        with self.lock:
            row = self.db.execute("SELECT * FROM runs WHERE id=?", (identifier,)).fetchone()
            if row is None:
                raise KeyError(identifier)
            result = self._decode(row)
            if row["state"] == "completed":
                path = self.runs / identifier / "report.json"
                data = path.read_bytes()
                if hashlib.sha256(data).hexdigest() != row["report_sha"]:
                    raise ValueError("Retained report integrity check failed")
                result["report"] = json.loads(data)
            return result

    def submit(self, config, request_key):
        config = configuration(config)
        if sources() != LOADED_SOURCES:
            raise Conflict(
                "Backend source changed after service startup; restart before submitting"
            )
        if not isinstance(request_key, str) or not re.fullmatch(
            r"[A-Za-z0-9_-]{1,64}", request_key
        ):
            raise ValueError(
                "Request key must contain 1–64 ASCII letters, digits, underscores or hyphens"
            )
        encoded = json.dumps(config, sort_keys=True, separators=(",", ":"))
        with self.lock:
            if self.closed:
                raise Conflict("Service is closing")
            old = self.db.execute(
                "SELECT * FROM runs WHERE request_key=?", (request_key,)
            ).fetchone()
            if old:
                if old["config"] != encoded:
                    raise Conflict("Request key is already bound to different inputs")
                return self._decode(old)
            if self.db.execute(
                "SELECT count(*) FROM runs WHERE state IN ('queued','running')"
            ).fetchone()[0]:
                raise Conflict("One tool run is already active; cancel or wait for it")
            if self.db.execute("SELECT count(*) FROM runs").fetchone()[0] >= 128:
                raise Conflict("This bounded workspace contains 128 runs; use a new workspace")
            identifier = uuid.uuid4().hex
            work = self.runs / identifier
            work.mkdir()
            save_json(work / "request.json", config)
            self.db.execute(
                "INSERT INTO runs(id,request_key,config,created,state) VALUES(?,?,?,?, 'queued')",
                (identifier, request_key, encoded, now()),
            )
            self.thread = threading.Thread(target=self._work, args=(identifier,), daemon=False)
            self.threads.append(self.thread)
            self.thread.start()
            return self.get(identifier)

    def _work(self, identifier):
        work = self.runs / identifier
        worker = None
        try:
            with (work / "worker.log").open("wb") as log:
                with self.lock:
                    state = self.db.execute(
                        "SELECT state FROM runs WHERE id=?", (identifier,)
                    ).fetchone()[0]
                    if state != "queued" or self.closed:
                        return
                    worker = OwnedWorker(worker_command(work), cwd=ROOT, stdout=log, stderr=log)
                    self.worker = worker
                    self.db.execute(
                        "UPDATE runs SET state='running',pid=? WHERE id=?",
                        (worker.process.pid, identifier),
                    )
                deadline = time.monotonic() + 145
                while worker.process.poll() is None:
                    if time.monotonic() > deadline:
                        raise TimeoutError("Owned worker exceeded 145 seconds")
                    time.sleep(0.05)
                if worker.process.returncode:
                    error = work / "error.json"
                    payload = (
                        json.loads(error.read_text(encoding="utf-8"))
                        if error.exists()
                        else {
                            "type": "WorkerExit",
                            "message": f"Worker exited {worker.process.returncode}",
                        }
                    )
                    if payload["type"] == "TimeoutError":
                        raise TimeoutError(payload["message"])
                    raise RuntimeError(payload["message"])
                data = (work / "report.json").read_bytes()
                report = json.loads(data)
                for name, metadata in report["artifacts"].items():
                    path = work / name
                    if Path(name).name != name or sha(path) != metadata["sha256"]:
                        raise ValueError("Artifact changed before result publication")
                with self.lock:
                    # Only the still-running row may publish. Cancellation wins
                    # if it committed first, even if a report file already exists.
                    self.db.execute(
                        "UPDATE runs SET state='completed',outcome=?,finished=?,report_sha=? WHERE id=? AND state='running'",
                        (
                            report["outcome"],
                            now(),
                            hashlib.sha256(data).hexdigest(),
                            identifier,
                        ),
                    )
        except BaseException as error:
            with self.lock:
                self.db.execute(
                    "UPDATE runs SET state=?,error=?,finished=? WHERE id=? AND state IN ('queued','running')",
                    (
                        "timeout" if isinstance(error, TimeoutError) else "failed",
                        str(error)[:2000],
                        now(),
                        identifier,
                    ),
                )
        finally:
            if worker:
                worker.close()
            with self.lock:
                if self.worker is worker:
                    self.worker = None

    def cancel(self, identifier):
        with self.lock:
            item = self.get(identifier)
            if item["state"] in ("queued", "running"):
                self.db.execute(
                    "UPDATE runs SET state='cancelled',finished=?,error='Cancelled by operator before result publication' WHERE id=?",
                    (now(), identifier),
                )
                if self.worker:
                    self.worker.close()
            return self.get(identifier)

    def artifact(self, identifier, name):
        item = self.get(identifier)
        if item["state"] != "completed":
            raise Conflict("Only completed, integrity-checked artifacts are downloadable")
        if name == "report.json":
            return (self.runs / identifier / name).read_bytes()
        metadata = item["report"]["artifacts"].get(name)
        if metadata is None or Path(name).name != name:
            raise KeyError(name)
        path = self.runs / identifier / name
        data = path.read_bytes()
        if len(data) != metadata["bytes"] or hashlib.sha256(data).hexdigest() != metadata["sha256"]:
            raise ValueError("Artifact integrity check failed")
        return data

    def close(self):
        with self.lock:
            if self.closed:
                return
            self.closed = True
            self.db.execute(
                "UPDATE runs SET state='interrupted',error='Service shutdown interrupted active work',finished=? WHERE state IN ('queued','running')",
                (now(),),
            )
            if self.worker:
                self.worker.close()
        for thread in self.threads:
            thread.join(timeout=10)
            if thread.is_alive():
                raise RuntimeError("Worker did not stop; keeping catalog ownership open")
        self.db.close()
        if os.name == "nt":
            import msvcrt

            self.lock_file.seek(0)
            msvcrt.locking(self.lock_file.fileno(), msvcrt.LK_UNLCK, 1)
        self.lock_file.close()
