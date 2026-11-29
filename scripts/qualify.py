"""Execute the fixed qualification matrix, retaining raw solver/simulator inputs."""

import argparse
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cabinet.execution import VARIANTS
from cabinet.toolchain import ROOT, save_json
from scripts.run_case import run_case


def matrix():
    rows = []
    for seed, cycles in ((2606, 1024), (17, 512), (4294967295, 512)):
        rows.append(
            (
                f"simulation-correct-{seed}",
                {
                    "variant": "correct",
                    "mode": "simulation",
                    "seed": seed,
                    "cycles": cycles,
                    "depth": 16,
                },
            )
        )
    for variant in VARIANTS:
        if variant != "correct":
            rows.append(
                (
                    f"simulation-{variant}",
                    {
                        "variant": variant,
                        "mode": "simulation",
                        "seed": 2606,
                        "cycles": 64,
                        "depth": 16,
                    },
                )
            )
        rows.append(
            (
                f"bounded-{variant}",
                {
                    "variant": variant,
                    "mode": "bounded",
                    "seed": 2606,
                    "cycles": 512,
                    "depth": 16,
                },
            )
        )
    rows.append(
        (
            "cover-correct",
            {
                "variant": "correct",
                "mode": "cover",
                "seed": 2606,
                "cycles": 512,
                "depth": 12,
            },
        )
    )
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "docs/validation/cases")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=False)
    summaries = []
    for name, config in matrix():
        print(f"Executing {name}", flush=True)
        report = run_case(config, args.output / name)
        expected = (
            "covered"
            if config["mode"] == "cover"
            else "passed"
            if config["mode"] == "simulation" and config["variant"] == "correct"
            else "bounded-pass"
            if config["variant"] == "correct"
            else "counterexample"
        )
        if report["outcome"] != expected:
            raise AssertionError(f"{name}: {report['outcome']} != {expected}")
        summaries.append({"name": name, "config": config, "outcome": report["outcome"]})
    verified = subprocess.run(
        [
            "node",
            str(ROOT / "scripts/verify.mjs"),
            *[str(args.output / name) for name, _ in matrix()],
        ],
        check=True,
        capture_output=True,
        text=True,
        timeout=45,
    )
    (args.output.parent / "independent-vcd.json").write_text(
        verified.stdout, encoding="utf-8", newline="\n"
    )
    save_json(
        args.output.parent / "qualification.json",
        {
            "schema": 1,
            "verified_at": datetime.now(timezone.utc).isoformat(),
            "cases": summaries,
            "limits": "SMT bounded safety through 16 steps, not unbounded correctness. Simulation clock values are logical testbench units, not achieved hardware timing.",
        },
    )
    print(f"{len(summaries)} actual-tool cases and independent VCD replay passed")


if __name__ == "__main__":
    main()
