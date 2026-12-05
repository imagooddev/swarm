import { drawable, GLYPHS } from "/letters.js";
// The replay: the hours counted, played back. Each name is a bubble whose
// area is its launches in the hour showing. Names are other people's words:
// they are drawn on the canvas or set with textContent, never as markup.

const $ = (id) => document.getElementById(id);
const SVG = "http://www.w3.org/2000/svg";
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const n = (v) => v.toLocaleString("en-US");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (v) => String(v).padStart(2, "0");
const day = (t) => {
  const d = new Date(t * 1000);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
};
const clock = (t) => {
  const d = new Date(t * 1000);
  return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
};

const css = getComputedStyle(document.documentElement);
// The canvas cannot read the stylesheet as it draws, so the colours are read here, and again when the mode changes.
const COLOR = {};
const readColours = () => {
  for (const k of ["ink", "paper", "soft", "bar", "accent", "calm"]) COLOR[k] = css.getPropertyValue(`--${k}`).trim();
};
readColours();
addEventListener("themechange", readColours);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", readColours);
const DISPLAY = css.getPropertyValue("--display").trim();
const TEXT = css.getPropertyValue("--text").trim();

const HOUR_MS = 1000; // one hour of launches per second at 1x
const SPEEDS = [1, 2, 4];
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

const canvas = $("canvas");
const ctx = canvas.getContext("2d");
let W = 0;
let H = 0;
let data = null;
let bubbles = [];
let scale = 1; // pixels of radius for one launch
let t = 0; // the hour showing, as a fraction between hours
let shown = -1; // the whole hour the page text describes
let playing = false;
let speed = 0;
let picked = null;
let total = false; // bubbles sized by launches so far, not by the hour showing
let lastFrame = 0;
// Live: the last 60 minutes counted, read again every minute. Its bubbles are
// a set of their own, so the replay is where it was left on the way back.
let live = false;
let liveData = null;
let liveFailed = false;
let liveBubbles = [];
let replayBubbles = [];
const LIVE_MS = 60_000;

/** A bubble's launches at a moment between two hours. */
function valueAt(b, at) {
  if (live) return b.total;
  const s = total ? b.cum : b.series;
  const i = Math.min(Math.floor(at), s.length - 1);
  const j = Math.min(i + 1, s.length - 1);
  const f = at - i;
  const ease = f * f * (3 - 2 * f);
  return s[i] + (s[j] - s[i]) * ease;
}

function size() {
  const box = $("pool").getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = box.width;
  H = box.height;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (live) {
    let sum = 1;
    for (const b of bubbles) sum += b.total;
    scale = Math.sqrt((0.4 * W * H) / (Math.PI * sum));
    return;
  }
  if (!data) return;
  // The fullest hour fills about two fifths of the pool, so nothing ever has to overlap.
  let fullest = 1;
  const end = data.hours.length - 1;
  for (let i = total ? end : 0; i <= end; i++) {
    let sum = 0;
    for (const b of bubbles) sum += (total ? b.cum : b.series)[i];
    if (sum > fullest) fullest = sum;
  }
  scale = Math.sqrt((0.4 * W * H) / (Math.PI * fullest));
}

function step(dt) {
  const cx = W / 2;
  const cy = H / 2;
  const live = [];
  for (const b of bubbles) {
    if (b.pulse > 0) b.pulse -= dt * 0.7;
    b.v = valueAt(b, t);
    const want = b.v > 0.05 ? Math.sqrt(b.v) * scale : 0;
    b.r += (want - b.r) * Math.min(1, dt * 10);
    if (b.r < 0.4) continue;
    // Drawn towards the middle, harder the bigger it is, so the big names hold the centre.
    const pull = 0.6 + Math.min(b.r, 80) / 40;
    b.vx += (cx - b.x) * pull * dt;
    b.vy += (cy - b.y) * pull * dt * (W / Math.max(H, 1));
    b.vx *= 0.86;
    b.vy *= 0.86;
    b.x += b.vx * dt * 6;
    b.y += b.vy * dt * 6;
    live.push(b);
  }
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < live.length; i++) {
      const a = live[i];
      for (let j = i + 1; j < live.length; j++) {
        const b = live[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const gap = a.r + b.r + 2;
        if (Math.abs(dx) > gap || Math.abs(dy) > gap) continue;
        let d = Math.hypot(dx, dy);
        if (d >= gap) continue;
        if (d < 0.01) {
          dx = 0.01 * (i % 2 ? 1 : -1);
          dy = 0.01;
          d = 0.0141;
        }
        const push = (gap - d) / d / 2;
        // The smaller one gives way more.
        const share = (b.r * b.r) / (a.r * a.r + b.r * b.r);
        a.x -= dx * push * 2 * share;
        a.y -= dy * push * 2 * share;
        b.x += dx * push * 2 * (1 - share);
        b.y += dy * push * 2 * (1 - share);
      }
    }
    for (const b of live) {
      b.x = Math.max(b.r, Math.min(W - b.r, b.x));
      b.y = Math.max(b.r, Math.min(H - b.r, b.y));
    }
  }
  return live;
}

