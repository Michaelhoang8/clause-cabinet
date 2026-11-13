import { analyze, validateProject, example, dimacs } from './core.js';
const $ = (id) => document.getElementById(id),
  el = (tag, text) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };
let project = example(),
  result = null,
  history = [],
  revision = 0;
const literal = (value) => `${value < 0 ? 'NOT ' : ''}${project.variables[Math.abs(value) - 1]}`;
const clause = (value) => (value.length ? value.map(literal).join(' OR ') : 'FALSE (empty clause)');
function reference(index) {
  return index < project.clauses.length
    ? `C${index + 1}`
    : `A${index - project.clauses.length + 1}`;
}
function invalidate(message = 'Configuration changed. Run the check to update the analysis.') {
  revision++;
  result = null;
  $('outcome').hidden = true;
  $('evidence').hidden = true;
  $('report').disabled = true;
  $('status').textContent = message;
}
function change(next, message) {
  const valid = validateProject(next);
  history.push(structuredClone(project));
  if (history.length > 40) history.shift();
  project = valid;
  invalidate(message);
  render();
}
function render() {
  const focusedFeature = document.activeElement?.getAttribute('data-feature');
  $('features').replaceChildren();
  project.variables.forEach((name, index) => {
    const card = el('div');
    card.className = 'feature';
    card.append(el('p', name));
    card.firstChild.className = 'feature-name';
    const select = el('select');
    select.dataset.feature = String(index);
    select.setAttribute('aria-label', `${name} assumption`);
    for (const [value, label] of [
      ['auto', 'Automatic'],
      ['on', 'Pin ON'],
      ['off', 'Pin OFF'],
    ]) {
      const option = el('option', label);
      option.value = value;
      select.append(option);
    }
    select.value = project.assumptions.includes(index + 1)
      ? 'on'
      : project.assumptions.includes(-index - 1)
        ? 'off'
        : 'auto';
    select.onchange = () => {
      const next = structuredClone(project);
      next.assumptions = next.assumptions.filter((l) => Math.abs(l) !== index + 1);
      if (select.value !== 'auto')
        next.assumptions.push((index + 1) * (select.value === 'on' ? 1 : -1));
      change(next);
    };
    card.append(select);
    const state = el('p'),
      light = el('i');
    state.className = 'feature-result';
    light.className = 'light';
    state.append(light, el('span', 'Awaiting check'));
    state.dataset.index = index;
    card.append(state);
    $('features').append(card);
  });
  if (focusedFeature !== null && focusedFeature !== undefined)
    $('features')
      .querySelector(`[data-feature="${focusedFeature}"]`)
      ?.focus({ preventScroll: true });
  for (const id of ['a', 'b']) {
    const previous = $(id).value;
    $(id).replaceChildren();
    project.variables.forEach((name, index) => {
      const option = el('option', name);
      option.value = index + 1;
      $(id).append(option);
    });
    if ([...$(id).options].some((o) => o.value === previous)) $(id).value = previous;
  }
  $('clauses').replaceChildren();
  project.clauses.forEach((value, index) => {
    const row = el('li');
    row.append(el('span', `C${index + 1} · ${clause(value)}`));
    const remove = el('button', '×');
    remove.setAttribute('aria-label', `Remove clause C${index + 1}`);
    remove.onclick = () => {
      const next = structuredClone(project);
      next.clauses.splice(index, 1);
      change(next);
    };
    row.append(remove);
    $('clauses').append(row);
  });
  if (!project.clauses.length)
    $('clauses').append(el('li', 'No rules yet. All features can vary.'));
  $('undo').disabled = !history.length;
  $('feature-name').disabled = project.variables.length >= 24;
  $('feature-form').querySelector('button').disabled = project.variables.length >= 24;
}
$('example').onchange = () => {
  change(example($('example').value));
  check();
};
$('undo').onclick = () => {
  if (!history.length) return;
  project = history.pop();
  invalidate('Change undone. Check the restored configuration.');
  render();
};
$('feature-form').onsubmit = (event) => {
  event.preventDefault();
  try {
    const next = structuredClone(project);
    next.variables.push($('feature-name').value.trim());
    change(next);
    $('feature-name').value = '';
  } catch (error) {
    $('status').textContent = error.message;
  }
};
$('kind').onchange = () => {
  $('b').disabled = ['on', 'off'].includes($('kind').value);
};
$('rule-form').onsubmit = (event) => {
  event.preventDefault();
  try {
    const a = Number($('a').value),
      b = Number($('b').value),
      kind = $('kind').value,
      extra = {
        requires: [[-a, b]],
        mutex: [[-a, -b]],
        either: [[a, b]],
        equal: [
          [-a, b],
          [-b, a],
        ],
        on: [[a]],
        off: [[-a]],
      }[kind];
    const next = structuredClone(project);
    next.clauses.push(...extra);
    change(next);
  } catch (error) {
    $('status').textContent = error.message;
  }
};
function check() {
  try {
    result = analyze(project);
    $('outcome').hidden = false;
    $('evidence').hidden = false;
    $('evidence-title').textContent = result.satisfiable
      ? 'Assignment details'
      : 'Conflict proof & repairs';
    $('report').disabled = false;
    $('details').replaceChildren();
    const verdict = $('verdict');
    verdict.className = result.satisfiable ? 'good' : 'bad';
    verdict.textContent = result.satisfiable ? 'Satisfiable' : 'Unsatisfiable';
    $('status').textContent =
      `Checked ${result.combined.length} clauses, including ${project.assumptions.length} assumption${project.assumptions.length === 1 ? '' : 's'} · ${project.variables.length * 2} implication vertices.`;
    for (const state of document.querySelectorAll('.feature-result')) {
      const index = Number(state.dataset.index);
      state.replaceChildren();
      const light = el('i');
      light.className = 'light';
      if (result.satisfiable) {
        const on = result.assignment[index];
        light.classList.add(on ? 'on' : 'off');
        state.append(
          light,
          el(
            'span',
            `${on ? 'ON' : 'OFF'} · ${result.states[index] === 'flexible' ? 'flexible' : 'forced'}`,
          ),
        );
      } else state.append(light, el('span', 'No joint configuration'));
    }
    if (result.satisfiable) {
      $('details').append(
        el(
          'p',
          'The feature values above satisfy every active clause. “Forced” means every valid configuration has that value. “Flexible” means either value occurs in some valid configuration, not that all flexible choices can be combined freely.',
        ),
      );
      $('details').firstChild.className = 'result-note';
      return;
    }
    if (result.witness.kind === 'empty') {
      const note = el(
        'p',
        `${reference(result.witness.clause)} is an empty clause. It is false under every assignment.`,
      );
      note.className = 'path';
      $('details').append(note);
    } else {
      const witness = result.witness,
        title = el('p', `CONTRADICTION WITNESS / ${project.variables[witness.variable - 1]}`);
      title.className = 'proof-title';
      $('details').append(title);
      for (const path of [witness.forward, witness.backward]) {
        const block = el('div');
        block.className = 'path';
        for (const edge of path) {
          block.append(
            el('div', `${literal(edge.from)} → ${literal(edge.to)}`),
            el(
              'small',
              `Because ${reference(edge.clause)}: ${clause(result.combined[edge.clause])}`,
            ),
          );
        }
        $('details').append(block);
      }
      $('details').append(
        el(
          'p',
          'A feature implies its negation, and its negation implies the feature. These two paths have been checked against the clauses.',
        ),
      );
      $('details').lastChild.className = 'result-note';
    }
    const coreTitle = el('p', 'IRREDUCIBLE CONFLICT SET');
    coreTitle.className = 'proof-title';
    $('details').append(coreTitle);
    const list = el('ul');
    list.className = 'core-list';
    for (const index of result.core)
      list.append(el('li', `${reference(index)} · ${clause(result.combined[index])}`));
    $('details').append(list);
    const explanation = el(
      'p',
      'This subset is contradictory, and removing any one of its clauses makes the subset satisfiable. It is not necessarily the smallest possible conflict, and removing a clause from it may leave other conflicts in the full configuration.',
    );
    explanation.className = 'result-note';
    $('details').append(explanation);
    const repairTitle = el('p', 'SINGLE-CLAUSE REPAIRS FOR THE FULL CONFIGURATION');
    repairTitle.className = 'proof-title';
    $('details').append(repairTitle);
    const repairs = el('div');
    repairs.className = 'repairs';
    for (const repair of result.repairs) {
      const button = el('button', `Try removing ${reference(repair.clause)}`);
      button.onclick = () => {
        const next = structuredClone(project);
        if (repair.clause < next.clauses.length) next.clauses.splice(repair.clause, 1);
        else next.assumptions.splice(repair.clause - next.clauses.length, 1);
        change(next);
        check();
      };
      repairs.append(button);
    }
    if (!result.repairs.length)
      repairs.append(
        el(
          'p',
          'No single clause removal repairs the full configuration. More than one change is needed.',
        ),
      );
    $('details').append(repairs);
  } catch (error) {
    invalidate(error.message);
    render();
  }
}
$('analyze').onclick = check;
function download(value, name, type = 'application/json') {
  const url = URL.createObjectURL(
      new Blob([type === 'application/json' ? JSON.stringify(value, null, 2) : value], { type }),
    ),
    a = el('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
$('save').onclick = () => download(project, 'clause-project.json');
$('dimacs').onclick = () => download(dimacs(project), 'clauses.cnf', 'text/plain');
$('report').onclick = () => {
  if (result) download(result, 'clause-analysis.json');
};
$('import').onchange = async (event) => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  const ticket = ++revision;
  try {
    if (file.size > 32000) throw Error('Project JSON must be smaller than 32 KB.');
    const next = validateProject(JSON.parse(await file.text()));
    if (ticket !== revision) return;
    change(next, 'Project imported. Check its configuration when ready.');
  } catch (error) {
    if (ticket === revision) $('status').textContent = `Import failed: ${error.message}`;
  }
};
render();
check();
