# Sources, tools and licenses

## Authored circuit and fixtures

The RTL queue, formal contract, simulation driver, offer generator, deliberate faults, application and independent VCD checker are authored for this repository and covered by the root MIT license. They contain no employer circuit, licensed EDA SDK, production trace or physical measurement. Random offers are reproducible test inputs with explicit seeds; the UI and README label them as fixtures.

The original browser 2-SAT project remains in `legacy/`. Its historical screenshots are still in `legacy/docs`; the new `docs/screenshots/legacy.jpg` is an actual capture of the retained implementation with local fonts. The algorithm source and original ten JavaScript tests are preserved.

## Portable verification tools

The [official OSS CAD Suite 2026-11-29 release](https://github.com/YosysHQ/oss-cad-suite-build/releases/tag/2026-11-29) supplies the tools. [Pinned archive names, byte lengths and SHA-256 values](toolchain-release.json) come from the publisher's GitHub release API. `scripts/bootstrap.py` verifies the archive before extraction. No executable tool binaries are committed to Git; they remain in ignored `.runtime`.

The retained local execution used:

- **Icarus Verilog 14.0 development build**, `s20260301-1296-ga2f4a3ac1-dirty`, for compilation and VVP simulation. The development/dirty label is the publisher's actual version output, not hidden or replaced with a release claim. [Upstream project](https://github.com/steveicarus/iverilog); [GPL-2.0 license text from the pinned source commit](licenses/Icarus-GPL-2.0.txt).
- **Yosys 0.71+140**, source revision `0aea618d4`, for RTL translation and SMTBMC. [Upstream source](https://github.com/YosysHQ/yosys/tree/0aea618d4); [ISC license](licenses/Yosys-ISC.txt).
- **Yices 2.8.0**, the actual selected SMT solver. Its bundled legal record includes [LICENSE](licenses/Yices-2.8.0-LICENSE.txt) and [third-party NOTICES](licenses/Yices-2.8.0-NOTICES.txt). These files are copied byte-for-byte from the pinned archive's `share/doc/yices-2.8.0`; the version-specific LICENSE identifies BSD-3-Clause terms for Yices itself. The separate third-party notices remain applicable.

[Executable entry-point hashes, SMTBMC script/interpreter hashes and exact version output](toolchain.json) record the local Windows run. Each case also retains its own tool identity and actual command arguments. The runner fingerprints the invoked entry points and the archive; it is not a claim that every dynamically loaded library is independently verified on every invocation. Cocotb, Verilator, commercial UVM tools and physical programming utilities are not used by this project.

Primary technical references are the [SBY/Yosys formal workflow documentation](https://yosyshq.readthedocs.io/projects/sby/en/latest/quickstart.html), [Icarus documentation](https://steveicarus.github.io/iverilog/), and [Yosys SMTBMC source](https://github.com/YosysHQ/yosys/blob/0aea618d4/backends/smt2/smtbmc.py). The implementation invokes Yosys SMTBMC directly rather than SBY.

## Fonts

Sora and Martian Mono are bundled locally from the pinned Google Fonts repository commit recorded in [font provenance](../web/fonts/provenance.json). Their original [Sora OFL](../web/fonts/sora-OFL.txt) and [Martian Mono OFL](../web/fonts/martianmono-OFL.txt) are retained with byte hashes. The browser makes no external font request.

## Employment reference

The official [Amazon Annapurna Labs Toronto posting](https://www.amazon.jobs/en/jobs/10616046/design-verification-engineer-annapurna-labs) was live with an application link when checked on November 29, 2026. The official Toronto listing dated it November 27. The [job-source record](job-source.json) separates requirements, project mapping and exclusions. It is a technical reference for a stretch role, not employment history or an affiliation claim.
