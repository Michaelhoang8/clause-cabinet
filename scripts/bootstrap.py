"""Download and verify the pinned official OSS CAD Suite into .runtime only."""

import platform
import sys
import tarfile
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cabinet.toolchain import ASSETS, RELEASE, ROOT, Tools, save_json, sha


def main():
    if platform.machine().lower() not in ("amd64", "x86_64"):
        raise SystemExit("This pinned setup supports Windows/Linux x86-64 only.")
    asset = ASSETS.get(platform.system())
    if asset is None:
        raise SystemExit("This pinned setup supports Windows/Linux x86-64 only.")
    runtime = ROOT / ".runtime"
    runtime.mkdir(exist_ok=True)
    archive = runtime / asset["name"]
    url = f"https://github.com/YosysHQ/oss-cad-suite-build/releases/download/{RELEASE}/{asset['name']}"
    if not archive.exists():
        temporary = archive.with_suffix(".download")
        with (
            urllib.request.urlopen(url, timeout=60) as source,
            temporary.open("wb") as destination,
        ):
            total = 0
            while chunk := source.read(1024 * 1024):
                total += len(chunk)
                if total > asset["bytes"]:
                    raise ValueError("Archive exceeded published size")
                destination.write(chunk)
        temporary.replace(archive)
    if archive.stat().st_size != asset["bytes"] or sha(archive) != asset["sha256"]:
        raise ValueError("Archive does not match pinned official release digest")
    marker = runtime / "toolchain.json"
    if not marker.exists():
        with tarfile.open(archive) as source:
            source.extractall(runtime, filter="data")
    tools = Tools()
    provenance = {"url": url, "archive": asset, **tools.provenance()}
    save_json(marker, provenance)
    print(f"Verified {asset['name']}")
    for name, version in provenance["versions"].items():
        print(f"{name}: {version}")


if __name__ == "__main__":
    main()
