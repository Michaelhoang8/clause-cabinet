// Independent VCD reader and queue reducer. No Python modules or RTL are imported.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const signals = [
  'rst',
  'flush',
  'a_valid',
  'a_data',
  'b_valid',
  'b_data',
  'out_ready',
  'a_ready',
  'b_ready',
  'out_valid',
  'out_data',
  'occupancy',
  'selected',
  'push',
  'pop',
];
const digest = (data) => crypto.createHash('sha256').update(data).digest('hex');

export function readVcd(file, mode, count) {
  const data = fs.readFileSync(file, 'utf8');
  assert.ok(Buffer.byteLength(data) <= 32 * 1024 * 1024);
  const stack = [],
    names = new Map(),
    changes = new Map();
  let time = 0,
    body = false;
  for (const raw of data.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('$scope ')) stack.push(line.split(/\s+/)[2]);
    else if (line.startsWith('$upscope')) stack.pop();
    else if (line.startsWith('$var ')) {
      const parts = line.split(/\s+/),
        name = [...stack, parts[4]].join('.');
      if (!names.has(parts[3])) names.set(parts[3], []);
      names.get(parts[3]).push(name);
      changes.set(name, new Map());
    } else if (line.startsWith('$enddefinitions')) body = true;
    else if (body && line.startsWith('#')) {
      const next = Number(line.slice(1));
      assert.ok(Number.isSafeInteger(next) && next >= time);
      time = next;
    } else if (body && /^[bB01xXzZ]/.test(line)) {
      const [bits, id] = /^[bB]/.test(line) ? line.slice(1).split(/\s+/) : [line[0], line.slice(1)];
      assert.ok(names.has(id));
      const number = /[xz]/i.test(bits) ? null : parseInt(bits, 2);
      for (const name of names.get(id)) changes.get(name).set(time, number);
    }
  }
  const prefix = mode === 'simulation' ? 'testbench' : 'contract';
  const ticks =
    mode === 'simulation'
      ? Array.from({ length: count }, (_, i) => i * 10 + 4)
      : [...changes.get('smt_step').keys()].filter((tick) => changes.get('contract.rst').has(tick));
  assert.ok(ticks.length > 0 && ticks.length <= 8192);
  const streams = Object.fromEntries(
    signals.map((name) => [name, [...changes.get(`${prefix}.${name}`).entries()]]),
  );
  const cursor = Object.fromEntries(signals.map((name) => [name, 0]));
  const values = Object.fromEntries(signals.map((name) => [name, null]));
  return ticks.map((tick, cycle) => {
    for (const name of signals) {
      while (cursor[name] < streams[name].length && streams[name][cursor[name]][0] <= tick) {
        values[name] = streams[name][cursor[name]++][1];
      }
    }
    return { cycle, ...values };
  });
}

