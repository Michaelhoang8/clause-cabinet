export function validateProject(input) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).length !== 3 ||
    !['variables', 'clauses', 'assumptions'].every((k) => Object.hasOwn(input, k))
  )
    throw Error('Provide variables, clauses, and assumptions only.');
  const { variables, clauses, assumptions } = input;
  if (
    !Array.isArray(variables) ||
    variables.length < 1 ||
    variables.length > 24 ||
    variables.some(
      (v) => typeof v !== 'string' || !v.trim() || v.length > 40 || /[\x00-\x1f]/.test(v),
    ) ||
    new Set(variables).size !== variables.length
  )
    throw Error('Use 1–24 unique feature names of 1–40 printable characters.');
  validateCNF(variables.length, clauses, 128);
  if (
    !Array.isArray(assumptions) ||
    assumptions.length > variables.length ||
    assumptions.some((l) => !Number.isInteger(l) || l === 0 || Math.abs(l) > variables.length) ||
    new Set(assumptions.map(Math.abs)).size !== assumptions.length
  )
    throw Error('Provide at most one on/off assumption per feature.');
  return {
    variables: [...variables],
    clauses: clauses.map((c) => [...c]),
    assumptions: [...assumptions],
  };
}
function validateCNF(count, clauses, limit = 256) {
  if (
    !Number.isInteger(count) ||
    count < 1 ||
    count > 24 ||
    !Array.isArray(clauses) ||
    clauses.length > limit ||
    clauses.some(
      (c) =>
        !Array.isArray(c) ||
        c.length > 2 ||
        c.some((l) => !Number.isInteger(l) || l === 0 || Math.abs(l) > count),
    )
  )
    throw Error('A 2-CNF clause contains zero, one, or two valid nonzero signed feature indices.');
}
const vertex = (literal) => 2 * (Math.abs(literal) - 1) + (literal < 0 ? 1 : 0),
  literal = (v) => (v % 2 ? -1 : 1) * (Math.floor(v / 2) + 1);
