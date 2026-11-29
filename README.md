# Clause Cabinet

A local RTL verification workbench for a two-producer, four-entry stream queue. Execute real Icarus simulations and Yosys/Yices bounded checks, inspect counterexamples in their VCD waveforms, and compare each sampled cycle with an independently implemented queue contract.

The hardware is authored SystemVerilog. Inputs are clearly identified test fixtures. No physical hardware, cloud account, employer code, or paid API is involved.

![Actual stalled-head counterexample with waveform cursor and observed/expected queue state](docs/screenshots/stalled-head.jpg)

## What it verifies

The queue accepts one ready/valid producer per cycle, tags its eight-bit payload with the producer identity, and preserves FIFO order under downstream backpressure. Round-robin preference changes after each acceptance. Reset and flush discard queued words and suppress handshakes. A full queue can accept a new word on the same edge that its oldest word leaves.

The workbench includes four deliberately faulty RTL variants: advancing a stalled head, fixed-priority arbitration, ignoring flush, and refusing every input. The last fault matters: a device that never accepts work can satisfy some safety properties vacuously, so admission is asserted directly and useful traffic is also covered.

| Evidence | Retained result |
| --- | --- |
| Correct RTL simulations | Three seeds, 2,048 sampled cycles, no contract violation |
| Correct bounded safety check | No counterexample through 16 SMT steps under explicit assumptions |
| Cover search | Three actual witnesses: contention, full simultaneous exchange, flush followed by reuse |
| Deliberate faults | Each of four faults detected by both actual simulation and bounded checking |
| Independent verification | Node reads raw VCD files and recomputes queue state, failures, counts and coverage without importing the Python analyzer |
| Runtime recovery | Actual service process killed during solver work; old request remains interrupted, a new simulation completes, and cancellation prevents publication |

This is bounded verification, not an unbounded correctness proof or a claim of physical timing. Detailed assumptions and sampling conventions are in [the architecture](docs/ARCHITECTURE.md).

![Actual solver-generated cover witness reaching a full simultaneous exchange](docs/screenshots/cover-witness.jpg)

## Run

Use Python 3.13+ and Node.js 22+ on Windows or Linux x86-64. The application itself uses only Python's standard library. The first command downloads the pinned official OSS CAD Suite into `.runtime`, verifies its published SHA-256, and extracts it locally; it changes no global environment or system installation.

```sh
python scripts/bootstrap.py
python -m cabinet.server --port 8908 --workspace .runtime/demo
```

Open **http://127.0.0.1:8908/**. In a second terminal, populate a completely empty workspace through the actual API:

```sh
python scripts/seed_demo.py
```

The Windows archive is approximately 611 MB and the Linux archive approximately 755 MB; extraction needs additional disk space. The pinned release and digests are in [toolchain-release.json](docs/toolchain-release.json). The workspace retains the SQLite catalog, exact requests, raw logs, VCDs and reports. Keep the service local.

## Use the workbench

Choose a run from the rail. Click a waveform or use its left/right arrow keys to move the cycle cursor. The lower inspector compares observed output and occupancy with the independent queue model. **First failure** locates the earliest mismatch; **Properties** explains the assertion and environment assumptions. Adjust **Window** and **Visible cycles** to inspect longer simulations.

**Run verification** selects a fixed RTL variant, a simulation seed/cycle count, or an 8â€“16 step bounded check. Cover search is available for the correct variant. A bounded pass has no invented waveform: it shows the checked steps and links to the separate concrete cover run. **Logs & artifacts** exposes real compiler/solver logs and source copies; **Download study** exports the immutable report.

One tool process family runs at a time. Exact request-key retries reuse the original run; different content under the same key is rejected. Cancelled, interrupted, timed-out and invalid-assumption results are never displayed as passes. Workspaces are capped at 128 retained runs; start a new directory when one is full.

## Reproduce the evidence

```sh
npm test
npm run check
python -m unittest discover -s tests -v
python scripts/qualify.py --output .runtime/new-qualification
python scripts/recovery.py --output .runtime/new-recovery.json
```

The qualification output directory must not already exist. Thirteen actual-tool cases retain inputs, source copies, logs, SMT models and VCDs. Each is checked by the independent Node verifier. The repository contains [the qualification matrix](docs/validation/qualification.json), [independent replay results](docs/validation/independent-vcd.json), and [the actual recovery drill](docs/validation/recovery.json). See [validation scope](docs/VALIDATION.md) for exact checks and limitations.

