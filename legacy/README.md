# Clause Cabinet

This is the preserved original browser-only 2-SAT implementation. The current RTL verification workbench is documented in [the repository README](../README.md). Run the commands below from the `legacy` directory. The images in this document are historical captures of the original interface; [the current retained legacy view](../docs/screenshots/legacy.jpg) uses the bundled local fonts.

A local feature-configuration workbench for 2-SAT: compose Boolean rules, pin assumptions, find valid configurations, and inspect checked contradiction witnesses.

![Clause Cabinet](docs/cabinet.png)

The interface pairs compact feature rows with the active clauses, beneath a direct satisfiable/unsatisfiable verdict. **Add rule** expands the rule builder. Assignment details or conflict proofs and repairs expand separately below the configuration. Feature assumptions retain keyboard focus when changed.

## Run

```sh
python run.py
```

Open http://127.0.0.1:8000/. Python 3.10+ serves four static assets; all analysis runs in the browser. Use `--port 8832` for another port. No runtime dependencies or external services.

## Model a configuration

- Add up to 24 named features and 128 clauses.
- Compose dependencies, mutual exclusions, at-least-one rules, equivalence, and required on/off values. Equivalence produces two clauses.
- Pin one temporary on/off assumption per feature without changing the base clauses.
- See one satisfying configuration, plus whether each feature is forced or flexible across all satisfying configurations.
- Inspect contradictions as two implication paths from a feature to its negation and back. Every edge identifies its originating clause or assumption and is checked by an independent witness verifier.
- Inspect a deletion-minimal conflict subset and all **single-clause removals that repair the full configuration**. Apply a candidate and recheck; undo restores the previous project.
- Save/open project JSON, export standard DIMACS CNF, and download the analysis report including assignments, witnesses, conflict indices, and repair models.

“Flexible” is not the same as independently selectable. Two features may each be flexible while some combinations violate a rule. Pin the desired combination and check it.

## How it works

For a clause `(a OR b)`, the implication graph contains `NOT a → b` and `NOT b → a`. Unit clauses use the same literal twice. Kosaraju's algorithm labels strongly connected components. A formula is contradictory precisely when a variable and its negation share a component. Breadth-first searches extract both witness paths; `verifyWitness` checks their endpoints, continuity, and clause-derived edges independently of the SCC algorithm.

For a satisfiable formula, component order yields an assignment, which is then checked against every clause. Each feature is probed on and off to determine whether its value is forced. The report's `components` array uses positive literal `i` at vertex `2*(i-1)` and its negation at the following vertex.

For an unsatisfiable formula, deletion-based shrinking finds one **irreducible** conflict set. It is not necessarily the minimum-size conflict. Removing a member of this subset might leave an independent contradiction elsewhere, so repair candidates are tested separately against the full formula. If no single removal repairs the configuration, the UI says so.

![Contradiction explanation](docs/contradiction.png)

## File format and limits

Project JSON has exactly three fields:

```json
{
  "variables": ["API", "Database"],
  "clauses": [[-1, 2]],
  "assumptions": [1]
}
```

Signed, one-based indices represent literals: `-1` means NOT API. A clause may contain zero, one, or two literals. An empty clause is always false. Names must be unique, printable, and at most 40 characters. Imports are limited to 32 KB. Assumptions are appended as unit clauses for analysis and DIMACS export; labels `C1…` refer to base clauses and `A1…` to assumptions. Report indices are zero-based positions in `combined`.

DIMACS export includes active assumptions but does not preserve feature names. Import accepts the project JSON format, not arbitrary DIMACS. Projects remain in browser memory until explicitly saved; there is no automatic persistence.

This tool supports 2-CNF Boolean constraints, not general SAT, arithmetic constraints, temporal logic, optimization objectives, or production policy enforcement. It does not change deployed configurations.

## Verify

```sh
node --test
npm run check
python -m unittest discover -s tests -v
```

Node.js 22+ is needed for tests; no npm install is required. Ten JavaScript tests compare 1,500 seeded formulas against exhaustive truth tables and cover assignments, unit/empty/tautological clauses, tampered witnesses, irreducible cores, repair models, forced values, assumptions, independent conflicts, DIMACS output, strict validation, and immutability. One Python test checks the asset allowlist, Host rejection, and HEAD handling. CI runs on Linux and Windows.

Browser checks verify contradictory assumptions, successful repair, undo restoring the contradiction, and exported reports whose witnesses and repair assignments are rechecked outside the UI.

## References

- [University of Texas: Horn and 2-SAT satisfiability](https://users.ece.utexas.edu/~garg/publicCompanion/chapter18-classical.html)
- [CP-Algorithms: implication graphs and 2-SAT](https://cp-algorithms.com/graph/2SAT.html)

An independent formal-methods portfolio project with tested algorithms and genuine implementation commits.