function draw(live) {
  ctx.clearRect(0, 0, W, H);
  const hour = Math.round(t);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  // Small ones first, so a big bubble's label is never under a neighbour.
  live.sort((a, b) => a.r - b.r);
  for (const b of live) {
    const hot = live ? b.swarm : b.swarms.has(hour);
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
    ctx.fillStyle = hot ? COLOR.accent : b.r < 7 ? COLOR.bar : COLOR.calm;
    ctx.fill();
    // A ring leaves a bubble that has just grown.
    if (b.pulse > 0 && !still) {
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r + (1 - b.pulse) * 16, 0, Math.PI * 2);
      ctx.globalAlpha = b.pulse * 0.7;
      ctx.lineWidth = 2;
      ctx.strokeStyle = hot ? COLOR.accent : COLOR.ink;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    if (b === picked) {
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = COLOR.ink;
      ctx.stroke();
    }
    if (b.r < 15) continue;
    let font = Math.min(b.r * 0.46, 54);
    ctx.font = `600 ${font}px ${DISPLAY}`;
    const wide = ctx.measureText(b.label).width;
    const room = b.r * 1.7;
    if (wide > room) {
      font *= room / wide;
      ctx.font = `600 ${font}px ${DISPLAY}`;
    }
    if (font < 8) continue;
    const count = b.r > 36;
    ctx.fillStyle = hot ? COLOR.paper : COLOR.ink;
    ctx.fillText(b.label, b.x, b.y - (count ? font * 0.28 : 0));
    if (count) {
      const small = Math.max(11, Math.min(font * 0.5, 20));
      ctx.font = `400 ${small}px ${TEXT}`;
      ctx.fillText(n(Math.round(b.v)), b.x, b.y + font * 0.42 + small * 0.6);
    }
  }
}

/** Moves the ink under the chosen tab. */
function pill(instant) {
  const on = document.querySelector('.mode [aria-pressed="true"]');
  const p = $("pill");
  if (instant) p.style.transition = "none";
  p.style.width = `${on.offsetWidth}px`;
  p.style.transform = `translateX(${on.offsetLeft}px)`;
  if (instant) {
    void p.offsetWidth;
    p.style.transition = "";
  }
}

/** Shows the detail box, arriving. */
function reveal(box) {
  box.hidden = false;
  box.classList.remove("in");
  void box.offsetWidth;
  box.classList.add("in");
}

/**
 * The list beside the bubbles. Rows are kept by name between reads, so in
 * Live a count that went up can be seen going up and a name that changed
 * place slides there; the replay only reuses them, since its hours pass
 * faster than a row could move.
 */
let rows = new Map();
/** The tape across the top: the same names as the list, in the link picture's block letters where they can spell them. */
function renderTape(items) {
  $("tape").replaceChildren(
    ...items.map((it) => {
      const span = el("span", it.swarm ? "swarming" : "");
      const text = String(it.label);
      if (drawable(text)) {
        const CELL = 2;
        let d = "";
        [...text.toUpperCase()].forEach((ch, i) => {
          GLYPHS[ch].split(" ").forEach((cells, r) => {
            for (let k = 0; k < 5; k++) if (cells[k] === "#") d += `M${(i * 6 + k) * CELL} ${r * CELL}h${CELL}v${CELL}h-${CELL}z`;
          });
        });
        const NS = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(NS, "svg");
        svg.setAttribute("width", String((text.length * 6 - 1) * CELL));
        svg.setAttribute("height", String(7 * CELL));
        svg.setAttribute("shape-rendering", "crispEdges");
        const path = document.createElementNS(NS, "path");
        path.setAttribute("d", d);
        svg.appendChild(path);
        span.appendChild(svg);
      } else span.append(text);
      span.appendChild(el("b", "", n(it.count)));
      return span;
    }),
  );
}

