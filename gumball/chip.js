// Runs the real chip, gate by gate, next to a plain description of what it's meant to do.
// A chip is a list of gates in order. Every wire is one bit, and 32 copies can be worked out at once.

export const HOLDS = 4;
export const FAULTS = [
  ["Nothing. It works fine.", "This one does everything it should."],
  ["The ball in the window changes before you turn the crank", "It moves on to the next ball even when nobody took the last one."],
  ["The left side always gets to go first", "When both sides drop a ball, they’re meant to take turns. This one forgets whose turn it is."],
  ["Emptying it doesn’t work", "The empty button hides the ball for a moment, but nothing inside is cleared."],
  ["It won’t take any balls", "It never opens its doors, even when there’s room."],
];

export class Chip {
  constructor(net) {
    this.net = net;
    this.wires = new Int32Array(net.wires);
    this.wires[1] = -1;
    // Hold reset for one tick, the way a real chip starts.
    this.set({ rst: -1 });
    this.settle();
    this.tick();
    this.set({ rst: 0 });
  }
  /** Set inputs. Numbers on multi-bit inputs are spread over their wires. */
  set(values) {
    for (const [name, value] of Object.entries(values)) {
      const bits = this.net.in[name];
      if (bits.length === 1) this.wires[bits[0]] = value;
      else bits.forEach((w, i) => (this.wires[w] = (value >> i) & 1 ? -1 : 0));
    }
  }
  /** Let the inputs run through every gate. */
  settle() {
    const w = this.wires;
    for (const [kind, a, b, y] of this.net.gates) w[y] = kind === "and" ? w[a] & w[b] : kind === "or" ? w[a] | w[b] : kind === "xor" ? w[a] ^ w[b] : ~w[a];
  }
  /** The clock ticks: every memory cell takes the value waiting at its door. */
  tick() {
    const next = this.net.cells.map(([d]) => this.wires[d]);
    this.net.cells.forEach(([, q], i) => (this.wires[q] = next[i]));
  }
  read(name) {
    return this.net.out[name].reduce((sum, w, i) => sum | ((this.wires[w] & 1) << i), 0);
  }
}

const bit = (yes) => (yes ? -1 : 0);
/** What someone standing in front of the machine sees before pressing anything. */
export function front(chip) {
  chip.set({ flush: 0, a_valid: 0, b_valid: 0, out_ready: 0, a_data: 0, b_data: 0 });
  chip.settle();
  const data = chip.read("out_data");
  return { inside: chip.read("occupancy"), window: chip.read("out_valid") ? { side: data >> 8 ? "right" : "left", ball: data & 255 } : null };
}
/** One go: drop balls in from either side, turn the crank, or press empty. */
export function go(chip, { left = false, right = false, crank = false, empty = false, ball = 0, other = ball }) {
  chip.set({ flush: bit(empty), a_valid: bit(left), b_valid: bit(right), out_ready: bit(crank), a_data: ball, b_data: other });
  chip.settle();
  const data = chip.read("out_data"),
    out = { left: left && !!chip.read("a_ready"), right: right && !!chip.read("b_ready"), came: crank && chip.read("out_valid") ? { side: data >> 8 ? "right" : "left", ball: data & 255 } : null };
  chip.tick();
  return { ...out, ...front(chip) };
}

/** The same machine described in a few lines, with no gates: what the chip should do. */
export class Rules {
  balls = [];
  turn = "left";
  front() {
    return { inside: this.balls.length, window: this.balls[0] ?? null };
  }
  go({ left = false, right = false, crank = false, empty = false, ball = 0, other = ball }) {
    let came = null,
      took = null;
    if (empty) {
      this.balls = [];
      this.turn = "left";
    } else {
      if (crank && this.balls.length) came = this.balls.shift();
      if ((left || right) && this.balls.length < HOLDS) {
        took = left && right ? this.turn : left ? "left" : "right";
        this.balls.push({ side: took, ball: took === "left" ? ball : other });
        this.turn = took === "left" ? "right" : "left";
      }
    }
    return { left: took === "left", right: took === "right", came, ...this.front() };
  }
}

const same = (a, b) => JSON.stringify([a.left, a.right, a.came, a.inside, a.window]) === JSON.stringify([b.left, b.right, b.came, b.inside, b.window]);
const MOVES = [];
for (let n = 0; n < 16; n++)
  for (const [ball, other] of [
    [0, 0],
    [0, 1],
    [1, 0],
    [1, 1],
  ])
    if ((n & 1 || !ball) && (n & 2 || !other)) MOVES.push({ left: !!(n & 1), right: !!(n & 2), crank: !!(n & 4), empty: !!(n & 8), ball, other });

/** Try every move in every situation the chip can get into. Stops at the quickest way to catch it out, if there is one. */
export function* search(net) {
  const chip = new Chip(net),
    save = () => net.cells.map(([, q]) => chip.wires[q] & 1).join(""),
    load = (s) => net.cells.forEach(([, q], i) => (chip.wires[q] = s[i] === "1" ? -1 : 0)),
    rules = new Rules(),
    keyOf = (cells, r) => cells + "|" + r.turn[0] + r.balls.map((b) => b.side[0] + b.ball).join(""),
    first = { cells: save(), balls: [], turn: "left" },
    seen = new Map([[keyOf(first.cells, first), null]]);
  let level = [first],
    tried = 0;
  while (level.length) {
    const next = [];
    for (const state of level) {
      const from = keyOf(state.cells, state);
      for (const move of MOVES) {
        load(state.cells);
        rules.balls = state.balls.slice();
        rules.turn = state.turn;
        const got = go(chip, move),
          want = rules.go(move);
        tried++;
        if (!same(got, want)) {
          const path = [move];
          for (let at = from; seen.get(at); at = seen.get(at).from) path.unshift(seen.get(at).move);
          return { caught: true, path, got, want, situations: seen.size, tried };
        }
        const cells = save(),
          key = keyOf(cells, rules);
        if (seen.has(key)) continue;
        seen.set(key, { from, move });
        next.push({ cells, balls: rules.balls.slice(), turn: rules.turn });
      }
      if (seen.size % 64 === 0) yield { situations: seen.size, tried };
    }
    level = next;
  }
  return { caught: false, situations: seen.size, tried };
}
export function searchAll(net, most = Infinity) {
  const it = search(net);
  let r = it.next();
  while (!r.done && r.value.situations <= most) r = it.next();
  return r.value;
}
