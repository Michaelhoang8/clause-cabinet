const $ = (id) => document.getElementById(id);
const names = {
  correct: 'Correct queue',
  'stalled-head': 'Stalled head',
  'biased-arbiter': 'Biased arbiter',
  'ignored-flush': 'Ignored flush',
  'no-admission': 'No admission',
};
const outcomes = {
  passed: 'Simulation passed',
  'bounded-pass': 'Bounded pass',
  covered: 'Covers reached',
  counterexample: 'Counterexample',
  running: 'Tools running',
  queued: 'Queued',
  cancelled: 'Cancelled',
  interrupted: 'Interrupted',
  timeout: 'Timed out',
  failed: 'Tool error',
  'invalid-assumptions': 'Invalid assumptions',
};
const modes = { simulation: 'RTL simulation', bounded: 'Bounded check', cover: 'Cover witnesses' };
const properties = {
  admission: [
    'Admission',
    'When space is available, exactly the selected producer is ready. The choice is computed independently of the DUT.',
  ],
  count: [
    'Occupancy',
    'The hardware count equals the length of the independent queue after reset, flush and simultaneous transfers.',
  ],
  order: [
    'FIFO order',
    'Every valid output equals the oldest accepted word, including its producer bit.',
  ],
  stable: [
    'Backpressure stability',
    'A stalled valid output stays unchanged until acceptance, reset or flush.',
  ],
  round_robin: [
    'Round-robin selection',
    'With both producers requesting and space available, the arbiter chooses the alternating preferred source.',
  ],
  capacity: ['Capacity', 'Occupancy remains between zero and four entries.'],
  valid: [
    'Output validity',
    'Output valid is asserted exactly when the independent queue is nonempty, outside reset and flush.',
  ],
  gating: [
    'Reset and flush',
    'Reset and flush suppress all handshakes and discard every queued word at the active edge.',
  ],
  one_accept: ['Single acceptance', 'At most one producer transfers in a cycle.'],
  handshake: ['Handshake accounting', 'Push and pop agree with their valid/ready handshakes.'],
  source_assumption: [
    'Producer assumption',
    'A producer holds an unaccepted offer unless reset or flush occurs. An invalid environment cannot establish a pass.',
  ],
};
const waveSignals = [
  'rst',
  'flush',
  'a_valid',
  'a_ready',
  'a_data',
  'b_valid',
  'b_ready',
  'b_data',
  'out_valid',
  'out_ready',
  'out_data',
  'occupancy',
];
let selected = null,
  current = null,
  traceIndex = 0,
  cursor = 0,
  start = 0;
let selectionRevision = 0,
  pollBusy = false,
  allRuns = [];
let librarySignature = '',
  windowTouched = false,
  narrowInitialized = false;
const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const word = (value) =>
  value == null
    ? 'unknown'
    : `${value >= 256 ? 'B' : 'A'}:${(value % 256).toString(16).toUpperCase().padStart(2, '0')}`;
const label = (run) => outcomes[run.outcome ?? run.state] ?? run.state;
const trace = () => current?.report?.traces[traceIndex];

