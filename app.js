"use strict";

/*
 * HEXSIGHT: hex recall trainer.
 *
 * Decimal drills. A byte is HI*16 + LO, so each stage trains one piece until
 * recall is automatic:
 *   NIBBLE  0-F   -> 0-15       (the low digit)
 *   ANCHOR  X0    -> X*16       (the 16 "landmarks": 0,16,32 ... 240)
 *   BYTE    00-FF -> 0-255      (anchor + nibble, drilled until it's one glance)
 *
 * Text drills:
 *   ASCII   20-7E -> the character (type it)
 *   UTF-8   00-FF -> the byte's role: 0 continuation, 1-4 sequence length,
 *                    "." invalid
 *
 * Scheduling is a Leitner-style box per item (0-5). A fast correct answer moves
 * an item up a box; a slow correct answer leaves it where it is; a miss sends
 * it back to 0. New items join the active pool only once the pool is mostly
 * stable, so you are never juggling more unknowns than working memory holds.
 */

const STORE_KEY = "hexsight.v1";
const LEGACY_STORE_KEY = "xtrain.v1";       // pre-rename progress, migrated on load
const QUEUE_LEN = 3;          // items shown in the NEXT preview
const MAX_BOX = 5;
const MASTERED = 4;

/* ---------------- helpers ---------------- */

function hex(n, width) {
  return n.toString(16).toUpperCase().padStart(width, "0");
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, k) => a + k);
const showChar = ch => (ch === " " ? "SP" : ch);

/* ---------------- ASCII ---------------- */

const ASCII_LO = 0x20;                       // printable range 20-7E
const isUpper = v => v >= 0x41 && v <= 0x5a;
const isLower = v => v >= 0x61 && v <= 0x7a;
const isDigit = v => v >= 0x30 && v <= 0x39;

function asciiExplain(v) {
  const h = hex(v, 2), ch = String.fromCharCode(v);
  if (isUpper(v)) return `${h} -> LETTER #${v - 0x40} (A=41) -> ${ch}`;
  if (isLower(v)) return `${h} -> LETTER #${v - 0x60} (a=61) -> ${ch}`;
  if (isDigit(v)) return `${h} = 3${hex(v & 15, 1)} -> DIGIT ${ch}`;
  if (v === 0x20) return `${h} -> SPACE`;
  return `${h} -> ${ch}`;
}

// Letters first (most useful), then digits, then punctuation.
function asciiOrder() {
  const idx = v => v - ASCII_LO;
  const all = range(0x20, 0x7e);
  return [
    ...shuffle(all.filter(isUpper)),
    ...shuffle(all.filter(isLower)),
    ...shuffle(all.filter(isDigit)),
    ...shuffle(all.filter(v => !isUpper(v) && !isLower(v) && !isDigit(v))),
  ].map(idx);
}

/* ---------------- UTF-8 ---------------- */

function utf8Role(v) {
  if (v < 0x80) return "1";
  if (v < 0xc0) return "0";
  if (v < 0xc2) return ".";       // C0, C1: overlong
  if (v < 0xe0) return "2";
  if (v < 0xf0) return "3";
  if (v < 0xf5) return "4";
  return ".";                     // F5+: past U+10FFFF / never valid
}

function utf8Explain(v) {
  const h = hex(v, 2);
  if (v < 0x80) return `${h} = 0xxxxxxx -> ASCII, 1 BYTE (1)`;
  if (v < 0xc0) return `${h} = 10xxxxxx -> CONTINUATION (0)`;
  if (v < 0xc2) return `${h} = 110xxxxx BUT OVERLONG -> INVALID (.)`;
  if (v < 0xe0) return `${h} = 110xxxxx -> LEADS 2 BYTES (2)`;
  if (v < 0xf0) return `${h} = 1110xxxx -> LEADS 3 BYTES (3)`;
  if (v < 0xf5) return `${h} = 11110xxx -> LEADS 4 BYTES (4)`;
  if (v < 0xf8) return `${h} = 11110xxx BUT > U+10FFFF -> INVALID (.)`;
  return `${h} = 11111xxx -> NEVER VALID (.)`;
}

/* ---------------- modes ----------------
 * value(i):  the number behind the item (bits, dial, colour, pitch)
 * answer(i): the exact string to type
 * input:     "num" | "role" | "char": which keys count as answers
 */

