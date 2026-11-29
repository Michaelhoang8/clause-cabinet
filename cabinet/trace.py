"""Bounded VCD decoding and an executable queue contract for observed cycles."""

from bisect import bisect_right
from pathlib import Path

SIGNALS = [
    "rst",
    "flush",
    "a_valid",
    "a_data",
    "b_valid",
    "b_data",
    "out_ready",
    "a_ready",
    "b_ready",
    "out_valid",
    "out_data",
    "occupancy",
    "selected",
    "push",
    "pop",
]


def parse_vcd(path):
    path = Path(path)
    if path.stat().st_size > 32 * 1024 * 1024:
        raise ValueError("VCD exceeds 32 MiB")
    scopes, identifiers, waves = [], {}, {}
    now = 0
    in_header = True
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        if line.startswith("$scope "):
            scopes.append(line.split()[2])
        elif line.startswith("$upscope"):
            scopes.pop()
        elif line.startswith("$var "):
            parts = line.split()
            name = ".".join(scopes + [parts[4]])
            identifiers.setdefault(parts[3], []).append(name)
            waves[name] = []
        elif line.startswith("$enddefinitions"):
            in_header = False
        elif not in_header and line.startswith("#"):
            tick = int(line[1:])
            if tick < now:
                raise ValueError("VCD time regressed")
            now = tick
        elif not in_header and line[0] in "01xXzZbB":
            if line[0].lower() == "b":
                bits, identifier = line[1:].split()
            else:
                bits, identifier = line[0], line[1:]
            value = None if any(c.lower() in "xz" for c in bits) else int(bits, 2)
            if identifier not in identifiers:
                raise ValueError("Unknown VCD identifier")
            for name in identifiers[identifier]:
                if waves[name] and waves[name][-1][0] == now:
                    waves[name][-1] = (now, value)
                else:
                    waves[name].append((now, value))
    return waves


def value_at(wave, tick):
    position = bisect_right(wave, tick, key=lambda item: item[0]) - 1
    return wave[position][1] if position >= 0 else None


def cycles_from_vcd(path, mode, cycles=None):
    waves = parse_vcd(path)
    prefix = "testbench" if mode == "simulation" else "contract"
    missing = [name for name in SIGNALS if f"{prefix}.{name}" not in waves]
    if missing:
        raise ValueError(f"Missing VCD signals: {missing}")
    if mode == "simulation":
        if type(cycles) is not int or not 1 <= cycles <= 8192:
            raise ValueError("Invalid simulation cycle count")
        ticks = [index * 10 + 4 for index in range(cycles)]
    else:
        steps = waves.get("smt_step")
        if not steps:
            raise ValueError("Missing formal step counter")
        ticks = [tick for tick, value in steps if value is not None]
        # The final smt_step increment contains only clocks, not a state. Require
        # an explicit top-level reset assignment at the same timestamp; SMTBMC
        # emits every input on each real state, even when its value is unchanged.
        resets = dict(waves["contract.rst"])
        ticks = [tick for tick in ticks if tick in resets]
    if not ticks or len(ticks) > 8192:
        raise ValueError("Trace has no bounded cycle sequence")
    return [
        {
            "cycle": index,
            **{name: value_at(waves[f"{prefix}.{name}"], tick) for name in SIGNALS},
        }
        for index, tick in enumerate(ticks)
    ]


