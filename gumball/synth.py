"""Turn the SystemVerilog into plain gates with Yosys, once for each version of the chip.

pip install yowasp-yosys
python -m gumball.synth
"""

import json
import shutil
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HERE = Path(__file__).resolve().parent
KINDS = {"$_AND_": "and", "$_OR_": "or", "$_XOR_": "xor", "$_NOT_": "not", "$_DFF_P_": "cell"}
IN = ["rst", "flush", "a_valid", "b_valid", "out_ready", "a_data", "b_data"]
OUT = ["a_ready", "b_ready", "out_valid", "occupancy", "out_data"]


def netlist(bug):
    tool = shutil.which("yowasp-yosys") or shutil.which("yosys")
    with tempfile.TemporaryDirectory(dir=ROOT) as folder:
        out = Path(folder) / "chip.json"
        script = (
            f"read_verilog -sv rtl/stream_queue.sv; chparam -set BUG {bug} stream_queue; synth -flatten -top stream_queue; "
            f"dfflegalize -cell $_DFF_P_ x; abc -g AND,OR,XOR; opt_clean -purge; write_json {out.relative_to(ROOT).as_posix()}"
        )
        subprocess.run([tool, "-q", "-p", script], cwd=ROOT, check=True)
        module = json.loads(out.read_text(encoding="utf-8"))["modules"]["stream_queue"]
    # Number the wires again: 0 is always off, 1 is always on, then the inputs, the memory cells and the gates in order.
    wire = {"0": 0, "x": 0, "1": 1}
    take = lambda bit: wire.setdefault(str(bit), max(wire.values()) + 1)  # noqa: E731
    ports = module["ports"]
    inputs = {name: [take(b) for b in ports[name]["bits"]] for name in IN}
    cells = [c for c in module["cells"].values() if c["type"] != "$scopeinfo"]
    memory = [c for c in cells if KINDS[c["type"]] == "cell"]
    for c in memory:
        take(c["connections"]["Q"][0])
    left, gates = [c for c in cells if KINDS[c["type"]] != "cell"], []
    while left:
        ready = [c for c in left if all(str(c["connections"][p][0]) in wire for p in "AB" if p in c["connections"])]
        assert ready, "the gates go round in a circle"
        for c in ready:
            links = c["connections"]
            gates.append([KINDS[c["type"]], wire[str(links["A"][0])], wire[str(links["B"][0])] if "B" in links else 0, take(links["Y"][0])])
        left = [c for c in left if c not in ready]
    return {
        "wires": max(wire.values()) + 1, "in": inputs, "out": {name: [wire[str(b)] for b in ports[name]["bits"]] for name in OUT},
        "cells": [[wire[str(c["connections"]["D"][0])], wire[str(c["connections"]["Q"][0])]] for c in memory], "gates": gates,
    }


def main():
    chips = [netlist(bug) for bug in range(5)]
    (HERE / "chips.json").write_text(json.dumps(chips, separators=(",", ":")) + "\n", encoding="utf-8", newline="\n")
    for chip in chips:
        print(len(chip["cells"]), "memory cells,", len(chip["gates"]), "gates,", chip["wires"], "wires")


if __name__ == "__main__":
    main()