const MODES = {
  nibble: {
    count: 16, targetMs: 1000, dialMax: 16, startPool: 4, maxWeak: 3,
    input: "num", label: "DEC", pad: true, map: "n16",
    prompt: i => hex(i, 1),
    value: i => i,
    answer: i => String(i),
    mapNib: i => i,
    explain: i => `${hex(i, 1)} = ${i}`,
    arm: "NIBBLE DRILL ARMED. TYPE THE DECIMAL VALUE",
  },
  anchor: {
    count: 16, targetMs: 1500, dialMax: 256, startPool: 4, maxWeak: 3,
    input: "num", label: "DEC", pad: true, map: "n16",
    prompt: i => hex(i, 1) + "0",
    value: i => i * 16,
    answer: i => String(i * 16),
    explain: i => `${hex(i, 1)}0 = ${i} x 16 = ${i * 16}`,
    arm: "ANCHOR DRILL ARMED. TYPE THE DECIMAL VALUE",
  },
  byte: {
    count: 256, targetMs: 2500, dialMax: 256, startPool: 6, maxWeak: 4,
    input: "num", label: "DEC", pad: true, map: "n256",
    prompt: i => hex(i, 2),
    value: i => i,
    answer: i => String(i),
    explain: i => `${hex(i, 2)} = ${hex(i >> 4, 1)}0 + ${hex(i & 15, 1)} = ${(i >> 4) * 16} + ${i & 15} = ${i}`,
    arm: "BYTE DRILL ARMED. TYPE THE DECIMAL VALUE",
  },
  ascii: {
    count: 0x7e - ASCII_LO + 1, targetMs: 2000, dialMax: 256, startPool: 5, maxWeak: 4,
    input: "char", label: "CHR", pad: false, map: "nchar",
    prompt: i => hex(i + ASCII_LO, 2),
    value: i => i + ASCII_LO,
    answer: i => String.fromCharCode(i + ASCII_LO),
    show: i => showChar(String.fromCharCode(i + ASCII_LO)),
    explain: i => asciiExplain(i + ASCII_LO),
    order: asciiOrder,
    arm: "ASCII DRILL ARMED. TYPE THE CHARACTER",
  },
  utf8: {
    count: 256, targetMs: 1200, dialMax: 256, startPool: 16, maxWeak: 6,
    input: "role", label: "LEN", pad: true, map: "n256",
    prompt: i => hex(i, 2),
    value: i => i,
    answer: i => utf8Role(i),
    explain: utf8Explain,
    arm: "UTF-8 ROLE: 0=CONTINUATION  1-4=SEQUENCE LENGTH  .=INVALID",
  },
};

const ACCEPTS = {
  num: ch => /^[0-9]$/.test(ch),
  role: ch => /^[0-9.]$/.test(ch),
  char: ch => ch.length === 1 && ch >= " " && ch <= "~",
};

/*
 * Tetris guideline colors, ordered as a rainbow so hue reads as magnitude.
 * A nibble takes COLORS[n >> 1]: pairs share a color and the shape's last bit
 * tells them apart. Grey is the "garbage block" color for 0-1.
 */
const COLORS = [
  "#9a9a9a",   // 0-1  garbage grey
  "#f03030",   // 2-3  Z red
  "#f0a000",   // 4-5  L orange
  "#f0f000",   // 6-7  O yellow
  "#00f000",   // 8-9  S green
  "#00f0f0",   // A-B  I cyan
  "#3a5cff",   // C-D  J blue (lifted from #0000f0 so it reads on black)
  "#b040ff",   // E-F  T purple (lifted from #a000f0)
];
const nibColor = n => COLORS[n >> 1];

function rgba(hexColor, alpha) {
  const v = parseInt(hexColor.slice(1), 16);
  return `rgba(${v >> 16},${(v >> 8) & 255},${v & 255},${alpha})`;
}

/* ---------------- persistence ---------------- */

function freshMode(name) {
  const c = MODES[name];
  return {
    order: c.order ? c.order() : shuffle([...Array(c.count).keys()]),  // introduction order
    introduced: 0,
    items: {},                              // index -> {box, n, ok, ms, last}
    turn: 0,
  };
}

