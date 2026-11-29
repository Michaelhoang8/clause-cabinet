# Explain the project

## A 45–60 second version

“I built a small hardware-verification workbench around a two-input stream queue. The important part is what happens under contention and backpressure: the queue has to preserve word order, hold its output while stalled, share admission fairly, and clear correctly on flush or reset. I wrote the SystemVerilog and ran it through a real simulator. I also translated it with Yosys and used Yices to check a finite set of steps under explicit input assumptions. To make the evidence useful, I built a waveform inspector and a second VCD checker in Node that independently replays the queue. Four deliberately broken versions demonstrate that the checks catch real failures, including a version that never accepts work. The surrounding runner also survives cancellation and process restart without presenting incomplete work as a pass.”

## Follow-up questions

**Why both simulation and bounded checking?** Simulation gives long, reproducible directed and seeded traffic. Bounded checking searches possible input choices within the selected horizon rather than testing only the chosen seeds. Neither result alone proves every future behavior. I state the bound and input assumptions beside the result.

**How is the checker independent?** The DUT uses ring pointers; the formal reference uses a shifting queue. The application decodes VCD in Python, and a separate Node reader/reducer recomputes observed queue state and failure locations from raw files. The Node verifier also rejects changed source inventories, altered artifacts and a counterexample mislabeled as a pass. It does not independently certify the solver's UNSAT result.

**What was an interesting defect?** A head-pointer mutation advances the FIFO while the downstream consumer is stalled. The waveform shows the output changing without a handshake. Another mutation ignores flush and leaves the old count behind. The direct admission assertion catches a queue that simply refuses all input, which some safety-only checks would miss vacuously.

**What do the assumptions mean?** A producer must hold a pending valid offer and its data until acceptance, except when reset or flush permits cancellation. The actual simulator driver obeys the DUT's real ready signal, even when the DUT is faulty. There is no assumption that the consumer eventually becomes ready; fairness is measured in accepted competing transfers, not time.

**How do you know the test is doing useful work?** Three solver-generated cover witnesses reach contention, full simultaneous enqueue/dequeue, and a nonempty flush followed by reuse. Seeded simulations also include a directed prefix for those boundaries. These are observable functional scenarios, not a claim of commercial code-coverage closure.

**What happens if a run is cancelled just as it finishes?** Cancellation changes the durable catalog state first. Completion can publish only if the row is still running, so a report file written just before cancellation does not become a visible pass afterward. There is a regression that gates the exact interval between report creation and catalog commit.

**What did you run on real hardware?** The software tools ran on an ordinary Windows machine; no physical FPGA or ASIC was used. The clock values in a VCD are logical testbench units. Linux process ownership was separately tested in an isolated container, and the CI workflow exercises the full tools on Windows and Linux. The retained CI result should be checked before describing a particular CI run as successful.

**How does this relate to the job?** The [Toronto Annapurna Labs posting](https://www.amazon.jobs/en/jobs/10616046/design-verification-engineer-annapurna-labs) emphasizes verification plans, interface corner cases, test environments and debugging. This project gives concrete examples of those practices. It is a stretch reference with a four-year experience requirement; I would not describe this project as UVM, PCIe/AMBA verification, tapeout experience or work for Amazon.

## Show the evidence

Start with a stalled-head trace, select its first failing cycle, and compare the observed word with the expected head. Then open the bounded pass and explain why it has no invented waveform. Finally, open the cover run and inspect the full-exchange or flush witness.

- Actual circuit: [stream_queue.sv](../rtl/stream_queue.sv)
- Formal contract: [contract.sv](../formal/contract.sv)
- Simulator driver: [testbench.sv](../sim/testbench.sv)
- Independent raw-trace verifier: [verify.mjs](../scripts/verify.mjs)
- Retained matrix and independent results: [qualification](validation/qualification.json), [VCD replay](validation/independent-vcd.json)
- Process failure drill: [recovery.json](validation/recovery.json)

The screenshots are actual application observations. The RTL mutations, stimulus offers and crash/cancellation triggers are authored test fixtures. They are not production traffic, employer data, manual hardware measurements, or evidence of work history.
