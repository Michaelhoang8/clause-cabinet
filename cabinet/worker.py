"""Internal gated worker. Never publish a report after its owner disappears."""

import json
import os
import signal
import sys
import threading
from pathlib import Path

from .execution import execute
from .toolchain import save_json


def watch_owner(cancel):
    while os.read(sys.stdin.fileno(), 64):
        pass
    cancel.set()
    if os.name != "nt":
        # Owner loss invalidates publication and immediately ends all descendants.
        os.killpg(os.getpgrp(), signal.SIGKILL)


def main():
    gate = bytearray()
    while len(gate) < 6:
        chunk = os.read(sys.stdin.fileno(), 1)
        if not chunk:
            return 2
        gate.extend(chunk)
    if gate != b"START\n":
        return 2
    work = Path(sys.argv[1])
    cancel = threading.Event()

    threading.Thread(target=watch_owner, args=(cancel,), daemon=True).start()
    try:
        config = json.loads((work / "request.json").read_text(encoding="utf-8"))
        execute(config, work, cancel)
        return 0
    except BaseException as error:
        save_json(
            work / "error.json",
            {"type": type(error).__name__, "message": str(error)[:2000]},
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