function load() {
  // Carry progress over from the old name once, then drop the old key.
  const legacy = localStorage.getItem(LEGACY_STORE_KEY);
  if (legacy !== null) {
    if (localStorage.getItem(STORE_KEY) === null) localStorage.setItem(STORE_KEY, legacy);
    localStorage.removeItem(LEGACY_STORE_KEY);
  }
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY));
    if (s && s.modes) {
      for (const m of Object.keys(MODES)) s.modes[m] ??= freshMode(m);
      if (!MODES[s.mode]) s.mode = "nibble";
      s.color ??= true;
      s.pad ??= true;
      s.sound ??= true;
      return s;
    }
  } catch { /* fall through to a fresh store */ }
  const modes = {};
  for (const m of Object.keys(MODES)) modes[m] = freshMode(m);
  return { mode: "nibble", shape: true, color: true, pad: true, sound: true, modes };
}

const store = load();
const save = () => localStorage.setItem(STORE_KEY, JSON.stringify(store));

/* ---------------- scheduler ---------------- */

const session = { hits: 0, total: 0, streak: 0, recentMs: [] };
let queue = [];
let current = null;     // { idx, startedAt }
let typed = "";
let locked = false;

const md = () => store.modes[store.mode];
const cfg = () => MODES[store.mode];
const shown = (c, i) => (c.show ? c.show(i) : c.answer(i));
const padActive = () => store.pad && cfg().pad;

function active() {
  const m = md();
  return m.order.slice(0, m.introduced);
}

function maybeIntroduce() {
  const m = md(), c = cfg();
  if (m.introduced < c.startPool) {
    m.introduced = Math.min(c.startPool, c.count);
    return null;
  }
  const weak = active().filter(i => (m.items[i]?.box ?? 0) < 2).length;
  if (weak < c.maxWeak && m.introduced < c.count) {
    return m.order[m.introduced++];
  }
  return null;
}

function weight(i) {
  const m = md(), c = cfg();
  const it = m.items[i];
  if (!it) return 40;                                   // never seen: high priority
  const strength = (MAX_BOX + 1 - it.box) ** 2;
  const slowness = Math.min(3, Math.max(0.5, it.ms / c.targetMs));
  const staleness = 1 + (m.turn - it.last) / 10;
  return strength * slowness * staleness;
}

function pick(exclude) {
  const pool = active().filter(i => !exclude.includes(i));
  if (pool.length === 0) return active()[0];
  const ws = pool.map(weight);
  let r = Math.random() * ws.reduce((a, b) => a + b, 0);
  for (let k = 0; k < pool.length; k++) {
    r -= ws[k];
    if (r <= 0) return pool[k];
  }
  return pool[pool.length - 1];
}

function fillQueue() {
  while (queue.length < QUEUE_LEN) {
    const fresh = maybeIntroduce();
    const exclude = [...queue, current?.idx].filter(v => v !== undefined);
    queue.push(fresh ?? pick(exclude));
  }
}

function record(idx, ok, ms) {
  const m = md(), c = cfg();
  const it = m.items[idx] ??= { box: 0, n: 0, ok: 0, ms: c.targetMs * 2, last: 0 };
  const was = it.box;
  it.n++;
  it.last = m.turn++;
  if (ok) {
    it.ok++;
    it.ms = it.ms * 0.6 + ms * 0.4;
    if (ms <= c.targetMs) it.box = Math.min(MAX_BOX, it.box + 1);
  } else {
    it.box = 0;
  }
  save();
  return { was, now: it.box };
}

/* ---------------- rendering ---------------- */

const $ = id => document.getElementById(id);
const els = {
  bits: $("bits"), hex: $("hex"), answer: $("answer"), next: $("next"),
  answerLabel: $("answer-label"),
  dial: $("dial"), streak: $("streak"), acc: $("acc"), speed: $("speed"),
  map: $("map"), mapLabel: $("map-label"), status: $("status"),
  readout: document.querySelector(".readout-panel"),
  shapeKey: $("shape-key"),
  colorKey: $("color-key"),
  padKey: $("pad-key"),
  soundKey: $("sound-key"),
  pad: $("pad"),
  grid: document.querySelector(".grid"),
};

/* ---------------- numpad ---------------- */

