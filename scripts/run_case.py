"""Run one owned tool experiment without the HTTP service."""

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cabinet.execution import configuration
from cabinet.owned import OwnedWorker, worker_command
from cabinet.toolchain import ROOT, save_json


def run_case(config, destination):
    config = configuration(config)
    destination = Path(destination).resolve()
    destination.mkdir(parents=True, exist_ok=False)
    save_json(destination / "request.json", config)
    with (destination / "worker.log").open("wb") as log:
        worker = OwnedWorker(worker_command(destination), cwd=ROOT, stdout=log, stderr=log)
        try:
            result = worker.process.wait(timeout=150)
        finally:
            worker.close()
    if result:
        error = destination / "error.json"
        raise RuntimeError(
            error.read_text(encoding="utf-8")
            if error.exists()
            else f"Worker exited {result}; inspect worker.log"
        )
    return json.loads((destination / "report.json").read_text(encoding="utf-8"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--variant", default="correct")
    parser.add_argument("--mode", default="simulation")
    parser.add_argument("--seed", type=int, default=2606)
    parser.add_argument("--cycles", type=int, default=512)
    parser.add_argument("--depth", type=int, default=12)
    parser.add_argument("--output", type=Path, required=True)
    args = vars(parser.parse_args())
    destination = args.pop("output")
    report = run_case(args, destination)
    print(
        json.dumps(
            {
                "outcome": report["outcome"],
                "traces": len(report["traces"]),
                "failures": [trace["first_failure"] for trace in report["traces"]],
            }
        )
    )


if __name__ == "__main__":
    main()
