import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
function section(start, end) {
  return source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
}
const setup = source.slice(0, source.indexOf('async function api('));
function harness() {
  const elements = new Map(),
    pending = [];
  const $ = (id) => {
    if (!elements.has(id))
      elements.set(id, { textContent: '', innerHTML: '', hidden: false, value: '16' });
    return elements.get(id);
  };
  const renders = [];
  const context = vm.createContext({
    document: { getElementById: $ },
    api: (path) => new Promise((resolve) => pending.push({ path, resolve })),
    render: () => renders.push(true),
    console,
  });
  vm.runInContext(
    setup +
      section('function notice(', 'async function selectRun(') +
      section('async function selectRun(', 'function render()'),
    context,
  );
  return { context, pending, elements, renders };
}
const run = (id) => ({
  id,
  config: { variant: 'correct', mode: 'simulation', cycles: 64, seed: 1, depth: 12 },
  state: 'completed',
  outcome: 'passed',
  report: { traces: [] },
});
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('a delayed earlier selection cannot replace the later selected run', async () => {
  const h = harness();
  const first = vm.runInContext("selectRun('first')", h.context);
  const second = vm.runInContext("selectRun('second')", h.context);
  h.pending[1].resolve(run('second'));
  await second;
  h.pending[0].resolve(run('first'));
  await first;
  assert.equal(vm.runInContext('current.id', h.context), 'second');
  assert.equal(h.renders.length, 1);
});
test('a delayed initial list cannot overwrite an explicit run choice', async () => {
  const h = harness();
  const listing = vm.runInContext('poll()', h.context);
  const selection = vm.runInContext("selectRun('manual')", h.context);
  h.pending[1].resolve(run('manual'));
  await selection;
  h.pending[0].resolve({ runs: [run('automatic')] });
  await listing;
  assert.equal(vm.runInContext('selected', h.context), 'manual');
  assert.equal(h.pending.length, 2);
});
test('unchanged polling preserves the run rail DOM and keyboard focus', () => {
  const h = harness();
  vm.runInContext(
    "allRuns=[{id:'one',config:{variant:'correct',mode:'simulation',cycles:64},state:'running'}];renderLibrary()",
    h.context,
  );
  const element = h.elements.get('runs');
  element.innerHTML = 'focus sentinel';
  vm.runInContext('renderLibrary()', h.context);
  assert.equal(element.innerHTML, 'focus sentinel');
});
test('cancel, timeout and invalid assumptions have distinct non-pass labels', () => {
  const h = harness();
  for (const [state, text] of [
    ['cancelled', 'Cancelled'],
    ['timeout', 'Timed out'],
    ['invalid-assumptions', 'Invalid assumptions'],
    ['interrupted', 'Interrupted'],
  ])
    assert.equal(vm.runInContext(`label({state:${JSON.stringify(state)}})`, h.context), text);
});