function renderTop(items, empty) {
  renderTape(items);
  const list = $("top");
  if (!items.length) {
    rows = new Map();
    return list.replaceChildren(el("li", "quiet", empty));
  }
  const move = live && !still && rows.size > 0;
  const before = new Map();
  if (move) for (const [k, li] of rows) before.set(k, li.getBoundingClientRect().top);
  const next = new Map();
  const lis = items.map((it, i) => {
    let li = rows.get(it.key);
    const fresh = !li;
    if (fresh) {
      li = document.createElement("li");
      const btn = el("button");
      btn.type = "button";
      btn.append(el("span", "place"), el("span", "who"), el("span", "n"));
      btn.addEventListener("click", () => li.pick());
      li.appendChild(btn);
    }
    const btn = li.firstChild;
    const [place, who, num] = btn.children;
    btn.className = it.swarm ? "swarming" : "";
    place.textContent = String(i + 1);
    who.replaceChildren(it.label);
    if (it.note) who.appendChild(el("span", "fresh", it.note));
    num.textContent = n(it.count);
    li.classList.toggle("arrive", move && fresh);
    num.classList.remove("pop");
    if (move && !fresh && it.count > li.count) {
      void num.offsetWidth;
      num.classList.add("pop");
    }
    li.count = it.count;
    li.pick = it.pick;
    next.set(it.key, li);
    return li;
  });
  // Put back only when the order changed: putting a row back drops the keyboard's place in it.
  const same = list.children.length === lis.length && lis.every((li, i) => list.children[i] === li);
  if (!same) {
    const held = list.contains(document.activeElement) ? document.activeElement : null;
    list.replaceChildren(...lis);
    if (held?.isConnected) held.focus();
  }
  if (move) {
    for (const [k, li] of next) {
      const was = before.get(k);
      if (was === undefined) continue;
      const by = was - li.getBoundingClientRect().top;
      if (by) li.animate([{ transform: `translateY(${by}px)` }, { transform: "none" }], { duration: 250, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
    }
  }
  rows = next;
}

/** The page's words for one whole hour: the clock, the list, the strip. */
function describe(hour) {
  if (hour === shown) return;
  shown = hour;
  const at = data.hours[hour];
  $("clock").textContent = `${day(at)}, ${clock(at)} UTC`;
  const swarming = bubbles.filter((b) => b.swarms.has(hour)).length;
  $("sub").textContent = `${n(data.launches[hour])} launches this hour${swarming ? `, ${swarming} ${swarming === 1 ? "name" : "names"} swarming` : ""}`;
  $("scrub").value = String(hour);
  $("scrub").setAttribute("aria-valuetext", `${day(at)} ${clock(at)} UTC`);
  const rects = $("strip").querySelectorAll("rect");
  rects.forEach((r, i) => r.setAttribute("class", i === hour ? "here" : i < hour ? "played" : ""));
  const of = (b) => (total ? b.cum : b.series)[hour];
  const top = bubbles
    .filter((b) => of(b) > 0)
    .sort((a, b) => of(b) - of(a))
    .slice(0, 8);
  renderTop(
    top.map((b) => ({ key: b.ticker, label: b.label, count: of(b), swarm: b.swarms.has(hour), pick: () => pick(b) })),
    "No name was launched more than a handful of times this hour.",
  );
}

const ago = (seconds) => {
  const m = Math.round(seconds / 60);
  if (m < 2) return "just now";
  if (m < 90) return `${m} minutes ago`;
  const h = Math.round(m / 60);
  return h < 36 ? `${h} hours ago` : `${Math.round(h / 24)} days ago`;
};

function coinRow(c, label) {
  const row = el("div", "coin");
  const copy = el("button", "copy", "Copy");
  copy.type = "button";
  copy.setAttribute("aria-label", `Copy the address of ${c.name ?? label}`);
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(c.token);
      copy.textContent = "Copied";
    } catch {
      copy.textContent = "Select it";
    }
    setTimeout(() => (copy.textContent = "Copy"), 1600);
  });
  const meta = el("span", "meta", `${c.name ?? "no name"}, ${c.launchpad}`);
  row.append(el("span", "time", `${clock(c.launchedAt)}:${two(c.launchedAt % 60)}`), el("span", "address", c.token), copy, meta);
  return row;
}