export function replay(rows) {
  const queue = [],
    failures = [],
    expected = [];
  const totals = {
    accepted_a: 0,
    accepted_b: 0,
    delivered: 0,
    discarded: 0,
    stall_cycles: 0,
    full_exchange: 0,
    contention: 0,
    resets: 0,
    flushes: 0,
    saw_full: false,
  };
  let next = 0,
    previous = null;
  const check = (condition, cycle, property) => {
    if (!condition) failures.push({ cycle, property });
  };
  assert.equal(rows[0].rst, 1, 'initial reset assumption');
  for (const [cycle, r] of rows.entries()) {
    assert.equal(r.cycle, cycle);
    for (const key of signals) {
      const max = key.endsWith('_data')
        ? key === 'out_data'
          ? 511
          : 255
        : key === 'occupancy'
          ? 7
          : 1;
      assert.ok(
        (r[key] === null && ['out_data', 'occupancy'].includes(key)) ||
          (Number.isInteger(r[key]) && r[key] >= 0 && r[key] <= max),
        `signal ${key}`,
      );
    }
    expected.push({
      expected_count: queue.length,
      expected_head: queue[0] ?? null,
      expected_turn: next,
    });
    if (cycle) check(r.occupancy === queue.length, cycle, 'count');
    const active = !(r.rst || r.flush);
    if (active) {
      const chooseB = Boolean(r.b_valid && (!r.a_valid || next));
      const canTake = queue.length < 4 || (queue.length > 0 && r.out_ready);
      check(
        r.a_ready === Number(canTake && !chooseB) && r.b_ready === Number(canTake && chooseB),
        cycle,
        'admission',
      );
      check(r.out_valid === Number(queue.length > 0), cycle, 'valid');
      if (queue.length) check(r.out_data === queue[0], cycle, 'order');
      check(r.occupancy !== null && r.occupancy <= 4, cycle, 'capacity');
    } else
      check(![r.a_ready, r.b_ready, r.out_valid, r.push, r.pop].some(Boolean), cycle, 'gating');
    if (previous && active && !previous.rst && !previous.flush) {
      for (const side of ['a', 'b']) {
        if (previous[side + '_valid'] && !previous[side + '_ready'])
          check(
            r[side + '_valid'] && r[side + '_data'] === previous[side + '_data'],
            cycle,
            'source_assumption',
          );
      }
      if (previous.out_valid && !previous.out_ready)
        check(r.out_valid && r.out_data === previous.out_data, cycle, 'stable');
    }
    const a = Boolean(r.a_valid && r.a_ready),
      b = Boolean(r.b_valid && r.b_ready);
    check(!(a && b), cycle, 'one_accept');
    check(r.push === Number(a || b), cycle, 'handshake');
    check(r.pop === Number(Boolean(r.out_valid && r.out_ready)), cycle, 'handshake');
    if (active && r.a_valid && r.b_valid && (queue.length < 4 || r.pop)) {
      totals.contention++;
      check(r.selected === next, cycle, 'round_robin');
    }
    if (r.out_valid && !r.out_ready) totals.stall_cycles++;
    if (queue.length === 4) {
      totals.saw_full = true;
      if (r.push && r.pop) totals.full_exchange++;
    }
    if (!active) {
      totals.discarded += queue.length;
      totals[r.rst ? 'resets' : 'flushes']++;
      queue.length = 0;
      next = 0;
    } else {
      if (r.pop) {
        totals.delivered++;
        queue.shift();
      }
      if (a || b) {
        queue.push(b ? 256 + r.b_data : r.a_data);
        totals[b ? 'accepted_b' : 'accepted_a']++;
        next = b ? 0 : 1;
      }
    }
    previous = r;
  }
  return { expected, failures: failures.slice(0, 256), totals, remaining: queue.length };
}

