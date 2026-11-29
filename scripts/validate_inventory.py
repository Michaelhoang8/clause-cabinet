"""Verify retained source/artifact bindings, image inventory and local doc links."""

import argparse
import json
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cabinet.toolchain import ROOT, save_json, sha, sources


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    cases = sorted((ROOT / "docs/validation/cases").iterdir())
    if len(cases) != 13:
        raise ValueError("Expected the complete thirteen-case matrix")
    result = subprocess.run(
        ["node", str(ROOT / "scripts/verify.mjs"), *map(str, cases)],
        check=True,
        capture_output=True,
        text=True,
        timeout=45,
    )
    verified = json.loads(result.stdout)
    for filename in ["recovery.json", "linux-ownership.json"]:
        report = json.loads((ROOT / "docs/validation" / filename).read_text(encoding="utf-8"))
        for name, expected in report["sources"].items():
            if sha(ROOT / name) != expected:
                raise ValueError(f"Changed evidence source: {filename}: {name}")
    manifest = json.loads((ROOT / "docs/screenshots/manifest.json").read_text(encoding="utf-8"))
    for name, expected in manifest["ui_sources"].items():
        if sha(ROOT / name) != expected:
            raise ValueError(f"Screenshot UI source changed: {name}")
    images = manifest["screenshots"]
    if len(images) != 11 or len({image["file"] for image in images}) != 11:
        raise ValueError("Expected eleven distinct screenshot records")
    for image in images:
        path = ROOT / image["file"]
        if path.stat().st_size != image["bytes"] or sha(path) != image["sha256"]:
            raise ValueError(f"Changed screenshot: {path.name}")
    embedded = re.findall(
        r"!\[[^]]*\]\((docs/screenshots/[^)]+)\)", (ROOT / "README.md").read_text(encoding="utf-8")
    )
    if set(embedded) != {image["file"] for image in images}:
        raise ValueError("README must embed every retained screenshot")
    browser = ROOT / "docs/validation/browser"
    oracle = json.loads((browser / "independent-browser-oracle.json").read_text(encoding="utf-8"))
    if len(oracle["browser_download_bindings"]) != 4:
        raise ValueError("Expected four native report downloads")
    for binding in oracle["browser_download_bindings"]:
        path = ROOT / binding["download"]
        if sha(path) != binding["sha256"]:
            raise ValueError("Native browser download changed")
        report = json.loads(path.read_text(encoding="utf-8"))
        if report["sources"] != sources():
            raise ValueError("Browser evidence source binding differs")
    for vcd, report_name in [
        ("simulation.vcd", "simulation-report.json"),
        ("counterexample.vcd", "admission-report.json"),
    ]:
        report = json.loads((browser / report_name).read_text(encoding="utf-8"))
        if sha(browser / vcd) != report["artifacts"][vcd]["sha256"]:
            raise ValueError("Downloaded VCD does not match its report")
    for base, name in [
        (ROOT / "web/fonts", "provenance.json"),
        (ROOT / "docs/licenses", "manifest.json"),
    ]:
        records = json.loads((base / name).read_text(encoding="utf-8"))["files"]
        for record in records:
            if sha(base / record["file"]) != record["sha256"]:
                raise ValueError("License/font provenance mismatch")
    docs = [ROOT / "README.md", ROOT / "legacy/README.md", *sorted((ROOT / "docs").glob("*.md"))]
    for document in docs:
        for target in re.findall(r"\]\(([^)]+)\)", document.read_text(encoding="utf-8")):
            if "://" in target or target.startswith("#"):
                continue
            if not (document.parent / target.split("#")[0]).exists():
                raise ValueError(f"Broken local documentation link: {document.name}: {target}")
    paths = []
    for directory in ["cabinet", "rtl", "formal", "sim", "scripts", "tests", "web", ".github"]:
        paths.extend(
            p for p in (ROOT / directory).rglob("*") if p.is_file() and "__pycache__" not in p.parts
        )
    paths += docs + [
        ROOT / name
        for name in [
            "LICENSE",
            ".gitattributes",
            ".gitignore",
            "package.json",
            "pyproject.toml",
            "docs/job-source.json",
            "docs/toolchain-release.json",
            "docs/toolchain.json",
        ]
    ]
    inventory = {p.relative_to(ROOT).as_posix(): sha(p) for p in sorted(set(paths))}
    output = {
        "schema": 1,
        "verified_at": datetime.now(timezone.utc).isoformat(),
        "source_inventory": inventory,
        "actual_tool_cases": len(verified["results"]),
        "independently_replayed_states": sum(
            item["observed_cycles"] for item in verified["results"]
        ),
        "screenshots": len(images),
        "embedded_screenshots": len(set(embedded)),
        "native_report_downloads": 4,
        "native_vcd_downloads": 2,
        "session_test_results": {
            "python_core": 13,
            "node_total": 24,
            "node_legacy_included": 10,
            "legacy_python_http": 1,
        },
        "scope": "This finalizer rechecked source identities, all retained VCD cases, browser download bindings, image/font/license hashes and documentation links. Test counts describe successful executions retained in the task session; this finalizer does not rerun those test suites.",
    }
    if args.report:
        save_json(args.report, output)
    print(
        json.dumps(
            {key: value for key, value in output.items() if key != "source_inventory"}, indent=2
        )
    )


if __name__ == "__main__":
    main()
