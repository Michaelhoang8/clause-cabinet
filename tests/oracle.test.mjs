import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { verify, replay } from '../scripts/verify.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cases = path.join(root, 'docs/validation/cases');

test('all thirteen retained actual-tool cases independently reconcile', () => {
  const names = fs.readdirSync(cases);
  assert.equal(names.length, 13);
  const results = names.map((name) => verify(path.join(cases, name)));
  assert.equal(results.filter((result) => result.outcome === 'counterexample').length, 8);
  assert.equal(results.filter((result) => result.outcome === 'bounded-pass').length, 1);
  assert.equal(results.filter((result) => result.outcome === 'covered').length, 1);
});

function mutation(name, change) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'clause-oracle-'));
  try {
    fs.cpSync(path.join(cases, name), temporary, { recursive: true });
    const file = path.join(temporary, 'report.json');
    const value = JSON.parse(fs.readFileSync(file));
    change(value, temporary);
    fs.writeFileSync(file, JSON.stringify(value));
    assert.throws(() => verify(temporary));
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

test('a counterexample cannot be relabeled as a pass', () =>
  mutation('simulation-stalled-head', (r) => {
    r.outcome = 'passed';
  }));
test('stored values cannot disagree with the VCD', () =>
  mutation('simulation-correct-17', (r) => {
    r.traces[0].rows[3].a_data ^= 1;
  }));
test('stored failure evidence cannot be removed', () =>
  mutation('bounded-no-admission', (r) => {
    r.traces[0].violations = [];
    r.traces[0].first_failure = null;
  }));
test('coverage totals are recomputed independently', () =>
  mutation('simulation-correct-2606', (r) => {
    r.traces[0].coverage.full_exchange++;
  }));
test('source inventory fails closed when missing or changed', () =>
  mutation('bounded-correct', (r) => {
    delete r.sources['formal/contract.sv'];
  }));
test('bounded result cannot advertise a greater checked depth', () =>
  mutation('bounded-correct', (r) => {
    r.config.depth = 15;
  }));
test('altered raw bytes fail artifact integrity', () =>
  mutation('cover-correct', (r, dir) => {
    fs.appendFileSync(path.join(dir, r.traces[0].file), '#999\n');
  }));
test('missing cover witnesses do not qualify', () =>
  mutation('cover-correct', (r) => {
    r.traces.pop();
  }));
test('producer assumption violation is explicit, not a hardware pass', () => {
  const report = JSON.parse(fs.readFileSync(path.join(cases, 'simulation-correct-17/report.json')));
  const rows = report.traces[0].rows.map(
    ({ expected_count, expected_head, expected_turn, ...row }) => row,
  );
  const index = rows.findIndex(
    (r, i) =>
      i > 0 &&
      !r.rst &&
      !r.flush &&
      !rows[i - 1].rst &&
      !rows[i - 1].flush &&
      rows[i - 1].b_valid &&
      !rows[i - 1].b_ready,
  );
  assert.ok(index > 0);
  rows[index].b_data ^= 1;
  assert.ok(
    replay(rows).failures.some((f) => f.cycle === index && f.property === 'source_assumption'),
  );
});