export function verify(directory, { checkSources = true } = {}) {
  const raw = fs.readFileSync(path.join(directory, 'report.json'));
  const report = JSON.parse(raw);
  assert.equal(report.schema, 1);
  assert.deepEqual(Object.keys(report.config).sort(), [
    'cycles',
    'depth',
    'mode',
    'seed',
    'variant',
  ]);
  const { mode, cycles, depth, variant } = report.config;
  assert.deepEqual(
    JSON.parse(fs.readFileSync(path.join(directory, 'request.json'), 'utf8')),
    report.config,
  );
  assert.ok(['simulation', 'bounded', 'cover'].includes(mode));
  assert.ok(
    ['correct', 'stalled-head', 'biased-arbiter', 'ignored-flush', 'no-admission'].includes(
      variant,
    ),
  );
  assert.ok(Number.isInteger(cycles) && cycles >= 64 && cycles <= 8192);
  assert.ok(Number.isInteger(depth) && depth >= 8 && depth <= 16);
  assert.ok(
    Number.isInteger(report.config.seed) &&
      report.config.seed >= 0 &&
      report.config.seed <= 4294967295,
  );
  if (checkSources) {
    const sourceNames = [
      'rtl/stream_queue.sv',
      'formal/contract.sv',
      'sim/testbench.sv',
      ...fs
        .readdirSync(path.join(root, 'cabinet'))
        .filter((name) => name.endsWith('.py'))
        .sort()
        .map((name) => 'cabinet/' + name),
    ];
    assert.deepEqual(Object.keys(report.sources).sort(), sourceNames.sort());
    // The web server only hands files to the browser, so it can change without changing a result.
    for (const [name, hash] of Object.entries(report.sources).filter(([name]) => name !== 'cabinet/server.py'))
      assert.equal(digest(fs.readFileSync(path.join(root, name))), hash, `source ${name}`);
  }
  const artifacts = report.artifacts;
  const expectedFiles = fs
    .readdirSync(directory)
    .filter((name) => /\.(log|vcd|sv|csv|txt|smt2)$/.test(name))
    .sort();
  assert.deepEqual(Object.keys(artifacts).sort(), expectedFiles);
  for (const [name, meta] of Object.entries(artifacts)) {
    assert.equal(path.basename(name), name);
    const bytes = fs.readFileSync(path.join(directory, name));
    assert.equal(bytes.length, meta.bytes);
    assert.equal(digest(bytes), meta.sha256, name);
  }
  for (const name of ['rtl/stream_queue.sv', 'formal/contract.sv', 'sim/testbench.sv']) {
    assert.equal(
      artifacts[path.basename(name)].sha256,
      report.sources[name],
      `executed source ${name}`,
    );
  }
  assert.equal(report.commands.length, 2);
  assert.equal(report.commands[0].returncode, 0);
  if (mode === 'simulation') {
    assert.equal(report.commands[1].returncode, 0);
    assert.deepEqual(
      report.traces.map((t) => t.file),
      ['simulation.vcd'],
    );
    assert.ok(
      report.commands[0].argv.includes(
        `-Ptestbench.BUG=${['correct', 'stalled-head', 'biased-arbiter', 'ignored-flush', 'no-admission'].indexOf(variant)}`,
      ),
    );
  } else {
    const log = fs.readFileSync(path.join(directory, 'solver.log'), 'utf8');
    const pass = report.outcome === 'bounded-pass' || report.outcome === 'covered';
    assert.ok(log.includes(pass ? 'Status: PASSED' : 'Status: FAILED'));
    assert.equal(report.commands[1].returncode, pass ? 0 : 1);
    const args = report.commands[1].argv;
    assert.equal(args[args.indexOf('-t') + 1], String(depth));
    assert.equal(args[args.indexOf('-s') + 1], 'yices');
    if (mode === 'bounded' && pass)
      assert.ok(log.includes(`Checking assertions in step ${depth - 1}..`));
    if (mode === 'cover') {
      for (const name of ['c_contention', 'c_full_exchange', 'c_flush_then_reuse'])
        assert.ok(log.includes(`at contract: ${name}`));
      assert.equal(report.traces.length, 3);
    }
    assert.deepEqual(
      report.traces.map((t) => t.file).sort(),
      expectedFiles.filter((name) => name.endsWith('.vcd')),
    );
  }
  let observed = 0,
    failures = 0;
  for (const trace of report.traces) {
    const rows = readVcd(path.join(directory, trace.file), mode, cycles);
    assert.equal(trace.cycles, rows.length);
    assert.equal(trace.rows.length, rows.length);
    const independent = replay(rows);
    for (const [index, row] of rows.entries())
      assert.deepEqual(trace.rows[index], { ...row, ...independent.expected[index] });
    assert.deepEqual(trace.coverage, independent.totals);
    assert.equal(trace.remaining, independent.remaining);
    assert.deepEqual(
      trace.violations.map(({ cycle, property }) => ({ cycle, property })),
      independent.failures,
    );
    assert.deepEqual(
      trace.first_failure
        ? { cycle: trace.first_failure.cycle, property: trace.first_failure.property }
        : null,
      independent.failures[0] ?? null,
    );
    assert.ok(
      !independent.failures.some((f) => f.property === 'source_assumption'),
      'legal producer assumptions',
    );
    if (mode === 'cover' || variant === 'correct') assert.equal(independent.failures.length, 0);
    observed += rows.length;
    failures += independent.failures.length;
  }
  const expectedOutcome =
    mode === 'cover'
      ? 'covered'
      : failures > 0
        ? 'counterexample'
        : mode === 'simulation'
          ? 'passed'
          : 'bounded-pass';
  assert.equal(report.outcome, expectedOutcome, 'outcome must agree with raw trace semantics');
  return {
    directory: path.basename(directory),
    outcome: report.outcome,
    mode,
    variant,
    depth: mode === 'simulation' ? null : depth,
    observed_cycles: observed,
    replayed_failures: failures,
    report_sha256: digest(raw),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const results = process.argv.slice(2).map((directory) => verify(path.resolve(directory)));
  if (!results.length) throw new Error('Supply one or more case directories');
  console.log(JSON.stringify({ verifier: 'independent-node-vcd-queue-replay', results }, null, 2));
}