// Real keypad layout. [label, key value|"ent"|null, extra classes]
const PAD_LAYOUT = [
  ["NUM", null, "inert"], ["/", null, "inert"], ["*", null, "inert"], ["-", null, "inert"],
  ["7", "7"], ["8", "8"], ["9", "9"], ["+", null, "inert tall"],
  ["4", "4"], ["5", "5", "home"], ["6", "6"],
  ["1", "1"], ["2", "2"], ["3", "3"], ["ENT", "ent", "tall ent"],
  ["0", "0", "zero"], [".", "."],
];
const padKeys = {};       // key value -> button
const padTimers = new Map();

function buildPad() {
  for (const [label, val, cls = ""] of PAD_LAYOUT) {
    const b = document.createElement("button");
    b.className = `pk ${cls}`;
    b.textContent = label;
    b.tabIndex = -1;
    if (val) {
      padKeys[val] = b;
      // pointerdown + preventDefault: instant on touch, never steals focus
      b.addEventListener("pointerdown", e => {
        e.preventDefault();
        if (val === "ent") pressEnter(); else pressChar(val);
      });
    }
    els.pad.appendChild(b);
  }
}

/* "." only means something in the UTF-8 drill. */
function renderPad() {
  padKeys["."].classList.toggle("inert", cfg().input !== "role");
}

function flashPad(val, cls, ms = 140) {
  const b = padKeys[val];
  if (!b || !padActive()) return;
  clearTimeout(padTimers.get(b));
  b.classList.remove("press", "bad", "hint");
  void b.offsetWidth;                       // restart the flash if repeated
  b.classList.add(cls);
  padTimers.set(b, setTimeout(() => b.classList.remove(cls), ms));
}

/* After a miss, replay the correct keys on the pad (and as DTMF). Returns its duration. */
function hintPad(answer) {
  if (!cfg().pad || (!store.pad && !store.sound)) return 0;
  const STEP = 340, START = 350;
  [...answer].forEach((d, k) =>
    setTimeout(() => { flashPad(d, "hint", STEP - 60); Sfx.hint(d); }, START + k * STEP));
  return START + answer.length * STEP;
}

/* ---------------- bits ---------------- */

function buildBits() {
  const places = $("places");
  els.bits.innerHTML = places.innerHTML = "";
  for (let b = 7; b >= 0; b--) {
    if (b === 3) {                       // nibble gap
      els.bits.appendChild(document.createElement("span"));
      places.appendChild(document.createElement("span"));
    }
    const d = document.createElement("div");
    d.className = "bit";
    d.dataset.bit = b;
    els.bits.appendChild(d);

    const p = document.createElement("div");
    p.className = "bit";
    p.dataset.bit = b;
    p.textContent = 1 << b;
    places.appendChild(p);
  }
}

/* In NIBBLE mode the high places don't apply: fade them like the high bits. */
function renderPlaces() {
  for (const p of $("places").querySelectorAll(".bit")) {
    p.style.opacity = store.mode === "nibble" && +p.dataset.bit >= 4 ? 0.25 : 1;
  }
}

function renderBits(value, reveal) {
  els.bits.classList.toggle("hidden", !store.shape);
  els.bits.classList.toggle("color", store.color);
  for (const d of els.bits.querySelectorAll(".bit")) {
    const b = +d.dataset.bit;
    const on = value !== null && (value >> b) & 1;
    const nib = b >= 4 ? value >> 4 : value & 15;
    d.style.setProperty("--c", nibColor(nib));
    d.textContent = on ? "1" : "0";
    d.classList.toggle("on", !!on);
    d.classList.toggle("reveal", !!reveal);
    // In nibble mode the high row is meaningless: fade it out.
    d.style.opacity = store.mode === "nibble" && b >= 4 ? 0.25 : 1;
  }
}

/* ---------------- dial ---------------- */

/* 270 degree sweep, 16 sectors (one per high nibble). */
const DIAL = { cx: 100, cy: 100, r: 78, start: 225, sweep: 270 };

function dialAngle(v, max) {
  return DIAL.start - (v / max) * DIAL.sweep;
}
function polar(angleDeg, r) {
  const a = angleDeg * Math.PI / 180;
  return [DIAL.cx + r * Math.cos(a), DIAL.cy - r * Math.sin(a)];
}

