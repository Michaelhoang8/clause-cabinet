const $ = (id) => document.getElementById(id),
  still = matchMedia("(prefers-reduced-motion:reduce)").matches;
const COLOUR = { left: "#ff6fae", right: "#ffd42e" };
const LINES = [
  null,
  "// It should only move on when a ball was taken.\nif (pop || (BUG == 1 && out_valid && !out_ready))\n    read_pointer <= read_pointer + 1'b1;",
  "// With the fault, `turn` is ignored.\nassign selected = b_valid && (!a_valid || (BUG != 2 && turn));",
  "// With the fault, `flush` never gets here.\nif (rst || (flush && BUG != 3)) begin\n    occupancy <= 0;",
  "// With the fault, neither door can ever open.\nassign a_ready = BUG != 4 && !rst && !flush && space && !selected;",
];
let machines, now, moves;

function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}
function fresh(order = shuffle([0, 1, 2, 3, 4])) {
  machines = order.map((fault, i) => ({ fault, number: i + 1, chip: new Chip(CHIPS[fault]), next: { left: 1, right: 1 }, log: [], tray: [], goes: 0, guess: null, view: null }));
  for (const m of machines) m.view = front(m.chip);
  now = 0;
  moves = { left: true, right: false, crank: false, empty: false };
  draw();
}

/* One machine, drawn. The dome is frosted: you can only see the counter and the window. */
const ball = (x, y, b, r = 15) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${COLOUR[b.side]}" stroke="#10302f" stroke-width="3"/><text x="${x}" y="${y + r * 0.36}" text-anchor="middle" font-family="Text" font-weight="900" font-size="${r}" fill="#10302f">${b.ball || "?"}</text>`;
function picture(m, big) {
  const v = m.view,
    n = m.next;
  return `<svg viewBox="${big ? "0 0 300 430" : "40 70 220 350"}" aria-hidden="true">
${big ? `<path d="M22 40h62l34 62-26 14-34-46H22z" fill="#fff" stroke="#10302f" stroke-width="4" stroke-linejoin="round"/><path d="M278 40h-62l-34 62 26 14 34-46h36z" fill="#fff" stroke="#10302f" stroke-width="4" stroke-linejoin="round"/>${ball(42, 24, { side: "left", ball: n.left })}${ball(258, 24, { side: "right", ball: n.right })}` : ""}
<path d="M126 84h48v18h-48z" fill="#e3201b" stroke="#10302f" stroke-width="5"/>
<path d="M96 258h108l16 64H80z" fill="#e3201b" stroke="#10302f" stroke-width="5" stroke-linejoin="round"/>
<circle cx="150" cy="182" r="88" fill="#dff7f6" stroke="#10302f" stroke-width="5"/>
<path d="M92 146a66 66 0 0 1 42-34" fill="none" stroke="#fff" stroke-width="11" stroke-linecap="round"/>
<text x="150" y="196" text-anchor="middle" font-family="Show" font-size="86" fill="#10302f">${v.inside}</text>${big ? `<text x="150" y="230" text-anchor="middle" font-family="Text" font-weight="850" font-size="19" fill="#10302f">inside</text>` : ""}
<rect x="72" y="318" width="156" height="88" rx="14" fill="#e3201b" stroke="#10302f" stroke-width="5"/>
<rect x="88" y="332" width="58" height="58" rx="10" fill="#10302f"/>${v.window ? ball(117, 361, v.window, 21) : ""}
<circle cx="190" cy="361" r="25" fill="#ffd42e" stroke="#10302f" stroke-width="5"/><path d="M190 361m-15 0h30" stroke="#10302f" stroke-width="9" stroke-linecap="round"/></svg>`;
}