/** The clock and the line under it, which age between reads. */
function liveWords() {
  if (!liveData) {
    $("clock").textContent = liveFailed ? "The live count could not be read." : "Reading the last 60 minutes.";
    $("sub").textContent = liveFailed ? "This page tries again every minute." : "";
    return;
  }
  const swarming = liveData.tickers.filter((k) => k.swarm).length;
  $("clock").textContent = `Live: ${n(liveData.launches)} coins launched in the last hour`;
  // "Refreshed" is the collector's last read, not the newest coin's age: a listing runs a few minutes behind the chain.
  $("sub").textContent = `${swarming ? `${swarming} ${swarming === 1 ? "name" : "names"} swarming` : "No names swarming"}. Refreshed ${ago(Date.now() / 1000 - (liveData.readAt ?? liveData.to))}.`;
}

function describeLive() {
  liveWords();
  if (!liveData) return;
  renderTop(
    liveData.tickers.slice(0, 8).map((k) => {
      const fresh = k.buckets[k.buckets.length - 1];
      return {
        key: k.ticker,
        label: k.label,
        count: k.total,
        swarm: k.swarm,
        // Under the name, so the counts stay in one column.
        note: fresh ? `${n(fresh)} in the last 5 minutes` : "",
        pick: () => {
          const b = liveBubbles.find((x) => x.ticker === k.ticker);
          if (b) pick(b);
        },
      };
    }),
    "No name was launched twice in the last 60 minutes counted.",
  );
}

function takeLive(l) {
  const first = !liveData;
  liveData = l;
  const old = new Map(liveBubbles.map((b) => [b.ticker, b]));
  const box = $("pool").getBoundingClientRect();
  const next = l.tickers.map((k, i) => {
    const b = old.get(k.ticker);
    if (b) {
      old.delete(k.ticker);
      if (k.total > b.total) b.pulse = 1;
      return Object.assign(b, k);
    }
    const turn = i * 2.39996;
    const far = Math.sqrt(i + 0.5) / Math.sqrt(l.tickers.length);
    return { ...k, x: box.width / 2 + Math.cos(turn) * far * box.width * 0.45, y: box.height / 2 + Math.sin(turn) * far * box.height * 0.45, vx: 0, vy: 0, r: 0, v: 0, pulse: first ? 0 : 1 };
  });
  // A name that left the window shrinks away before it goes.
  for (const b of old.values()) {
    if (b.r < 0.4) continue;
    b.total = 0;
    next.push(b);
  }
  liveBubbles = next;
  if (!live) return;
  if (picked && !liveBubbles.includes(picked)) unpick();
  bubbles = liveBubbles;
  size();
  describeLive();
}

async function loadLive() {
  try {
    const res = await fetch("/api/live");
    if (!res.ok) throw new Error(String(res.status));
    const answer = await res.json();
    const l = answer.live;
    if (!l) throw new Error("empty");
    l.readAt = answer.readAt;
    liveFailed = false;
    takeLive(l);
  } catch {
    liveFailed = true;
    if (live) liveWords();
  }
}

