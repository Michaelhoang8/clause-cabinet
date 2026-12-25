# Retained validation

## Actual tool execution

The committed [qualification matrix](validation/qualification.json) contains 13 actual Windows tool runs. Three correct simulations use seeds 2606, 17 and 4294967295 over 1,024, 512 and 512 cycles. Four 64-cycle simulations exercise the deliberate faults. Five bounded checks use a 16-step limit: one correct candidate and four faults. A 12-step cover search produces three concrete witnesses.

The independent [Node VCD report](validation/independent-vcd.json) covers every retained case. It reads raw VCD independently of the Python parser and replays 2,342 sampled states: 2,304 simulation states, 17 fault-counterexample states and 21 cover-witness states. A passing bounded check has no counterexample trace and is not counted as simulated states.

| Variant | First simulation mismatch | First bounded-trace mismatch |
| --- | --- | --- |
| Stalled head | Cycle 3, order | Cycle 3, order |
| Biased arbiter | Cycle 2, admission | Cycle 2, admission |
| Ignored flush | Cycle 17, occupancy | Cycle 3, occupancy |
| No admission | Cycle 1, admission | Cycle 1, admission |

The formal solver's failing assertion step may follow the violating state because Yosys normalizes clocked assertions. The application reports the first mismatch reproduced from the VCD. A fixed depth is not an unbounded proof; solver timeouts and incomplete results never qualify as passes.

## Tests and failures

The final local suite passes **15 Python tests** covering strict configuration/JSON, deterministic offers, malformed traces, the SMT closing marker, workspace exclusivity, concurrent idempotency, conflicting requests, actual HTTP boundaries, actual simulator publication, corrupted artifact rejection, cancellation after report creation but before catalog commit, and two real process-family ownership cases.

**29 Node tests** pass: ten preserved 2-SAT tests, four frontend asynchronous-state tests, and ten independent evidence/mutation checks. The legacy algorithm tests compare 1,500 seeded formulas against exhaustive truth tables. The new tests reject changed source inventories, wrong rows, removed failures, false pass labels, altered depth, changed VCD bytes, missing cover witnesses and producer-assumption violations. Frontend host tests execute the actual application functions with controlled replies; they are not browser screenshots or a substitute for native browser QA.

The original Python static-server test also passes from the `legacy` working directory. JavaScript syntax checks pass. Python source is formatted and checked with Ruff; application source is formatted with Prettier. Source files use exact LF bytes before execution, and `.gitattributes` preserves hashed raw case evidence across Git checkout.

## Process ownership and recovery

[recovery.json](validation/recovery.json) records a real service process killed during solver work in a fresh workspace. Its owned worker exits; the persisted running row has no completed report hash. Restart marks it interrupted. Exact retry returns that same interrupted identity. A new simulation completes. A separate actual solver run is cancelled and remains unpublished.

The two ownership tests start a TERM-ignoring grandchild with a real loopback listener. Normal cleanup closes the listener even after the group leader exits. Abrupt owner death also closes it. Both tests passed natively on Windows and in a disposable Linux Python container, with no network access, a read-only project mount and a 256 MiB memory limit. [Linux ownership evidence](validation/linux-ownership.json) records the official cached image digest, actual command and output. This container test covers process ownership only; it does not claim full Linux RTL execution.

The CI workflow is configured to download and verify the pinned tools, rerun all unit/contract checks, execute the 13-case RTL matrix, replay its VCDs and run the process-kill drill on Windows 2025 and Ubuntu 24.04. Check the repository's actual Actions result before describing a specific CI execution as successful.

These are process-crash tests, not power-loss, disk-controller, physical-board or production-deployment tests. No unrelated application or container was stopped by the harness.

## The gumball page

`gumball/synth.py` turns [stream_queue.sv](../rtl/stream_queue.sv) into plain gates with Yosys, once for each version of the chip. The page runs those gates and compares them with a short description of what a queue should do.

Starting from reset, it tries every move in every situation the working chip can get into: 5,248 situations and 188,928 moves, with two kinds of data from each side. It never disagrees. Because no new situations are left to find, this covers runs of any length, which the bounded checks above don't. Each broken version is caught, and the shortest way to catch it takes 1 or 2 ticks.

Two tests repeat that search. A third runs 20,000 random ticks with full 8-bit data.