![Actual bounded result, with the finite checked steps and assumptions visible](docs/screenshots/bounded-check.jpg)

## Screenshots and native downloads

These captures show the actual local application and executed tools, using authored test fixtures. Desktop/full-page dimensions and file hashes are retained in [the screenshot manifest](docs/screenshots/manifest.json).

| View | Capture |
| --- | --- |
| New 1,024-cycle simulation with seed 20261129 | [Simulation](docs/screenshots/simulation.jpg) |
| Deliberate head-pointer fault | [Stalled-head waveform](docs/screenshots/stalled-head.jpg) |
| Correct RTL checked through 16 steps | [Bounded result](docs/screenshots/bounded-check.jpg) |
| Refusing all input violates admission | [Admission counterexample](docs/screenshots/admission-counterexample.jpg) |
| Concrete cover trace | [Cover witness](docs/screenshots/cover-witness.jpg) |
| Contextual local-tool controls | [Run controls](docs/screenshots/run-controls.jpg) |
| Actual tool versions and downloadable files | [Artifacts](docs/screenshots/artifacts.jpg) |
| Explicit properties and input assumptions | [Contract](docs/screenshots/contract.jpg) |
| Narrow viewport and locally scrolling run rail | [Mobile](docs/screenshots/mobile.jpg) |
| Eight-cycle mobile trace and inspector | [Mobile trace](docs/screenshots/mobile-trace.jpg) |
| Preserved original algorithm workbench | [2-SAT archive](docs/screenshots/legacy.jpg) |

<details>
<summary>More actual application captures: simulation, counterexample, controls, evidence and mobile</summary>

![New 1,024-cycle simulation executed through the real browser controls](docs/screenshots/simulation.jpg)

![The no-admission fault fails the independent readiness contract](docs/screenshots/admission-counterexample.jpg)

![Contextual controls for an actual local verification run](docs/screenshots/run-controls.jpg)

![Actual tool versions and manifest-bound downloadable artifacts](docs/screenshots/artifacts.jpg)

![Explicit assertions, producer assumptions and source links](docs/screenshots/contract.jpg)

![The actual workbench at a narrow mobile viewport](docs/screenshots/mobile.jpg)

![Eight-cycle mobile waveform and observed versus expected state](docs/screenshots/mobile-trace.jpg)

![Preserved 2-SAT implementation with locally bundled fonts](docs/screenshots/legacy.jpg)

</details>

Four reports and two VCD files were downloaded through the browser during final QA, then bound to their run IDs and checked independently. See [native-download verification](docs/validation/browser/independent-browser-oracle.json), [the new simulation report](docs/validation/browser/simulation-report.json), and [its actual VCD](docs/validation/browser/simulation.vcd).

For one isolated run:

```sh
python scripts/run_case.py --variant ignored-flush --mode bounded --depth 12 --output .runtime/flush-check
node scripts/verify.mjs .runtime/flush-check
```

## Job reference and project scope

The project maps to the verification-planning, interface-testing, corner-case and debugging responsibilities in Amazon Annapurna Labs' [Design Verification Engineer posting in Toronto](https://www.amazon.jobs/en/jobs/10616046/design-verification-engineer-annapurna-labs), verified live on November 29, 2026. The employer's listing showed a November 27 posting date. This is a stretch reference: the role asks for four or more years of constrained-random verification experience. The project does not claim UVM experience, AMBA/PCIe compliance, tapeout readiness, employment, or affiliation. [Exact job mapping](docs/job-source.json).

- [Architecture and assumptions](docs/ARCHITECTURE.md)
- [Runbook and failure behavior](docs/RUNBOOK.md)
- [Conversational interview guide](docs/INTERVIEW.md)
- [Tool, fixture and font provenance](docs/PROVENANCE.md)
- [Preserved original 2-SAT implementation](legacy/README.md)

The original 2-SAT workbench remains under `legacy/` and is accessible through **2-SAT archive**. Its algorithms and 1,500-formula exhaustive-comparison tests remain intact; only its font assets and static asset paths were adapted to the retained local application.

Hosted validation: [Windows and Linux checks](https://github.com/Michaelhoang8/clause-cabinet/actions/runs/46315918774) passed for source commit `32c84b7`.