async function pickLive(b) {
  picked = b;
  const { from, to } = liveData;
  const box = $("detail");
  reveal(box);
  const wait = el("p", "", "Reading the coins.");
  box.replaceChildren(el("h3", "", b.label), el("p", "", `${n(b.total)} launched in the 60 minutes to ${clock(to)} UTC${b.swarm ? ", a swarm" : ""}.`), wait);
  try {
    const res = await fetch(`/api/swarm?ticker=${encodeURIComponent(b.ticker)}&hour=${from}`);
    if (!res.ok) throw new Error(String(res.status));
    const { launches } = await res.json();
    if (picked !== b || !live) return;
    wait.remove();
    // Newest first: here the newest is the news.
    for (const c of launches.reverse()) box.appendChild(coinRow(c, b.label));
  } catch {
    wait.textContent = "The coins could not be read. Pick the name again.";
    wait.className = "failed";
  }
}

const HINTS = {
  live: "Each bubble is one name. Its size is every coin launched under it in the last 60 minutes counted. Orange is a swarm. A ring means it just grew.",
  hour: "Each bubble is one name. Its size is how many coins launched under it this hour. Orange is a swarm.",
  total: "Each bubble is one name. Its size is every coin launched under it so far. Orange is a swarm this hour.",
};
const HEADS = { live: "Biggest in the last hour", hour: "Biggest this hour", total: "Biggest so far" };

function setMode(m) {
  const was = live;
  live = m === "live";
  total = m === "total";
  for (const id of ["live", "hour", "total"]) $(`by-${id}`).setAttribute("aria-pressed", String(id === m));
  $("top-h").textContent = HEADS[m];
  $("hint").textContent = HINTS[m];
  document.body.classList.toggle("is-live", live);
  if (was !== live) unpick();
  if (live) {
    playing = false;
    label();
    bubbles = liveBubbles;
    // The replay's rows hold an hour's counts: none of them is a count that went up.
    rows = new Map();
    $("top").replaceChildren();
    describeLive();
    loadLive();
  } else {
    bubbles = replayBubbles;
    shown = -1;
  }
  size();
  pill(false);
}

async function pick(b) {
  if (live) return pickLive(b);
  pause();
  picked = b;
  const hour = Math.round(t);
  t = hour;
  const at = data.hours[hour];
  const box = $("detail");
  reveal(box);
  const count = b.series[hour];
  const head = el("h3", "", b.label);
  const line = el("p", "", count ? `${n(count)} launched in the hour from ${clock(at)} UTC on ${day(at)}${b.swarms.has(hour) ? ", a swarm" : ""}.` : `None launched in the hour from ${clock(at)} UTC on ${day(at)}.`);
  box.replaceChildren(head, line);
  if (!count) return;
  const wait = el("p", "", "Reading the coins.");
  box.appendChild(wait);
  try {
    const res = await fetch(`/api/swarm?ticker=${encodeURIComponent(b.ticker)}&hour=${at}`);
    if (!res.ok) throw new Error(String(res.status));
    const { launches } = await res.json();
    if (picked !== b || Math.round(t) !== hour) return;
    wait.remove();
    for (const c of launches) box.appendChild(coinRow(c, b.label));
  } catch {
    wait.textContent = "The coins could not be read. Pick the name again.";
    wait.className = "failed";
  }
}

function unpick() {
  picked = null;
  $("detail").hidden = true;
}

function label() {
  $("play").textContent = playing ? "Pause" : t >= data.hours.length - 1 ? "Replay" : "Play";
}

function pause() {
  playing = false;
  label();
}

function play() {
  if (live) setMode("hour");
  if (t >= data.hours.length - 1) t = 0;
  unpick();
  playing = true;
  $("hint").hidden = true;
  label();
}

function frame(now) {
  const dt = Math.min((now - lastFrame) / 1000, 0.05);
  lastFrame = now;
  if (playing) {
    t += (dt * 1000 * SPEEDS[speed]) / HOUR_MS;
    const end = data.hours.length - 1;
    if (t >= end) {
      t = end;
      pause();
    }
  }
  if (!live) describe(Math.round(t));
  // Nothing is drawn while the reader is down in the board.
  if (window.scrollY < innerHeight) draw(step(dt));
  requestAnimationFrame(frame);
}

function strip() {
  const top = Math.max(...data.launches, 1);
  const s = document.createElementNS(SVG, "svg");
  s.setAttribute("viewBox", `0 0 ${data.launches.length} 100`);
  s.setAttribute("preserveAspectRatio", "none");
  data.launches.forEach((v, i) => {
    const r = document.createElementNS(SVG, "rect");
    const h = Math.max(3, (v / top) * 100);
    for (const [k, val] of Object.entries({ x: i + 0.1, y: 100 - h, width: 0.8, height: h })) r.setAttribute(k, val);
    s.appendChild(r);
  });
  $("strip").replaceChildren(s);
}