export function satisfies(clauses, assignment) {
  return clauses.every((clause) =>
    clause.some((l) => (l > 0 ? assignment[l - 1] === true : assignment[-l - 1] === false)),
  );
}
export function solveCNF(count, clauses) {
  validateCNF(count, clauses);
  const size = count * 2,
    graph = Array.from({ length: size }, () => []),
    reverse = Array.from({ length: size }, () => []),
    empty = clauses.findIndex((c) => c.length === 0);
  if (empty >= 0)
    return {
      satisfiable: false,
      assignment: null,
      witness: { kind: 'empty', clause: empty },
      components: [],
      edges: [],
    };
  const edges = [];
  clauses.forEach((clause, index) => {
    const [a, b = a] = clause;
    for (const [from, to] of [
      [-a, b],
      [-b, a],
    ]) {
      const edge = { from, to, clause: index };
      graph[vertex(from)].push(edge);
      reverse[vertex(to)].push(vertex(from));
      edges.push(edge);
    }
  });
  const seen = new Uint8Array(size),
    order = [];
  function visit(v) {
    seen[v] = 1;
    for (const edge of graph[v]) {
      const to = vertex(edge.to);
      if (!seen[to]) visit(to);
    }
    order.push(v);
  }
  for (let v = 0; v < size; v++) if (!seen[v]) visit(v);
  const components = Array(size).fill(-1);
  let component = 0;
  function assign(v) {
    components[v] = component;
    for (const to of reverse[v]) if (components[to] === -1) assign(to);
  }
  for (const v of order.reverse())
    if (components[v] === -1) {
      assign(v);
      component++;
    }
  function path(start, end) {
    const queue = [start],
      previous = new Map([[start, null]]);
    for (let at = 0; at < queue.length && !previous.has(end); at++) {
      const v = queue[at];
      for (const edge of graph[v]) {
        const to = vertex(edge.to);
        if (!previous.has(to)) {
          previous.set(to, edge);
          queue.push(to);
        }
      }
    }
    const result = [];
    for (let v = end; v !== start; ) {
      const edge = previous.get(v);
      if (!edge) throw Error('Missing contradiction path.');
      result.push(edge);
      v = vertex(edge.from);
    }
    return result.reverse();
  }
  for (let i = 0; i < count; i++)
    if (components[2 * i] === components[2 * i + 1])
      return {
        satisfiable: false,
        assignment: null,
        components,
        edges,
        witness: {
          kind: 'cycle',
          variable: i + 1,
          forward: path(2 * i, 2 * i + 1),
          backward: path(2 * i + 1, 2 * i),
        },
      };
  const assignment = Array.from(
    { length: count },
    (_, i) => components[2 * i] > components[2 * i + 1],
  );
  if (!satisfies(clauses, assignment)) throw Error('Internal assignment validation failed.');
  return { satisfiable: true, assignment, components, edges, witness: null };
}
export function verifyWitness(clauses, witness) {
  if (!witness || typeof witness !== 'object') return false;
  if (witness.kind === 'empty')
    return (
      Number.isInteger(witness.clause) &&
      Array.isArray(clauses[witness.clause]) &&
      clauses[witness.clause].length === 0
    );
  if (witness.kind !== 'cycle' || !Number.isInteger(witness.variable) || witness.variable < 1)
    return false;
  function validPath(path, start, end) {
    if (!Array.isArray(path) || !path.length) return false;
    let current = start;
    for (const edge of path) {
      if (!edge || edge.from !== current || !Number.isInteger(edge.clause)) return false;
      const clause = clauses[edge.clause];
      if (!Array.isArray(clause) || !clause.length || clause.length > 2) return false;
      const [a, b = a] = clause;
      if (!((edge.from === -a && edge.to === b) || (edge.from === -b && edge.to === a)))
        return false;
      current = edge.to;
    }
    return current === end;
  }
  return (
    validPath(witness.forward, witness.variable, -witness.variable) &&
    validPath(witness.backward, -witness.variable, witness.variable)
  );
}
export function analyze(input) {
  const project = validateProject(input),
    combined = [...project.clauses, ...project.assumptions.map((l) => [l])],
    result = solveCNF(project.variables.length, combined);
  if (result.satisfiable) {
    const states = project.variables.map((_, i) => {
      const on = solveCNF(project.variables.length, [...combined, [i + 1]]).satisfiable,
        off = solveCNF(project.variables.length, [...combined, [-i - 1]]).satisfiable;
      return on && off ? 'flexible' : on ? 'forced-on' : 'forced-off';
    });
    return { ...result, project, combined, states, core: [], repairs: [] };
  }
  if (!verifyWitness(combined, result.witness))
    throw Error('Internal contradiction witness validation failed.');
  let core = combined.map((_, i) => i);
  for (const index of [...core]) {
    const trial = core.filter((i) => i !== index);
    if (
      !solveCNF(
        project.variables.length,
        trial.map((i) => combined[i]),
      ).satisfiable
    )
      core = trial;
  }
  const repairs = [];
  for (let index = 0; index < combined.length; index++) {
    const trial = solveCNF(
      project.variables.length,
      combined.filter((_, i) => i !== index),
    );
    if (trial.satisfiable) repairs.push({ clause: index, assignment: trial.assignment });
  }
  return { ...result, project, combined, states: [], core, repairs };
}
export function dimacs(project) {
  const data = validateProject(project),
    clauses = [...data.clauses, ...data.assumptions.map((l) => [l])];
  return (
    [
      'c Clause Cabinet: assumptions included as unit clauses',
      `p cnf ${data.variables.length} ${clauses.length}`,
      ...clauses.map((c) => [...c, 0].join(' ')),
    ].join('\n') + '\n'
  );
}
export function example(name = 'release') {
  if (name === 'release')
    return {
      variables: ['API', 'Database', 'Cache', 'Offline mode', 'Audit log', 'Telemetry'],
      clauses: [[-1, 2], [-3, 2], [-4, -1], [1, 4], [-5, 2], [5]],
      assumptions: [1],
    };
  if (name === 'contradiction')
    return {
      variables: ['Launch', 'Storage', 'Encryption', 'Preview'],
      clauses: [[1], [-1, 2], [-2, 3], [-3], [4, -4]],
      assumptions: [],
    };
  if (name === 'independent')
    return {
      variables: ['Feature A', 'Feature B', 'Feature C', 'Feature D'],
      clauses: [],
      assumptions: [],
    };
  throw Error('Unknown example.');
}