function buildDial() {
  const max = cfg().dialMax;
  const svg = [];
  const step = max / 16;

  // sectors (lit as a hint for the high nibble)
  for (let s = 0; s < 16; s++) {
    const a0 = dialAngle(s * step, max), a1 = dialAngle((s + 1) * step, max);
    const [x0, y0] = polar(a0, DIAL.r), [x1, y1] = polar(a1, DIAL.r);
    const [x2, y2] = polar(a1, DIAL.r - 16), [x3, y3] = polar(a0, DIAL.r - 16);
    svg.push(`<path class="sector" data-s="${s}" d="M${x0},${y0} A${DIAL.r},${DIAL.r} 0 0 1 ${x1},${y1} L${x2},${y2} A${DIAL.r - 16},${DIAL.r - 16} 0 0 0 ${x3},${y3} Z"/>`);
  }

  // outer arc
  const [ax0, ay0] = polar(DIAL.start, DIAL.r), [ax1, ay1] = polar(DIAL.start - DIAL.sweep, DIAL.r);
  svg.push(`<path class="arc" stroke-width="3" d="M${ax0},${ay0} A${DIAL.r},${DIAL.r} 0 1 1 ${ax1},${ay1}"/>`);

  // ticks: 17 boundaries, long every 4
  for (let s = 0; s <= 16; s++) {
    const a = dialAngle(s * step, max);
    const long = s % 4 === 0;
    const [x0, y0] = polar(a, DIAL.r), [x1, y1] = polar(a, DIAL.r - (long ? 16 : 8));
    svg.push(`<line class="tick" stroke-width="${long ? 3 : 2}" x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}"/>`);
    if (long) {
      const v = Math.min(s * step, max - 1);
      const [tx, ty] = polar(a, DIAL.r - 30);
      svg.push(`<text x="${tx}" y="${ty + 5}" font-size="14" text-anchor="middle">${v}</text>`);
      const [hx, hy] = polar(a, DIAL.r + 13);
      svg.push(`<text x="${hx}" y="${hy + 4}" font-size="11" text-anchor="middle" opacity=".6">${hex(v, max > 16 ? 2 : 1)}</text>`);
    }
  }

  svg.push(`<line class="needle" id="needle" x1="100" y1="100" x2="100" y2="34" style="opacity:0"/>`);
  svg.push(`<circle class="hub" cx="100" cy="100" r="14"/>`);
  svg.push(`<text x="100" y="150" font-size="16" text-anchor="middle">DEC</text>`);
  els.dial.innerHTML = svg.join("");
  colorDial();
}

/* Each sector is one high nibble (or one value in NIBBLE mode). */
function colorDial() {
  els.dial.classList.toggle("color", store.color);
  for (const p of els.dial.querySelectorAll(".sector")) {
    p.style.fill = store.color ? nibColor(+p.dataset.s) : "";
  }
}

function renderDial(idx, showNeedle) {
  const c = cfg();
  const value = c.value(idx);
  const sector = Math.floor(value / (c.dialMax / 16));
  for (const p of els.dial.querySelectorAll(".sector")) {
    p.classList.toggle("lit", store.shape && +p.dataset.s === sector);
  }
  const needle = $("needle");
  needle.style.opacity = showNeedle ? 1 : 0;
  if (showNeedle) {
    const rot = 90 - dialAngle(value, c.dialMax);
    needle.style.transform = `rotate(${rot}deg)`;
  }
}

/* ---------------- legend + hex ---------------- */

function buildLegend() {
  const lg = $("legend");
  for (let n = 0; n < 16; n++) {
    const d = document.createElement("div");
    d.className = "lg";
    d.textContent = hex(n, 1);
    d.style.setProperty("--c", nibColor(n));
    lg.appendChild(d);
  }
}

/* Highlight the digits on screen; tag HI/LO when there are two. */
function renderLegend(text) {
  const lg = $("legend");
  lg.classList.toggle("mono", !store.color);
  const cells = lg.children;
  for (const d of cells) { d.classList.remove("cur"); delete d.dataset.tag; }
  const digits = [...text].map(ch => parseInt(ch, 16));
  digits.forEach((n, k) => {
    cells[n].classList.add("cur");
    if (digits.length === 2) {
      const tag = k === 0 ? "HI" : "LO";
      cells[n].dataset.tag = cells[n].dataset.tag ? "HI/LO" : tag;
    }
  });
}