function draw() {
  $("row").innerHTML = machines.map((m, i) => `<button data-i="${i}" aria-pressed="${i === now}" data-done="${m.guess === null ? "" : m.guess === m.fault ? "yes" : "no"}">${picture(m, false)}<span>${m.guess === null ? `No. ${m.number}` : m.guess === m.fault ? "Solved" : "Missed"}</span></button>`).join("");
  for (const b of $("row").children) b.onclick = () => ((now = +b.dataset.i), draw());
  const m = machines[now];
  $("which").textContent = `Machine ${m.number}`;
  $("big").innerHTML = picture(m, true) + `<div style="min-height:48px"><p>${m.tray.length ? "Came out:" : "Nothing’s come out yet."}</p><svg viewBox="0 0 300 40" aria-hidden="true">${m.tray.slice(-8).map((b, i) => ball(19 + i * 37, 20, b)).join("")}</svg></div>`;
  const text = { left: "Drop in from the left", right: "Drop in from the right", crank: "Turn the crank", empty: "Press empty" };
  $("do").innerHTML = Object.entries(text).map(([k, t]) => `<button data-k="${k}" aria-pressed="${moves[k]}"><i></i>${t}</button>`).join("");
  for (const b of $("do").children) b.onclick = () => ((moves[b.dataset.k] = !moves[b.dataset.k]), draw(), $("do").querySelector(`[data-k=${b.dataset.k}]`).focus());
  $("log").innerHTML = m.log.map((t, i) => `<li><b>${m.log.length - i}.</b> ${t}</li>`).join("");
  $("guess").innerHTML = FAULTS.map(([t], i) => `<button data-i="${i}" ${m.guess === null ? "" : "disabled"} class="${m.guess === null ? "" : i === m.fault ? "right" : i === m.guess ? "wrong" : ""}">${t}</button>`).join("");
  for (const b of $("guess").children) b.onclick = () => ((m.guess = +b.dataset.i), draw());
  tell(m);
  board(m.chip);
  const { cells, gates } = m.chip.net;
  $("gates").textContent = `This is what’s running machine ${m.number}: ${cells.length} memory cells and ${gates.length} gates. Each one is a tiny switch, and it’s lit when it’s on. Press Go to see them change.`;
}
const did = (move) => {
  const list = [move.left && move.right ? "drop one in from both sides" : move.left ? "drop one in from the left" : move.right ? "drop one in from the right" : "", move.crank ? "turn the crank" : "", move.empty ? "press empty" : ""].filter(Boolean);
  return list.length ? list.join(" and ") : "do nothing";
};
function tell(m) {
  if (m.guess === null) return ($("told").innerHTML = m.goes ? `<p>${m.goes} ${m.goes === 1 ? "go" : "goes"} so far.</p>` : "");
  const right = m.guess === m.fault,
    r = searchAll(CHIPS[m.fault], m.fault === 0 ? 0 : Infinity);
  const quick = r.caught ? ` The quickest way to catch it: ${r.path.map(did).join(", then ")}.` : "";
  const over = machines.every((x) => x.guess !== null),
    score = machines.filter((x) => x.guess === x.fault).length;
  $("told").innerHTML = `<p>${right ? "That’s it." : `Not quite. ${m.fault ? "It’s the green one." : "This was the good one."}`} ${FAULTS[m.fault][1]}${quick}</p>${LINES[m.fault] ? `<pre>${LINES[m.fault].replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre>` : ""}${over ? `<p><b>You got ${score} of 5 in ${machines.reduce((n, x) => n + x.goes, 0)} goes.</b></p><button class="go" id="again">New machines</button>` : ""}`;
  if (over) $("again").onclick = () => fresh();
}
const named = (b) => !b.ball ? "a ball nobody dropped in" : `${b.side === "left" ? "pink" : "yellow"} ${b.ball}`;
$("go").onclick = () => {
  const m = machines[now],
    got = go(m.chip, { ...moves, ball: m.next.left, other: m.next.right }),
    say = [];
  if (moves.left || moves.right) {
    const went = got.left ? `Pink ${m.next.left} went in` : got.right ? `Yellow ${m.next.right} went in` : "";
    say.push(went ? went + (moves.left && moves.right ? `. The other side has to wait` : "") : moves.left && moves.right ? "Neither ball went in" : "The ball didn’t go in");
  }
  if (moves.crank) say.push(got.came ? `${named(got.came)} came out`.replace(/^./, (c) => c.toUpperCase()) : "Nothing came out");
  if (moves.empty) say.push("Pressed empty");
  if (!say.length) say.push("Did nothing");
  if (got.left) m.next.left++;
  if (got.right) m.next.right++;
  if (got.came) m.tray.push(got.came);
  m.goes++;
  m.view = { inside: got.inside, window: got.window };
  m.log.unshift(`${say.join(". ")}. ${got.window ? `${named(got.window).replace(/^./, (c) => c.toUpperCase())} is in the window.` : "The window’s empty."}`);
  draw();
};

/* The gates, laid out by how many other gates come before them. */
function board(chip) {
  const { net, wires } = chip,
    css = $("board").parentElement.clientWidth,
    dpr = Math.min(2, devicePixelRatio || 1),
    depth = new Map(net.cells.map(([, q]) => [q, 0])),
    layers = [net.cells.map(([, q]) => q)];
  for (const [, a, b, y] of net.gates) {
    const d = 1 + Math.max(depth.get(a) ?? 0, depth.get(b) ?? 0);
    depth.set(y, d);
    (layers[d] ??= []).push(y);
  }
  const all = layers.flat(),
    size = css < 600 ? 20 : 27,
    across = Math.floor((css - 24) / size),
    down = Math.ceil(all.length / across),
    pen = $("board").getContext("2d"),
    kind = new Map(net.gates.map(([k, , , y]) => [y, k]));
  $("board").width = css * dpr;
  $("board").height = (down * size + 24) * dpr;
  pen.scale(dpr, dpr);
  all.forEach((w, i) => {
    const x = 12 + (i % across) * size,
      y = 12 + Math.floor(i / across) * size,
      on = wires[w] & 1,
      k = kind.get(w);
    pen.fillStyle = on ? "#ffd42e" : "#0a3f3e";
    pen.strokeStyle = on ? "#fff" : "#2f8f8b";
    pen.lineWidth = 2;
    pen.beginPath();
    const s = size - 7;
    if (!k) pen.rect(x + 2, y + 2, s, s);
    else if (k === "and") pen.roundRect(x + 2, y + 2, s, s, [0, s / 2, s / 2, 0]);
    else if (k === "not") (pen.moveTo(x + 2, y + 2), pen.lineTo(x + 2 + s, y + 2 + s / 2), pen.lineTo(x + 2, y + 2 + s), pen.closePath());
    else pen.roundRect(x + 2, y + 2, s, s, s / 2);
    pen.fill();
    pen.stroke();
  });
}

$("prove").onclick = () => {
  $("prove").disabled = true;
  const jobs = machines.map((m) => ({ m, it: search(CHIPS[m.fault]) }));
  const lines = [];
  const step = () => {
    const began = performance.now();
    while (jobs.length && performance.now() - began < 30) {
      const { m, it } = jobs[0],
        r = it.next();
      if (r.done) {
        jobs.shift();
        lines.push(r.value.caught ? `One is caught after ${r.value.path.length} ${r.value.path.length === 1 ? "go" : "goes"}.` : `One never slips up. That’s all ${r.value.situations.toLocaleString("en-US")} situations it can get into, and all ${r.value.tried.toLocaleString("en-US")} moves.`);
        void m;
      } else $("proof").textContent = `${r.value.situations.toLocaleString("en-US")} situations so far…`;
    }
    if (jobs.length) return requestAnimationFrame(step);
    // Which machine is which stays a secret, so the answers are sorted.
    $("proof").textContent = lines.sort().join(" ");
    $("prove").disabled = false;
  };
  step();
};
let width = innerWidth;
addEventListener("resize", () => innerWidth !== width && ((width = innerWidth), board(machines[now].chip)));
fresh();
document.fonts.ready.then(draw);
