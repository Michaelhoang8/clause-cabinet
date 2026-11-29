import test from 'node:test';
import assert from 'node:assert/strict';
import {
  solveCNF,
  satisfies,
  verifyWitness,
  analyze,
  validateProject,
  example,
  dimacs,
} from '../core.js';
function allAssignments(n) {
  return Array.from({ length: 2 ** n }, (_, bits) =>
    Array.from({ length: n }, (_, i) => Boolean(bits & (1 << i))),
  );
}
test('SCC assignments and witnesses agree with exhaustive truth tables', () => {
  let seed = 711;
  const random = (n) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % n;
  };
  for (let trial = 0; trial < 1500; trial++) {
    const n = 1 + random(5),
      clauses = Array.from({ length: random(15) }, () =>
        Array.from({ length: 1 + random(2) }, () => {
          const value = 1 + random(n);
          return random(2) ? value : -value;
        }),
      );
    const models = allAssignments(n).filter((a) => satisfies(clauses, a)),
      result = solveCNF(n, clauses);
    assert.equal(result.satisfiable, models.length > 0);
    if (result.satisfiable) assert.ok(satisfies(clauses, result.assignment));
    else assert.ok(verifyWitness(clauses, result.witness));
  }
});
test('unit clauses, tautologies, and empty clauses have correct semantics', () => {
  assert.deepEqual(solveCNF(1, [[1]]).assignment, [true]);
  assert.deepEqual(solveCNF(1, [[-1]]).assignment, [false]);
  assert.equal(solveCNF(1, [[1, -1]]).satisfiable, true);
  const empty = solveCNF(2, [[]]);
  assert.equal(empty.satisfiable, false);
  assert.ok(verifyWitness([[]], empty.witness));
  assert.equal(solveCNF(3, []).satisfiable, true);
});
test('contradiction paths identify valid clauses in both directions', () => {
  const p = example('contradiction'),
    result = analyze(p);
  assert.equal(result.satisfiable, false);
  assert.ok(verifyWitness(result.combined, result.witness));
  const altered = structuredClone(result.witness);
  altered.forward[0].to = 99;
  assert.equal(verifyWitness(result.combined, altered), false);
  altered.forward = [];
  assert.equal(verifyWitness(result.combined, altered), false);
});
test('reported core is irreducible and excludes a redundant tautology', () => {
  const p = example('contradiction'),
    result = analyze(p),
    core = result.core.map((i) => result.combined[i]);
  assert.equal(core.length, 4);
  assert.equal(solveCNF(p.variables.length, core).satisfiable, false);
  for (let i = 0; i < core.length; i++)
    assert.equal(
      solveCNF(
        p.variables.length,
        core.filter((_, j) => i !== j),
      ).satisfiable,
      true,
    );
});
test('single-clause repairs satisfy every retained clause', () => {
  const result = analyze(example('contradiction'));
  assert.equal(result.repairs.length, 4);
  for (const repair of result.repairs)
    assert.ok(
      satisfies(
        result.combined.filter((_, i) => i !== repair.clause),
        repair.assignment,
      ),
    );
});
test('forced and flexible states match all satisfying assignments', () => {
  for (const clauses of [
    [],
    [[1]],
    [
      [1, 2],
      [-1, -2],
    ],
    [[-1, 2], [-2, 3], [1]],
  ]) {
    const p = { variables: ['A', 'B', 'C'], clauses, assumptions: [] },
      result = analyze(p),
      models = allAssignments(3).filter((a) => satisfies(clauses, a));
    for (let i = 0; i < 3; i++) {
      const values = new Set(models.map((a) => a[i]));
      assert.equal(
        result.states[i],
        values.size === 2 ? 'flexible' : values.has(true) ? 'forced-on' : 'forced-off',
      );
    }
  }
});
test('assumptions participate in contradictions and repair indices', () => {
  const p = { variables: ['A', 'B'], clauses: [[-1, 2], [-2]], assumptions: [1] },
    r = analyze(p);
  assert.equal(r.satisfiable, false);
  assert.ok(r.core.includes(2));
  assert.ok(r.repairs.some((x) => x.clause === 2));
  assert.ok(verifyWitness(r.combined, r.witness));
});
test('independent contradictions have no single-clause repair', () => {
  const p = { variables: ['A', 'B'], clauses: [[1], [-1], [2], [-2]], assumptions: [] };
  assert.equal(analyze(p).repairs.length, 0);
});
test('DIMACS exports active assumptions and exact clause counts', () => {
  const text = dimacs({ variables: ['A', 'B'], clauses: [[1, -2], []], assumptions: [2] });
  assert.ok(text.includes('p cnf 2 3\n1 -2 0\n0\n2 0\n'));
});
test('strict validation and analysis preserve original inputs', () => {
  const p = example(),
    before = structuredClone(p);
  analyze(p);
  assert.deepEqual(p, before);
  for (const bad of [
    null,
    { ...p, extra: 1 },
    { ...p, variables: ['x', 'x'] },
    { ...p, clauses: [[0]] },
    { ...p, clauses: [[1, 2, 3]] },
    { ...p, assumptions: [1, -1] },
    { ...p, clauses: [[99]] },
  ])
    assert.throws(() => validateProject(bad));
});