function renderHex(idx) {
  const text = cfg().prompt(idx);
  renderLegend(text);
  if (!store.color) {
    els.hex.textContent = text;
    return;
  }
  els.hex.innerHTML = [...text]
    .map(ch => `<span style="color:${nibColor(parseInt(ch, 16))}">${ch}</span>`)
    .join("");
}

/* ---------------- map, stats, keys ---------------- */

function renderMap() {
  const m = md(), c = cfg();
  els.map.className = "map " + c.map;
  if (els.map.children.length !== c.count) {
    els.map.innerHTML = "";
    for (let i = 0; i < c.count; i++) {
      const d = document.createElement("div");
      d.className = "cell";
      if (c.map === "n16") d.textContent = c.prompt(i);
      if (c.map === "nchar") d.textContent = c.answer(i);
      els.map.appendChild(d);
    }
  }
  const introducedSet = new Set(active());
  [...els.map.children].forEach((d, i) => {
    const it = m.items[i];
    if (!introducedSet.has(i) && !it) {
      d.style.background = "transparent";
      d.style.color = "var(--dim)";
    } else {
      const box = it?.box ?? 0;
      const alpha = 0.12 + (box / MAX_BOX) * 0.88;
      const nib = c.mapNib ? c.mapNib(i) : c.value(i) >> 4;
      d.style.background = rgba(store.color ? nibColor(nib) : "#9dff9d", alpha);
      d.style.color = box >= 3 ? "var(--bg)" : "var(--fg)";
    }
    d.classList.toggle("cur", current?.idx === i);
  });
  const mastered = Object.values(m.items).filter(it => it.box >= MASTERED).length;
  els.mapLabel.textContent = `${mastered}/${c.count}`;
}

function renderStats() {
  els.streak.textContent = session.streak;
  els.acc.textContent = session.total ? Math.round(100 * session.hits / session.total) : "--";
  const r = session.recentMs;
  els.speed.textContent = r.length ? Math.round(r.reduce((a, b) => a + b, 0) / r.length) : "--";
}

function renderNext() {
  const c = cfg();
  els.next.innerHTML = "<b>NEXT</b>" + queue.map(c.prompt).join(" ");
}

function status(msg) {
  els.status.textContent = msg;
}

function renderKeys() {
  for (const k of document.querySelectorAll("[data-mode]")) {
    k.classList.toggle("active", k.dataset.mode === store.mode);
  }
  els.shapeKey.dataset.on = store.shape ? "1" : "0";
  els.colorKey.dataset.on = store.color ? "1" : "0";
  els.padKey.dataset.on = store.pad ? "1" : "0";
  els.soundKey.dataset.on = store.sound ? "1" : "0";
  Sfx.setEnabled(store.sound);
  els.grid.classList.toggle("pad-on", padActive());
}

/* ---------------- game loop ---------------- */

function nextItem() {
  fillQueue();
  const idx = queue.shift();
  const m = md();
  const isNew = !m.items[idx];
  current = { idx, startedAt: performance.now() };
  typed = "";
  locked = false;
  fillQueue();

  const c = cfg();
  els.readout.classList.remove("hit", "miss");
  renderHex(idx);
  els.answer.textContent = "";
  renderBits(c.value(idx), false);
  renderDial(idx, false);
  renderNext();
  renderMap();
  if (isNew) {
    status(`NEW CONTACT: ${c.explain(idx)}`);
    setTimeout(Sfx.newContact, 120);   // let the hit blip finish first
  }
  return isNew;
}

function submitHit() {
  const ms = performance.now() - current.startedAt;
  const c = cfg();
  const idx = current.idx;
  const fast = ms <= c.targetMs;
  const { was, now } = record(idx, true, ms);
  session.hits++; session.total++; session.streak++;
  session.recentMs.push(ms);
  if (session.recentMs.length > 20) session.recentMs.shift();

  Sfx.hit(c.value(idx), c.dialMax, fast);
  if (was < MASTERED && now >= MASTERED) setTimeout(Sfx.mastered, 140);
  else if (session.streak % 10 === 0) setTimeout(() => Sfx.streak(session.streak), 140);

  locked = true;
  els.readout.classList.add("hit");
  renderBits(c.value(idx), true);
  renderDial(idx, true);
  renderStats();
  status(`${fast ? "HIT" : "SLOW"}  ${c.prompt(idx)} = ${shown(c, idx)}  ${Math.round(ms)} MS`);
  setTimeout(nextItem, fast ? 180 : 450);
}