async function api(path, body) {
  const response = await fetch(
    path,
    body === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
  );
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

function notice(message = '') {
  $('notice').textContent = message;
  $('notice').hidden = !message;
}

function renderLibrary() {
  const signature = JSON.stringify([selected, allRuns]);
  if (signature === librarySignature) return;
  librarySignature = signature;
  $('run-count').textContent = String(allRuns.length);
  $('runs').innerHTML = allRuns
    .map(
      (run) =>
        `<button class="run-item" data-run="${run.id}" aria-current="${run.id === selected}"><strong>${escape(names[run.config.variant])}</strong><span>${escape(modes[run.config.mode])} · ${run.config.mode === 'simulation' ? run.config.cycles + ' cycles' : run.config.depth + ' steps'}</span><span class="run-verdict ${['counterexample', 'invalid-assumptions'].includes(run.outcome) ? 'bad' : ''}">${escape(label(run))}</span></button>`,
    )
    .join('');
}

async function selectRun(id, preserve = false) {
  const revision = ++selectionRevision;
  selected = id;
  renderLibrary();
  if (!preserve) {
    current = null;
    traceIndex = 0;
    cursor = 0;
    start = 0;
    notice();
  }
  try {
    const run = await api(`/api/runs/${id}`);
    if (revision !== selectionRevision || selected !== id) return;
    const previousState = current?.state;
    current = run;
    if (!preserve || previousState !== run.state) {
      if (run.report?.traces.length) {
        cursor = run.report.traces[0].first_failure?.cycle ?? 0;
        start = Math.max(0, cursor - 3);
      }
      render();
    }
  } catch (error) {
    if (revision === selectionRevision) notice(error.message);
  }
}

async function poll() {
  if (pollBusy) return;
  pollBusy = true;
  const revision = selectionRevision;
  try {
    const data = await api('/api/runs');
    allRuns = data.runs;
    renderLibrary();
    if (!selected && revision === selectionRevision && allRuns.length) {
      const interesting = allRuns.find(
        (run) =>
          run.config.variant === 'stalled-head' &&
          run.config.mode === 'simulation' &&
          run.state === 'completed',
      );
      await selectRun((interesting ?? allRuns[0]).id);
    } else if (selected && revision === selectionRevision) {
      const updated = allRuns.find((run) => run.id === selected);
      if (
        updated &&
        (current?.state !== updated.state || ['queued', 'running'].includes(updated.state))
      )
        await selectRun(selected, true);
    }
  } catch (error) {
    notice(error.message);
  } finally {
    pollBusy = false;
  }
}

function render() {
  if (!current) return;
  const { config, report, state } = current;
  $('empty').hidden = true;
  $('study-title').textContent = names[config.variant];
  $('run-meta').textContent =
    `${modes[config.mode]} · ${current.id.slice(0, 8)} · ${config.mode === 'simulation' ? `seed ${config.seed}` : `${config.depth} steps`}`;
  $('outcome').textContent = label(current);
  $('outcome').className =
    'status ' +
    (['counterexample', 'invalid-assumptions'].includes(report?.outcome)
      ? 'bad'
      : report
        ? 'good'
        : ['queued', 'running'].includes(state)
          ? 'working'
          : '');
  $('cancel').hidden = !['queued', 'running'].includes(state);
  $('download').hidden = !report;
  $('download').href = `/api/runs/${current.id}/artifacts/report.json`;
  $('download').setAttribute('download', `clause-${current.id.slice(0, 8)}.json`);
  $('result').hidden = !report;
  if (!report) {
    notice(
      current.error ||
        'The local compiler and verification tools are running. Only a completed, integrity-checked result is published.',
    );
    return;
  }
  notice();
  $('trace-tabs').innerHTML = report.traces.length
    ? report.traces
        .map(
          (entry, index) =>
            `<button data-trace="${index}" aria-pressed="${index === traceIndex}">${config.mode === 'cover' ? ['Contention', 'Full exchange', 'Flush / reuse'][index] : config.mode === 'simulation' ? 'Simulation trace' : 'Counterexample'}</button>`,
        )
        .join('')
    : `<button aria-pressed="true">Bounded result</button>`;
  $('proof-result').hidden = report.traces.length > 0;
  $('wave-section').hidden = !report.traces.length;
  $('first-failure').disabled = !trace()?.first_failure;
  $('window').disabled = !report.traces.length;
  if (!report.traces.length) {
    $('proof-result').innerHTML =
      `<p class="bounds">INITIAL RESET · LEGAL PRODUCER OFFERS · ${config.depth} STEPS</p><h2>No counterexample within the checked bound.</h2><div class="proof-steps">${Array.from({ length: config.depth }, (_, i) => `<span class="proof-step">${i}</span>`).join('')}</div><p>Yosys translated the actual RTL and assertion harness. Yices checked each step under the stated assumptions. This result does not establish unbounded correctness or physical timing.</p><p>Open the cover run to inspect concrete traces reaching full capacity, contention, and flush recovery.</p>`;
  } else renderWave();
  const seconds = report.commands.reduce((total, command) => total + command.seconds, 0);
  $('execution-summary').textContent =
    `${config.mode === 'simulation' ? 'Icarus' : 'Yosys / Yices'} · ${seconds.toFixed(2)} s measured tool wall time · ${report.traces.length} retained VCD ${report.traces.length === 1 ? 'trace' : 'traces'}`;
}

function renderWave() {
  const data = trace();
  if (!data) return;
  const length = Math.min(Number($('window').value), data.rows.length);
  start = Math.max(0, Math.min(start, data.rows.length - length));
  cursor = Math.max(0, Math.min(cursor, data.rows.length - 1));
  const mobile = innerWidth <= 760,
    labelWidth = mobile ? 120 : innerWidth <= 1100 ? 146 : 156;
  const width = Math.max(120, $('wave').clientWidth - labelWidth - 2);
  const step = width / length;
  const rows = data.rows.slice(start, start + length);
  const failureCycles = new Set(data.violations.map((v) => v.cycle));
  const grid = rows
    .map(
      (r, index) =>
        `<line x1="${index * step}" y1="0" x2="${index * step}" y2="38" stroke="#1b293b"/>${failureCycles.has(r.cycle) ? `<rect x="${index * step}" width="${step}" height="38" fill="#d8506812"/>` : ''}`,
    )
    .join('');
  const cursorX = (cursor - start + 0.5) * step;
  const cursorLine =
    cursor >= start && cursor < start + length
      ? `<line x1="${cursorX}" x2="${cursorX}" y1="0" y2="38" stroke="#95adff" stroke-width="1.5"/>`
      : '';
  const axisInterval = Math.max(1, Math.ceil(45 / step));
  const axis = `<div class="wave-row axis"><div class="wave-name">cycle</div><div class="wave-track"><svg viewBox="0 0 ${width} 28">${rows.map((r, i) => (i % axisInterval ? '' : `<text class="axis-number" x="${i * step + 3}" y="18">${r.cycle}</text>`)).join('')}</svg></div></div>`;
  $('wave').innerHTML =
    axis +
    waveSignals
      .map((name) => {
        const group = name.startsWith('a_') ? 'a' : name.startsWith('b_') ? 'b' : '';
        const color = group === 'a' ? '#59d8ef' : group === 'b' ? '#e8b66b' : '#bcc9df';
        const bus = name.endsWith('data') || name === 'occupancy';
        let drawing = '';
        if (!bus) {
          let last = rows[0][name] ? 10 : 28;
          let points = `0,${last}`;
          for (const [i, row] of rows.entries()) {
            const y = row[name] ? 10 : 28;
            points += ` ${i * step},${last} ${i * step},${y} ${(i + 1) * step},${y}`;
            last = y;
          }
          drawing = `<polyline points="${points}" fill="none" stroke="${color}" stroke-width="1.5"/>`;
        } else {
          for (let index = 0; index < rows.length;) {
            let end = index + 1;
            while (end < rows.length && rows[end][name] === rows[index][name]) end++;
            const x = index * step,
              w = (end - index) * step;
            const value = rows[index][name];
            const text =
              value == null
                ? 'X'
                : name === 'out_data'
                  ? word(value)
                  : name === 'occupancy'
                    ? String(value)
                    : value.toString(16).toUpperCase().padStart(2, '0');
            drawing += `<path d="M${x},19 L${x + Math.min(4, w / 3)},8 H${x + w - Math.min(4, w / 3)} L${x + w},19 L${x + w - Math.min(4, w / 3)},30 H${x + Math.min(4, w / 3)} Z" fill="${color}0b" stroke="${color}" stroke-width="1"/>${w > text.length * 9 + 9 ? `<text class="bus-label" x="${x + w / 2}" y="23" text-anchor="middle">${text}</text>` : ''}`;
            index = end;
          }
        }
        return `<div class="wave-row"><div class="wave-name ${group}">${name}</div><div class="wave-track" data-track="true"><svg viewBox="0 0 ${width} 38" aria-hidden="true">${grid}${drawing}${cursorLine}</svg></div></div>`;
      })
      .join('');
  $('start').max = String(data.rows.length - length);
  $('start').value = String(start);
  $('range-label').textContent = `${start}–${start + length - 1}`;
  $('trace-label').textContent = `${data.kind} · ${data.cycles} sampled cycles`;
  $('previous-window').disabled = start === 0;
  $('next-window').disabled = start === data.rows.length - length;
  renderCursor();
}

function renderCursor() {
  const data = trace(),
    row = data.rows[cursor];
  $('cursor').textContent = String(cursor).padStart(4, '0');
  const events = [
    row.rst ? 'Reset active' : '',
    row.flush ? 'Flush active' : '',
    row.a_valid && row.a_ready ? 'A accepted' : '',
    row.b_valid && row.b_ready ? 'B accepted' : '',
    row.pop ? 'Output accepted' : '',
    row.out_valid && !row.out_ready ? 'Output stalled' : '',
  ].filter(Boolean);
  $('handshakes').innerHTML = (events.length ? events : ['No transfer'])
    .map((text) => `<div class="handshake">${text}</div>`)
    .join('');
  $('queue-state').innerHTML = [
    ['Expected occupancy', row.expected_count],
    ['Observed occupancy', row.occupancy ?? 'unknown'],
    ['Expected head', row.expected_head == null ? 'empty' : word(row.expected_head)],
    ['Observed output', row.out_valid ? word(row.out_data) : 'not valid'],
    ['Preferred producer', row.expected_turn ? 'B' : 'A'],
  ]
    .map(
      ([key, value]) => `<div class="queue-pair"><span>${key}</span><b>${escape(value)}</b></div>`,
    )
    .join('');
  const failures = data.violations.filter((v) => v.cycle === cursor);
  $('findings-title').textContent = failures.length
    ? `${failures.length} assertion ${failures.length === 1 ? 'failure' : 'failures'}`
    : 'Assertions';
  $('findings').innerHTML = failures.length
    ? failures
        .map(
          (v) =>
            `<div class="finding">${escape(properties[v.property]?.[0] ?? v.property)}<small>Observed ${escape(JSON.stringify(v.actual))}<br />Expected ${escape(JSON.stringify(v.expected))}</small></div>`,
        )
        .join('')
    : `<p class="pass-text">No violation at this cycle.</p><p class="muted">${data.first_failure ? `First violation: cycle ${data.first_failure.cycle}.` : 'All sampled cycles satisfy the executable contract.'}</p>`;
}

function openDetails(kind) {
  $('detail-eyebrow').textContent =
    kind === 'artifacts' ? 'Retained evidence' : 'Verification contract';
  $('detail-title').textContent =
    kind === 'artifacts' ? 'Logs & artifacts' : 'Assertions & assumptions';
  if (kind === 'artifacts' && current?.report) {
    const report = current.report;
    $('details').innerHTML =
      `<p>${escape(report.tools.versions.icarus)}<br />${escape(report.tools.versions.yosys)}<br />${escape(report.tools.versions.yices)}</p><p class="digest">Report SHA-256<br />${escape(current.report_sha)}</p>${Object.entries(
        report.artifacts,
      )
        .map(
          ([name, meta]) =>
            `<div class="artifact-row"><a href="/api/runs/${current.id}/artifacts/${escape(name)}" download>${escape(name)}</a><span>${(meta.bytes / 1024).toFixed(1)} KiB</span></div>`,
        )
        .join(
          '',
        )}<p class="muted">SHA-256 and byte length are checked before each artifact download. Runs are local fixtures, not production hardware evidence.</p>`;
  } else {
    const issues = trace()?.violations ?? [];
    $('details').innerHTML =
      `<p>Four-entry FIFO, two producers, eight payload bits plus a source bit. One synchronous clock.</p><ul class="assumptions"><li>Initial sampled cycle asserts reset.</li><li>Stalled producers hold valid and data unless reset or flush occurs.</li><li>Reset and flush discard pending queue contents.</li><li>No consumer-progress assumption. Arbitration fairness counts accepted competitors, not elapsed cycles.</li></ul><p>Bounded passes apply only to the selected step count. Cover witnesses demonstrate legal traffic reaches important states; they are not an unbounded proof.</p><div class="source-links"><a href="/source/rtl/stream_queue.sv">stream_queue.sv · actual RTL</a><a href="/source/formal/contract.sv">contract.sv · assertions and covers</a><a href="/source/sim/testbench.sv">testbench.sv · actual simulator driver</a></div>${Object.entries(
        properties,
      )
        .map(([key, [title, text]]) => {
          const first = issues.find((v) => v.property === key);
          return `<section class="property"><h3>${title}</h3><p>${text}</p>${first ? `<button data-failure="${first.cycle}">Inspect cycle ${first.cycle}</button>` : ''}</section>`;
        })
        .join('')}`;
  }
  $('detail-dialog').showModal();
}

$('runs').addEventListener('click', (event) => {
  const item = event.target.closest('[data-run]');
  if (item) selectRun(item.dataset.run);
});
$('trace-tabs').addEventListener('click', (event) => {
  const item = event.target.closest('[data-trace]');
  if (!item) return;
  traceIndex = Number(item.dataset.trace);
  cursor = trace().first_failure?.cycle ?? 0;
  start = Math.max(0, cursor - 3);
  render();
});
$('wave').addEventListener('click', (event) => {
  const track = event.target.closest('[data-track]');
  if (!track || !trace()) return;
  const rect = track.getBoundingClientRect();
  const length = Math.min(Number($('window').value), trace().rows.length);
  cursor = Math.min(
    trace().rows.length - 1,
    start +
      Math.floor(Math.max(0, Math.min(0.9999, (event.clientX - rect.left) / rect.width)) * length),
  );
  renderWave();
});
$('wave').addEventListener('keydown', (event) => {
  if (!trace() || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  event.preventDefault();
  cursor = Math.max(
    0,
    Math.min(trace().rows.length - 1, cursor + (event.key === 'ArrowRight' ? 1 : -1)),
  );
  const length = Number($('window').value);
  if (cursor < start) start = cursor;
  if (cursor >= start + length) start = cursor - length + 1;
  renderWave();
});
$('window').addEventListener('change', () => {
  windowTouched = true;
  renderWave();
});
$('start').addEventListener('input', (event) => {
  start = Number(event.target.value);
  renderWave();
});
$('previous-window').addEventListener('click', () => {
  start -= Number($('window').value);
  renderWave();
});
$('next-window').addEventListener('click', () => {
  start += Number($('window').value);
  renderWave();
});
$('first-failure').addEventListener('click', () => {
  cursor = trace().first_failure.cycle;
  start = Math.max(0, cursor - 3);
  renderWave();
});
$('contract-open').addEventListener('click', () => openDetails('contract'));
$('properties-open').addEventListener('click', () => openDetails('contract'));
$('artifacts-open').addEventListener('click', () => openDetails('artifacts'));
$('details').addEventListener('click', (event) => {
  const item = event.target.closest('[data-failure]');
  if (item) {
    cursor = Number(item.dataset.failure);
    start = Math.max(0, cursor - 3);
    $('detail-dialog').close();
    renderWave();
  }
});
for (const button of document.querySelectorAll('[data-close]'))
  button.addEventListener('click', () => $(button.dataset.close).close());
$('run-open').addEventListener('click', () => {
  $('form-error').textContent = '';
  $('run-dialog').showModal();
});
$('run-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target,
    values = new FormData(form),
    button = form.querySelector('[type="submit"]');
  const config = {
    variant: values.get('variant'),
    mode: values.get('mode'),
    seed: Number(values.get('seed')),
    cycles: Number(values.get('cycles')),
    depth: Number(values.get('depth')),
  };
  button.disabled = true;
  $('form-error').textContent = '';
  try {
    const result = await api('/api/runs', { request_key: crypto.randomUUID(), config });
    $('run-dialog').close();
    await selectRun(result.id);
    await poll();
  } catch (error) {
    $('form-error').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
$('cancel').addEventListener('click', async () => {
  const id = selected;
  try {
    await api(`/api/runs/${id}/cancel`, {});
    if (selected === id) await selectRun(id, true);
    await poll();
  } catch (error) {
    notice(error.message);
  }
});
let resizeTimer;
addEventListener('resize', () => {
  if (innerWidth <= 760 && !narrowInitialized) {
    narrowInitialized = true;
    if (!windowTouched) $('window').value = '8';
  }
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(renderWave, 100);
});
if (innerWidth <= 760) {
  narrowInitialized = true;
  $('window').value = '8';
}
poll();
setInterval(poll, 1200);