def analyze(rows):
    queue = []
    turn = 0
    violations = []
    events = []
    counts = {
        "accepted_a": 0,
        "accepted_b": 0,
        "delivered": 0,
        "discarded": 0,
        "stall_cycles": 0,
        "full_exchange": 0,
        "contention": 0,
        "resets": 0,
        "flushes": 0,
    }
    previous = None
    seen_full = False

    def fail(cycle, prop, actual, expected):
        if len(violations) < 256:
            violations.append(
                {
                    "cycle": cycle,
                    "property": prop,
                    "actual": actual,
                    "expected": expected,
                }
            )

    for index, row in enumerate(rows):
        if row.get("cycle") != index:
            raise ValueError("Cycle indices must be contiguous from zero")
        for key in SIGNALS:
            value = row.get(key)
            limit = (
                255
                if key in ("a_data", "b_data")
                else 511
                if key == "out_data"
                else 7
                if key == "occupancy"
                else 1
            )
            if value is not None and (type(value) is not int or not 0 <= value <= limit):
                raise ValueError(f"Invalid {key} at cycle {index}")
            if value is None and key not in ("out_data", "occupancy"):
                raise ValueError(f"Unknown control {key} at cycle {index}")
        if index == 0 and row["rst"] != 1:
            raise ValueError("Trace must begin in reset")
        row["expected_count"] = len(queue)
        row["expected_head"] = queue[0] if queue else None
        row["expected_turn"] = turn
        if index and row["occupancy"] != len(queue):
            fail(index, "count", row["occupancy"], len(queue))
        active = not row["rst"] and not row["flush"]
        if active:
            preferred = int(bool(row["b_valid"] and (not row["a_valid"] or turn)))
            space = len(queue) < 4 or (bool(queue) and row["out_ready"])
            if row["a_ready"] != int(bool(space and not preferred)) or row["b_ready"] != int(
                bool(space and preferred)
            ):
                fail(
                    index,
                    "admission",
                    [row["a_ready"], row["b_ready"]],
                    [
                        int(bool(space and not preferred)),
                        int(bool(space and preferred)),
                    ],
                )
            if row["out_valid"] != int(bool(queue)):
                fail(index, "valid", row["out_valid"], int(bool(queue)))
            if queue and row["out_data"] != queue[0]:
                fail(index, "order", row["out_data"], queue[0])
            if row["occupancy"] is None or row["occupancy"] > 4:
                fail(index, "capacity", row["occupancy"], "0..4")
        elif any(row[key] for key in ("a_ready", "b_ready", "out_valid", "push", "pop")):
            fail(index, "gating", "handshake during reset/flush", 0)
        if previous and active and not previous["rst"] and not previous["flush"]:
            for side in ("a", "b"):
                if previous[f"{side}_valid"] and not previous[f"{side}_ready"]:
                    if not row[f"{side}_valid"] or row[f"{side}_data"] != previous[f"{side}_data"]:
                        fail(index, "source_assumption", side, "hold stalled offer")
            if previous["out_valid"] and not previous["out_ready"]:
                if not row["out_valid"] or row["out_data"] != previous["out_data"]:
                    fail(index, "stable", row["out_data"], previous["out_data"])
        accept_a = row["a_valid"] and row["a_ready"]
        accept_b = row["b_valid"] and row["b_ready"]
        if accept_a and accept_b:
            fail(index, "one_accept", 2, 1)
        if row["push"] != int(bool(accept_a or accept_b)):
            fail(index, "handshake", row["push"], int(bool(accept_a or accept_b)))
        if row["pop"] != int(bool(row["out_valid"] and row["out_ready"])):
            fail(
                index,
                "handshake",
                row["pop"],
                int(bool(row["out_valid"] and row["out_ready"])),
            )
        if active and row["a_valid"] and row["b_valid"] and (len(queue) < 4 or row["pop"]):
            counts["contention"] += 1
            if row["selected"] != turn:
                fail(index, "round_robin", row["selected"], turn)
        if row["out_valid"] and not row["out_ready"]:
            counts["stall_cycles"] += 1
        if len(queue) == 4:
            seen_full = True
            if row["push"] and row["pop"]:
                counts["full_exchange"] += 1
        if not active:
            discarded = len(queue)
            counts["discarded"] += discarded
            counts["resets" if row["rst"] else "flushes"] += 1
            if discarded:
                events.append(
                    {
                        "cycle": index,
                        "kind": "reset" if row["rst"] else "flush",
                        "discarded": discarded,
                    }
                )
            queue.clear()
            turn = 0
        else:
            if row["pop"]:
                counts["delivered"] += 1
                if queue:
                    queue.pop(0)
            if accept_a or accept_b:
                source = int(bool(accept_b))
                value = source * 256 + row["b_data" if source else "a_data"]
                queue.append(value)
                turn = 1 - source
                counts["accepted_b" if source else "accepted_a"] += 1
        previous = row
    return {
        "cycles": len(rows),
        "violations": violations,
        "first_failure": violations[0] if violations else None,
        "coverage": {**counts, "saw_full": seen_full},
        "remaining": len(queue),
        "events": events,
        "rows": rows,
    }
