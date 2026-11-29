# Local operation

Run the commands in the repository root. Python 3.13+, Node 22+ and the verified portable tools are sufficient. Docker is not required for the application or RTL workflow.

```sh
python scripts/bootstrap.py
python -m cabinet.server --port 8908 --workspace .runtime/demo
```

The bootstrap only writes `.runtime`. It pins OSS CAD Suite 2026-11-29 and checks archive byte length and SHA-256 before extraction. Windows invokes the bundled SMTBMC Python script directly because the archive's executable launcher does not reliably handle paths containing spaces. The simulation driver uses Icarus; Cocotb and Verilator are not used or claimed.

In another terminal, `python scripts/seed_demo.py` populates an empty workspace with seven real experiments. It refuses a nonempty catalog. For an isolated case, use `python scripts/run_case.py --variant correct --mode simulation --cycles 512 --seed 2606 --output .runtime/my-case`; the output directory must be new.

## Read outcomes correctly

| Outcome | Meaning |
| --- | --- |
| Simulation passed | The observed cycles satisfied the executable contract. Other inputs are not covered by that result. |
| Bounded pass | Solver checked the selected finite step bound under the harness assumptions. |
| Covers reached | All three cover objectives have actual independently replayed witnesses. |
| Counterexample | A real solver/simulator trace contains a reproduced contract mismatch. |
| Invalid assumptions | The observed input environment violated the producer contract; it cannot establish a hardware pass. |
| Tool error / timed out | No complete qualifying result was produced. Inspect the workspace's logs. |
| Cancelled / interrupted | Publication was fenced off. A partial file is not an accepted result. |

The correct simulation normally drains at the end, but reset and flush deliberately discard data; conservation is accepted = delivered + discarded + remaining. A faulty trace may violate hardware invariants and is expected to fail. Do not treat a fault fixture's coverage counters as a successful operating result.

## Recovery and integrity

Close the service with Ctrl+C. Its owned worker family is stopped before catalog ownership is released. Starting another server on the same workspace fails while the first owns it. On restart, unfinished rows become interrupted and are never silently converted into passes.

An exact request-key retry returns the original row, including an interrupted or cancelled outcome. Use a fresh key for a new execution. A key with changed inputs receives HTTP 409. UI submissions use generated keys. The raw reports and artifact downloads are available only for completed rows and are checked against retained hashes.

If source files change, restart the service before submitting another run. Existing immutable reports retain their own original source identities. Do not edit their hashes to match new source: rerun the experiment in a new directory instead. If the catalog or a retained artifact fails integrity checks, preserve the directory for inspection and use a new workspace.

The actual recovery harness uses a new ignored workspace and ephemeral loopback port; it never touches the demo:

```sh
python scripts/recovery.py --output .runtime/recovery-check.json
```

## HTTP profile

`GET /api/runs` lists bounded history. `GET /api/runs/{id}` reads status and a verified completed report. `POST /api/runs` requires exactly `request_key` and `config`; configuration contains exactly `variant`, `mode`, `seed`, `cycles`, `depth`. `POST /api/runs/{id}/cancel` accepts `{}`. `GET /api/runs/{id}/artifacts/{name}` downloads a manifest-bound artifact; it does not accept arbitrary paths.

POST bodies must be `application/json`, at most 4,096 bytes, with one Content-Length and no transfer encoding. Raw source endpoints expose only the three fixed RTL/harness files. No remote service or device receives commands from this application.
