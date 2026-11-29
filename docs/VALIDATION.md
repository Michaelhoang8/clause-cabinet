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

The final local suite passes **13 Python tests** covering strict configuration/JSON, deterministic offers, malformed traces, the SMT closing marker, workspace exclusivity, concurrent idempotency, conflicting requests, actual HTTP boundaries, actual simulator publication, corrupted artifact rejection, cancellation after report creation but before catalog commit, and two real process-family ownership cases.

**24 Node tests** pass: ten preserved 2-SAT tests, four frontend asynchronous-state tests, and ten independent evidence/mutation checks. The legacy algorithm tests compare 1,500 seeded formulas against exhaustive truth tables. The new tests reject changed source inventories, wrong rows, removed failures, false pass labels, altered depth, changed VCD bytes, missing cover witnesses and producer-assumption violations. Frontend host tests execute the actual application functions with controlled replies; they are not browser screenshots or a substitute for native browser QA.

The original Python static-server test also passes from the `legacy` working directory. JavaScript syntax checks pass. Python source is formatted and checked with Ruff; application source is formatted with Prettier. Source files use exact LF bytes before execution, and `.gitattributes` preserves hashed raw case evidence across Git checkout.

## Process ownership and recovery

[recovery.json](validation/recovery.json) records a real service process killed during solver work in a fresh workspace. Its owned worker exits; the persisted running row has no completed report hash. Restart marks it interrupted. Exact retry returns that same interrupted identity. A new simulation completes. A separate actual solver run is cancelled and remains unpublished.

The two ownership tests start a TERM-ignoring grandchild with a real loopback listener. Normal cleanup closes the listener even after the group leader exits. Abrupt owner death also closes it. Both tests passed natively on Windows and in a disposable Linux Python container, with no network access, a read-only project mount and a 256 MiB memory limit. [Linux ownership evidence](validation/linux-ownership.json) records the official cached image digest, actual command and output. This container test covers process ownership only; it does not claim full Linux RTL execution.

The CI workflow is configured to download and verify the pinned tools, rerun all unit/contract checks, execute the 13-case RTL matrix, replay its VCDs and run the process-kill drill on Windows 2025 and Ubuntu 24.04. Check the repository's actual Actions result before describing a specific CI execution as successful.

These are process-crash tests, not power-loss, disk-controller, physical-board or production-deployment tests. No unrelated application or container was stopped by the harness.

## Final browser observations

Native browser QA exercised the actual local service, not mocked API responses. Four new runs were executed: a correct 1,024-cycle simulation with seed 20261129, a 16-step bounded pass, a 16-step no-admission counterexample, and a 12-step cover search with three witnesses. Four reports and two VCD files were downloaded through the real UI and independently checked. [Download bindings and replay results](validation/browser/independent-browser-oracle.json) identify their exact run IDs and report hashes.

The waveform cursor responded to clicks/keyboard movement, the inspector agreed with the selected cycle, and the properties, run controls, artifact downloads and legacy view were inspected. The narrow viewport was 390 × 844, with 375 CSS pixels of document width and no horizontal page overflow. The eight-cycle mobile trace retained its local controls. Sora loaded, and no warning/error browser logs were observed. Eleven actual JPEGs are embedded in the README, including its collapsible gallery; [their manifest](screenshots/manifest.json) records dimensions and hashes.

Tool wall times shown in the UI are measurements of individual local invocations, including their compilation/solver work. They are not comparative hardware-performance benchmarks or production latency claims.