function submitMiss() {
  const c = cfg();
  const idx = current.idx;
  record(idx, false, 0);
  session.total++; session.streak = 0;
  Sfx.miss();

  locked = true;
  els.readout.classList.add("miss");
  els.answer.textContent = shown(c, idx);
  renderBits(c.value(idx), true);
  renderDial(idx, true);
  renderStats();
  status(`MISS  ${c.explain(idx)}`);
  // bring it back soon
  queue.splice(1, 0, idx);
  queue.length = Math.min(queue.length, QUEUE_LEN);
  const hintMs = hintPad(c.answer(idx));
  // text answers need a moment longer to read
  setTimeout(nextItem, Math.max(c.input === "char" ? 2000 : 1600, hintMs + 400));
}

/* One answer keystroke, from the keyboard or the on-screen pad. */
function pressChar(ch) {
  if (locked || !current) return;
  const c = cfg();
  if (!ACCEPTS[c.input](ch)) return;
  const target = c.answer(current.idx);
  typed += ch;
  els.answer.textContent = c.input === "char" ? showChar(typed) : typed;
  const ok = target.startsWith(typed);
  flashPad(ch, ok ? "press" : "bad", ok ? 140 : 500);
  if (ok && typed !== target) Sfx.key(ch);   // the final key gets the hit sound instead
  if (typed === target) submitHit();
  else if (!ok) submitMiss();
}

function pressEnter() {
  if (locked || !current) return;
  flashPad("ent", "press");
  submitMiss();      // anything still unlocked is incomplete: Enter gives up
}

/*
 * Physical numpad keys report e.code "NumpadN" even with NumLock off, and
 * NumpadDecimal can be "," in some locales: normalise both.
 */
function keyChar(e) {
  if (/^Numpad[0-9]$/.test(e.code)) return e.code.slice(6);
  if (e.code === "NumpadDecimal") return ".";
  if (e.key.length === 1) return e.key;
  return null;
}

function onKey(e) {
  if (e.target.tagName === "BUTTON" && (e.key === "Enter" || e.key === " ")) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;   // leave browser shortcuts alone
  const ch = keyChar(e);
  if (ch !== null && ACCEPTS[cfg().input](ch)) {
    e.preventDefault();      // no scrolling on space / NumLock-off keys, no quick-find on / and '
    pressChar(ch);
  } else if (e.key === "Backspace") {
    if (locked) return;
    typed = typed.slice(0, -1);
    els.answer.textContent = typed;
  } else if (e.key === "Enter") {
    pressEnter();
  }
}

function setMode(mode) {
  store.mode = mode;
  save();
  queue = [];
  current = null;
  buildDial();
  els.map.innerHTML = "";
  els.answerLabel.textContent = cfg().label;
  renderKeys();
  renderPlaces();
  renderPad();
  Sfx.arm();
  if (!nextItem()) status(cfg().arm);
}

/* ---------------- wiring ---------------- */

document.querySelectorAll("[data-mode]").forEach(k =>
  k.addEventListener("click", () => { setMode(k.dataset.mode); k.blur(); }));

function toggle(key, prop) {
  key.addEventListener("click", () => {
    store[prop] = !store[prop];
    save();
    renderKeys();
    Sfx.blip();
    colorDial();
    if (current) {
      renderHex(current.idx);
      renderMap();
      if (!locked) {
        renderBits(cfg().value(current.idx), false);
        renderDial(current.idx, false);
      }
    }
    key.blur();
  });
}
toggle(els.shapeKey, "shape");
toggle(els.colorKey, "color");
toggle(els.padKey, "pad");
toggle(els.soundKey, "sound");

// Audio may only start from a user gesture; capture phase so it runs first.
for (const ev of ["keydown", "pointerdown"]) {
  document.addEventListener(ev, Sfx.unlock, { capture: true });
}

$("reset-key").addEventListener("click", () => {
  if (confirm(`Reset all progress for ${store.mode.toUpperCase()}?`)) {
    store.modes[store.mode] = freshMode(store.mode);
    save();
    setMode(store.mode);
  }
  $("reset-key").blur();
});

document.addEventListener("keydown", onKey);

buildBits();
buildPad();
buildLegend();
renderStats();
setMode(store.mode);
