import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Chip, FAULTS, Rules, front, go, searchAll } from '../gumball/chip.js';

const chips = JSON.parse(readFileSync(new URL('../gumball/chips.json', import.meta.url), 'utf8'));

test('the working chip never disagrees with the rules, in any situation it can get into', () => {
  const found = searchAll(chips[0]);
  assert.equal(found.caught, false);
  assert.equal(found.situations, 5248);
  assert.equal(found.tried, 188928);
});

test('every broken chip is caught, as quickly as possible', () => {
  assert.equal(FAULTS.length, 5);
  assert.deepEqual(chips.slice(1).map((net) => searchAll(net).path.length), [2, 2, 2, 1]);
});

/** A small random number maker, so the test is the same every time. */
function* numbers(seed) {
  for (;;) {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    yield seed >>> 16;
  }
}
test('20,000 random ticks with full data agree with the rules', () => {
  const chip = new Chip(chips[0]);
  const rules = new Rules();
  const random = numbers(7);
  for (let i = 0; i < 20000; i++) {
    const n = random.next().value;
    const move = { left: !!(n & 1), right: !!(n & 2), crank: !!(n & 4), empty: (n & 0x1f8) === 0, ball: random.next().value & 255, other: random.next().value & 255 };
    assert.deepEqual(go(chip, move), rules.go(move));
  }
});

test('looking at a machine doesn’t change it', () => {
  const chip = new Chip(chips[0]);
  go(chip, { left: true, ball: 9 });
  assert.deepEqual(front(chip), front(chip));
  assert.deepEqual(front(chip), { inside: 1, window: { side: 'left', ball: 9 } });
});

test('gates only read wires that are already worked out', () => {
  for (const net of chips) {
    const ready = new Set([0, 1, ...Object.values(net.in).flat(), ...net.cells.map(([, q]) => q)]);
    for (const [kind, a, b, y] of net.gates) {
      assert.ok(ready.has(a) && (kind === 'not' || ready.has(b)) && !ready.has(y));
      ready.add(y);
    }
  }
});
