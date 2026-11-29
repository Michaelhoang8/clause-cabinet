"""Pinned portable tools; only child-process environment variables are changed."""

import hashlib
import json
import os
import platform
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RELEASE = "2026-11-29"
ASSETS = {
    "Windows": {
        "name": "oss-cad-suite-windows-x64-20261129.tgz",
        "sha256": "a1dcc233c84bb8965b8333f9b0bb65af927578f2ae36225cc21bc47a5675de62",
        "bytes": 610541686,
    },
    "Linux": {
        "name": "oss-cad-suite-linux-x64-20261129.tgz",
        "sha256": "249d7688989f86a7bf19d16da637318c1014ff085381fd32720e7e278550b999",
        "bytes": 754861160,
    },
}


def sha(path):
    with Path(path).open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def sources():
    names = ["rtl/stream_queue.sv", "formal/contract.sv", "sim/testbench.sv"]
    names += [p.relative_to(ROOT).as_posix() for p in sorted((ROOT / "cabinet").glob("*.py"))]
    for name in names:
        if b"\r" in (ROOT / name).read_bytes():
            raise ValueError(f"Source must use exact LF bytes before execution: {name}")
    return {name: sha(ROOT / name) for name in names}


class Tools:
    def __init__(self, suite=None):
        self.root = Path(suite or ROOT / ".runtime/oss-cad-suite").resolve()
        self.windows = platform.system() == "Windows"
        self.env = os.environ.copy()
        self.env["YOSYSHQ_ROOT"] = str(self.root)
        self.env["PATH"] = os.pathsep.join(
            [str(self.root / "bin"), str(self.root / "lib"), self.env.get("PATH", "")]
        )
        self.env["PYTHONUTF8"] = "1"
        if not self.exe("yosys").exists():
            raise RuntimeError("Portable tools are missing; run python scripts/bootstrap.py")

    def exe(self, name):
        return self.root / "bin" / (name + (".exe" if self.windows else ""))

    def smtbmc(self):
        if self.windows:
            return [
                str(self.root / "lib/python3.exe"),
                str(self.root / "bin/yosys-smtbmc-script.py"),
            ]
        return [str(self.exe("yosys-smtbmc"))]

    def versions(self):
        commands = {
            "yosys": [str(self.exe("yosys")), "-V"],
            "icarus": [str(self.exe("iverilog")), "-V"],
            "yices": [str(self.exe("yices-smt2")), "--version"],
        }
        result = {}
        for name, command in commands.items():
            output = subprocess.run(
                command,
                env=self.env,
                capture_output=True,
                text=True,
                timeout=15,
                check=True,
            )
            result[name] = output.stdout.splitlines()[0]
        return result

    def provenance(self):
        return {
            "release": RELEASE,
            "platform": platform.platform(),
            "versions": self.versions(),
            "executables": {
                name: sha(self.exe(name)) for name in ("yosys", "iverilog", "vvp", "yices-smt2")
            },
            "smtbmc": [{"name": Path(name).name, "sha256": sha(name)} for name in self.smtbmc()],
        }


def save_json(path, value):
    Path(path).write_text(
        json.dumps(value, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
        newline="\n",
    )