function at(event) {
  const box = canvas.getBoundingClientRect();
  const x = event.clientX - box.left;
  const y = event.clientY - box.top;
  let hit = null;
  for (const b of bubbles) {
    if (b.r < 4) continue;
    // A small bubble is given a finger's width to be hit in.
    const reach = Math.max(b.r, 14);
    if (Math.hypot(b.x - x, b.y - y) <= reach && (!hit || b.r < hit.r)) hit = b;
  }
  return hit;
}

async function start() {
  pill(true);
  try {
    const res = await fetch("/api/replay");
    if (!res.ok) throw new Error(String(res.status));
    data = (await res.json()).replay;
  } catch {
    $("clock").textContent = "The hours could not be read.";
    $("sub").textContent = "Load the page again in a minute.";
    return;
  }
  if (!data) {
    $("clock").textContent = "Nothing has been collected yet.";
    return;
  }
  size();
  // Laid out on a spiral, biggest names nearest the middle, the same every visit.
  bubbles = replayBubbles = data.tickers.map((k, i) => {
    const turn = i * 2.39996;
    const far = Math.sqrt(i + 0.5) / Math.sqrt(data.tickers.length);
    let sum = 0;
    return { ...k, cum: k.series.map((v) => (sum += v)), swarms: new Set(k.swarms), x: W / 2 + Math.cos(turn) * far * W * 0.45, y: H / 2 + Math.sin(turn) * far * H * 0.45, vx: 0, vy: 0, r: 0, v: 0 };
  });
  size();
  strip();
  const scrub = $("scrub");
  scrub.max = String(data.hours.length - 1);
  // Opens on the busiest swarm hour when nothing is to move by itself; otherwise plays from the start.
  if (still) {
    let best = 0;
    let most = 0;
    for (const b of bubbles) for (const i of b.swarms) if (b.series[i] > most) [most, best] = [b.series[i], i];
    t = best;
  }
  scrub.addEventListener("input", () => {
    if (live) setMode("hour");
    pause();
    unpick();
    t = Number(scrub.value);
    $("hint").hidden = true;
  });
  $("play").addEventListener("click", () => (playing ? pause() : play()));
  $("speed").addEventListener("click", () => {
    speed = (speed + 1) % SPEEDS.length;
    $("speed").textContent = `${SPEEDS[speed]}x`;
    $("speed").setAttribute("aria-label", `Speed, ${SPEEDS[speed]} times`);
  });
  for (const m of ["live", "hour", "total"]) $(`by-${m}`).addEventListener("click", () => setMode(m));
  setInterval(() => {
    if (live && !document.hidden) loadLive();
  }, LIVE_MS);
  setInterval(() => {
    if (live) liveWords();
  }, 20_000);
  document.addEventListener("visibilitychange", () => {
    if (live && !document.hidden) loadLive();
  });
  canvas.addEventListener("click", (e) => {
    const b = at(e);
    if (b) pick(b);
    else unpick();
  });
  canvas.addEventListener("mousemove", (e) => {
    canvas.style.cursor = at(e) ? "pointer" : "default";
  });
  document.addEventListener("keydown", (e) => {
    // Only while the bubbles are on screen: further down, Space scrolls the page.
    if (e.code !== "Space" || window.scrollY > innerHeight / 2 || e.target instanceof HTMLButtonElement || e.target instanceof HTMLInputElement) return;
    e.preventDefault();
    if (playing) pause();
    else play();
  });
  new ResizeObserver(() => {
    size();
    pill(true);
  }).observe($("pool"));
  // The page opens on the last 60 minutes; /replay plays the hours from the start.
  if (location.pathname !== "/replay") setMode("live");
  else if (!still) play();
  else label();
  // Let the bubbles find their places before the first frame is seen.
  for (let i = 0; i < 90; i++) step(1 / 60);
  lastFrame = performance.now();
  requestAnimationFrame(frame);
}

start();
