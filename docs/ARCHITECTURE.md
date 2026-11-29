# Execution and contract

## Hardware boundary

`rtl/stream_queue.sv` is a fixed four-entry synchronous FIFO with two producers. Each producer supplies valid plus eight data bits; the queue adds a one-bit producer tag. An output transfers only on valid AND ready. Combinational readiness considers a simultaneous output transfer, so a full queue need not insert a bubble. The selected producer alternates after acceptance when both request. If only one requests it can proceed; no fairness clock runs while the consumer blocks all progress.

Reset and flush have priority over every transfer. They reset both pointers, occupancy and preference. Memory is not cleared because unoccupied cells are invalid. `out_data` is unspecified while `out_valid` is false; the inspector says “not valid” instead of treating that bus as a delivered word. There is no combinational pass-through when the queue is empty.

`BUG=0` is the candidate. Values 1–4 deliberately violate stalled-head behavior, arbitration, flush clearing and input admission. These are authored fault fixtures, not discovered defects in a third-party product.

## Three different observations

1. **Icarus simulation:** Python creates bounded offer files. The SystemVerilog driver holds a producer's pending offer until the actual DUT accepts it, including under a faulty DUT. The directed prefix forces contention, a full stall, full simultaneous exchange and a nonempty flush; a seeded section follows. The testbench samples combinational state at time `cycle × 10 + 4`, raises the active edge at `cycle × 10 + 5`, and lowers it five logical nanoseconds later. These are simulated time units, not a measured hardware frequency.
2. **SMT bounded checking:** Yosys reads the actual RTL and `formal/contract.sv`, prepares and flattens the model, normalizes clocked assertions, and emits SMT2. Yosys SMTBMC asks Yices to check 8–16 steps. A pass covers that finite bound under assumptions. It is not induction, an UNSAT certificate independently checked by this application, or an unbounded proof. The first reset consumes a step; steps are numbered from zero.
3. **Independent trace replay:** Python decodes the raw VCD for the application. Separately, Node implements another VCD reader and queue reducer, checking every retained row, expected queue state, failure location, coverage total, input assumption, source copy and artifact digest. A raw counterexample cannot be relabeled as a pass. A successful bounded result still relies on the actual Yosys/Yices toolchain and recognized complete solver status; the Node verifier does not replace the SMT solver.

SMTBMC appends a final clock-only marker after the last actual state. Both readers exclude that marker by requiring an explicit top-level reset assignment at each retained formal timestamp. Including it would incorrectly replay stale state as one extra cycle. Formal assertion transformation can report failure one solver step after the violating observation; the waveform inspector identifies the first independently observed mismatch, not an invented correspondence between those two indices.

## Environment assumptions and properties

The initial sampled cycle asserts reset. Afterward, reset and flush may occur at any step. A producer must keep an unaccepted valid offer and its data unchanged, except when reset/flush permits cancellation. There is no assumption that output-ready eventually becomes true. This avoids presenting a safety result as a liveness guarantee.

The formal reference is a shifting array, while the DUT uses ring pointers. It asserts occupancy, capacity, valid-state equivalence, word order, one-producer acceptance, reset/flush gating, independent readiness/admission, alternating preference under contention, stalled-output stability, and no second accepted competitor while a persistent producer waits. Fairness is in accepted competitors, not elapsed cycles.

Three covers demonstrate reachable contention, a full simultaneous exchange, and a nonempty flush followed by reuse. They help detect vacuous assumptions. The no-admission mutant fails a direct readiness assertion even if all useful transfer covers would otherwise be unreachable. Simulation also records observed coverage, but these counters are not commercial code/toggle/FSM coverage or a coverage-closure claim.

## Run publication

The loopback server owns one SQLite workspace. An OS file lock prevents another service from recovering or writing the same catalog. A request key is bound to its exact canonical configuration. Only one queued/running row is allowed; requests are limited to the five fixed variants and three fixed modes. Arbitrary HDL, compiler flags and shell commands are not accepted over HTTP.

A separate Python worker waits on an stdin gate. The controller establishes its Windows JobObject or Linux private process session before releasing the gate. Windows closes the job on owner loss. Linux watches parent EOF and kills the private process group; normal cleanup escalates the whole group even if the group leader has already exited. No global process-name search or unrelated PID is used for cleanup.

The compiler, simulator and solver run as actual subprocesses. The worker records precise source bytes, tool entry-point hashes, versions and commands. Source must be LF; backend edits after import or during a run fail publication. Tool identities are checked before and after execution. Raw artifacts are hashed; the result row changes from running to completed only after the report and artifact checks finish. Cancellation commits its terminal state first, so a late report file cannot revive the run. An interrupted catalog row remains interrupted on restart; exact retry returns that original outcome, and a new request key starts new work.

## Limits and trust

Compilation/simulation have 30-second deadlines; solver work has 90 seconds; the outer worker has 145 seconds. Simulation is limited to 8,192 cycles, proof depth to 16, and VCD input to 32 MiB. The catalog holds at most 128 runs. These are bounded local-work limits, not a total process-memory, aggregate-disk or adversarial sandbox guarantee. Logs are checked against an 8 MiB limit while tools run; polling can briefly exceed it before termination.

The HTTP service binds to 127.0.0.1 and checks exact Host/Origin, JSON types, duplicate fields, body length and an absolute body deadline. It has no user accounts or internet-service authorization model. Workspace files and installed toolchain files are trusted local inputs; hashes detect changes, not a malicious local administrator. The portable archive is verified at bootstrap, while each run fingerprints the executable entry points and SMTBMC script/interpreter, not every runtime library individually.

SQLite uses WAL and FULL synchronous mode. The retained drill tests process termination and restart, not abrupt power loss, disk-controller behavior or filesystem corruption. There is no physical board, clock-domain crossing, metastability, synthesis/P&R timing, UVM environment, bus-protocol certification or tapeout result.
