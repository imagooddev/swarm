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
const COLOR = {
  ink: css.getPropertyValue("--ink").trim(),
  paper: css.getPropertyValue("--paper").trim(),
  soft: css.getPropertyValue("--soft").trim(),
  bar: css.getPropertyValue("--bar").trim(),
  accent: css.getPropertyValue("--accent").trim(),
  calm: "#e2dbca",
};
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

/** A bubble's launches at a moment between two hours. */
function valueAt(b, at) {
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
    const hot = b.surges.has(hour);
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
    ctx.fillStyle = hot ? COLOR.accent : b.r < 7 ? COLOR.bar : COLOR.calm;
    ctx.fill();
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

/** The page's words for one whole hour: the clock, the list, the strip. */
function describe(hour) {
  if (hour === shown) return;
  shown = hour;
  const at = data.hours[hour];
  $("clock").textContent = `${day(at)}, ${clock(at)} UTC`;
  const surging = bubbles.filter((b) => b.surges.has(hour)).length;
  $("sub").textContent = `${n(data.launches[hour])} launches this hour${surging ? `, ${surging} ${surging === 1 ? "name" : "names"} surging` : ""}`;
  $("scrub").value = String(hour);
  $("scrub").setAttribute("aria-valuetext", `${day(at)} ${clock(at)} UTC`);
  const rects = $("strip").querySelectorAll("rect");
  rects.forEach((r, i) => r.setAttribute("class", i === hour ? "here" : i < hour ? "played" : ""));
  const of = (b) => (total ? b.cum : b.series)[hour];
  const top = bubbles
    .filter((b) => of(b) > 0)
    .sort((a, b) => of(b) - of(a))
    .slice(0, 8);
  const list = $("top");
  if (!top.length) return list.replaceChildren(el("li", "quiet", "No name was launched more than a handful of times this hour."));
  list.replaceChildren(
    ...top.map((b, i) => {
      const li = document.createElement("li");
      const btn = el("button", b.surges.has(hour) ? "surging" : "");
      btn.type = "button";
      btn.append(el("span", "place", String(i + 1)), el("span", "who", b.label), el("span", "n", n(of(b))));
      btn.addEventListener("click", () => pick(b));
      li.appendChild(btn);
      return li;
    }),
  );
}

async function pick(b) {
  pause();
  picked = b;
  const hour = Math.round(t);
  t = hour;
  const at = data.hours[hour];
  const box = $("detail");
  box.hidden = false;
  const count = b.series[hour];
  const head = el("h3", "", b.label);
  const line = el("p", "", count ? `${n(count)} launched in the hour from ${clock(at)} UTC on ${day(at)}${b.surges.has(hour) ? ", a surge" : ""}.` : `None launched in the hour from ${clock(at)} UTC on ${day(at)}.`);
  box.replaceChildren(head, line);
  if (!count) return;
  const wait = el("p", "", "Reading the coins.");
  box.appendChild(wait);
  try {
    const res = await fetch(`/api/surge?ticker=${encodeURIComponent(b.ticker)}&hour=${at}`);
    if (!res.ok) throw new Error(String(res.status));
    const { launches } = await res.json();
    if (picked !== b || Math.round(t) !== hour) return;
    wait.remove();
    for (const c of launches) {
      const row = el("div", "coin");
      const copy = el("button", "copy", "Copy");
      copy.type = "button";
      copy.setAttribute("aria-label", `Copy the address of ${c.name ?? b.label}`);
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
      box.appendChild(row);
    }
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
  describe(Math.round(t));
  draw(step(dt));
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
  bubbles = data.tickers.map((k, i) => {
    const turn = i * 2.39996;
    const far = Math.sqrt(i + 0.5) / Math.sqrt(data.tickers.length);
    let sum = 0;
    return { ...k, cum: k.series.map((v) => (sum += v)), surges: new Set(k.surges), x: W / 2 + Math.cos(turn) * far * W * 0.45, y: H / 2 + Math.sin(turn) * far * H * 0.45, vx: 0, vy: 0, r: 0, v: 0 };
  });
  size();
  strip();
  const scrub = $("scrub");
  scrub.max = String(data.hours.length - 1);
  // Opens on the busiest surge hour when nothing is to move by itself; otherwise plays from the start.
  if (still) {
    let best = 0;
    let most = 0;
    for (const b of bubbles) for (const i of b.surges) if (b.series[i] > most) [most, best] = [b.series[i], i];
    t = best;
  }
  scrub.addEventListener("input", () => {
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
  for (const [id, on] of [["by-hour", false], ["by-total", true]]) {
    $(id).addEventListener("click", () => {
      total = on;
      $("by-hour").setAttribute("aria-pressed", String(!on));
      $("by-total").setAttribute("aria-pressed", String(on));
      $("top-h").textContent = on ? "Biggest so far" : "Biggest this hour";
      $("hint").textContent = on
        ? "Each bubble is one name. Its size is every coin launched under it so far. Orange is a surge this hour."
        : "Each bubble is one name. Its size is how many coins launched under it this hour. Orange is a surge.";
      shown = -1;
      size();
    });
  }
  canvas.addEventListener("click", (e) => {
    const b = at(e);
    if (b) pick(b);
    else unpick();
  });
  canvas.addEventListener("mousemove", (e) => {
    canvas.style.cursor = at(e) ? "pointer" : "default";
  });
  document.addEventListener("keydown", (e) => {
    if (e.code !== "Space" || e.target instanceof HTMLButtonElement || e.target instanceof HTMLInputElement) return;
    e.preventDefault();
    if (playing) pause();
    else play();
  });
  new ResizeObserver(size).observe($("pool"));
  if (!still) play();
  else label();
  // Let the bubbles find their places before the first frame is seen.
  for (let i = 0; i < 90; i++) step(1 / 60);
  lastFrame = performance.now();
  requestAnimationFrame(frame);
}

start();
