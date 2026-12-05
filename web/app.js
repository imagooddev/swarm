// The page. Everything shown is built with textContent: coin names and
// tickers are other people's words and are never treated as markup.

const $ = (id) => document.getElementById(id);
const SVG = "http://www.w3.org/2000/svg";
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const svg = (tag, attrs) => {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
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
const ago = (seconds) => {
  const m = Math.round(seconds / 60);
  if (m < 2) return "just now";
  if (m < 90) return `${m} minutes ago`;
  const h = Math.round(m / 60);
  return h < 36 ? `${h} hours ago` : `${Math.round(h / 24)} days ago`;
};

/** The ticker's launches in every hour counted, with the swarm hour picked out. */
function spark(row, hours) {
  const peak = hours.findIndex((h) => h.hour === row.hour);
  const top = Math.max(...row.series, 1);
  const s = svg("svg", { class: "spark", viewBox: `0 0 ${row.series.length} 20`, preserveAspectRatio: "none", role: "img" });
  s.appendChild(svg("title", {})).textContent = `${row.label}: launches in each hour counted, ${row.launches} at the peak`;
  row.series.forEach((v, i) => {
    if (!v) return;
    const h = Math.max(2, (v / top) * 20);
    s.appendChild(svg("rect", { x: i + 0.05, y: 20 - h, width: 0.9, height: h, class: i === peak ? "peak" : "" }));
  });
  return s;
}

function against(row) {
  const p = el("span", "against");
  if (row.second) {
    p.append(el("b", "", `${n(row.second)} graduated`), ". ");
  }
  // What it is measured against: the days before it, or the hours while less than two days are behind it.
  const span = row.baseHours >= 48 ? `${Math.round(row.baseHours / 24)} days` : `${Math.round(row.baseHours)} hours`;
  if (row.judged === false) p.append("Too little had been collected before this hour to say what was usual.");
  else if (row.times === null) p.append(`Not launched once in the ${span} before.`);
  else {
    const usual = row.restPerHour < 0.1 ? row.restPerHour.toFixed(2) : row.restPerHour.toFixed(1);
    // A rate that rounds to nothing is said as a count, so the sentence never reads "averaged 0.00".
    const was = Number(usual) > 0 ? `it averaged ${usual} an hour` : `it was launched ${n(row.rest)} ${row.rest === 1 ? "time" : "times"}`;
    p.append(`In the ${span} before ${was}, so this was ${n(Math.round(row.times))} times its usual.`);
  }
  const c = row.creators;
  if (c) {
    // One wallet behind a whole flood is the finding, so it gets its own words.
    if (c.wallets === 1 && c.none === 0 && c.coins > 1) p.append(" On pump.fun, ", el("b", "", `all ${n(c.coins)} name one creator wallet`), ".");
    else {
      const wallets = `${n(c.wallets)} creator ${c.wallets === 1 ? "wallet" : "wallets"}`;
      p.append(` On pump.fun, ${n(c.coins)} of them name ${wallets}${c.most.length ? `, one of them on ${n(c.most[0].coins)} coins` : ""}.`);
    }
  }
  return p;
}

function copyButton(text, what, label = "Copy") {
  const copy = el("button", "copy", label);
  copy.type = "button";
  copy.setAttribute("aria-label", `Copy ${what}`);
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(text);
      copy.textContent = "Copied";
    } catch {
      copy.textContent = "Select it";
    }
    setTimeout(() => (copy.textContent = label), 1600);
  });
  return copy;
}

async function openCoins(row, box) {
  box.replaceChildren(el("p", "", "Reading the coins."));
  try {
    const res = await fetch(`/api/swarm?ticker=${encodeURIComponent(row.ticker)}&hour=${row.hour}`);
    if (!res.ok) throw new Error(String(res.status));
    const { launches, creators } = await res.json();
    box.replaceChildren(el("p", "", `${n(launches.length)} coins launched as ${row.label} between ${clock(row.hour)} and ${clock(row.hour + 3600)} UTC on ${day(row.hour)}, oldest first.`));
    // A link that opens the board on this one swarm, for as long as its launches are stored.
    const share = el("p", "share");
    const to = `${location.origin}/swarm?t=${encodeURIComponent(row.ticker)}&h=${row.hour}`;
    const link = el("a", "", "Link to this swarm");
    link.href = to;
    share.append(link, copyButton(to, "a link to this swarm", "Copy link"));
    box.appendChild(share);
    if (creators?.most.length) {
      box.appendChild(el("p", "", "Named as creator on more than one of these, read from each coin's launch account on Solana:"));
      for (const m of creators.most) {
        const line = el("div", "coin");
        line.append(el("span", "time", `${n(m.coins)} coins`), el("span", "address", m.wallet), copyButton(m.wallet, "this creator wallet"));
        box.appendChild(line);
      }
      box.appendChild(el("p", "", "The coins:"));
    }
    for (const c of launches) {
      const line = el("div", "coin");
      const copy = copyButton(c.token, `the address of ${c.name ?? row.label}`);
      const meta = el("span", "meta");
      const pool = el("a", "", "pool on GeckoTerminal");
      pool.href = `https://www.geckoterminal.com/solana/pools/${encodeURIComponent(c.pool)}`;
      pool.rel = "noopener noreferrer";
      pool.target = "_blank";
      const second = c.secondPoolAfterS === null ? "not graduated" : `graduated after ${n(c.secondPoolAfterS)} s`;
      meta.append(`${c.name ?? "no name"}, ${c.launchpad}, ${second}, `, pool);
      if (c.creator) meta.append(document.createElement("br"), "names creator ", el("span", "address", c.creator));
      line.append(el("span", "time", `${clock(c.launchedAt)}:${two(c.launchedAt % 60)}`), el("span", "address", c.token), copy, meta);
      box.appendChild(line);
    }
  } catch {
    box.replaceChildren(el("p", "failed", "The coins could not be read. Close this row and open it again."));
  }
}

function swarmRow(row, hours, id) {
  const wrap = el("div", "swarm");
  const b = el("button");
  b.type = "button";
  b.setAttribute("aria-expanded", "false");
  b.setAttribute("aria-controls", id);
  const when = el("span", "when");
  when.append(day(row.hour), document.createElement("br"), `${clock(row.hour)} UTC`);
  const count = el("span", "count", n(row.launches));
  count.appendChild(el("small", "", "launches"));
  b.append(when, el("span", "name", row.label), spark(row, hours), count, against(row));
  const box = el("div", "coins");
  box.id = id;
  box.hidden = true;
  // The coins sit in a fold that opens by height; closed, they are hidden outright once it has shut.
  const fold = el("div", "fold");
  fold.appendChild(document.createElement("div")).appendChild(box);
  b.addEventListener("click", () => {
    const open = b.getAttribute("aria-expanded") !== "true";
    b.setAttribute("aria-expanded", String(open));
    if (open) {
      box.hidden = false;
      // Read once so the closed height is the one the opening starts from.
      void fold.offsetHeight;
      fold.classList.add("is-open");
      if (!box.dataset.read) {
        box.dataset.read = "1";
        openCoins(row, box);
      }
    } else {
      fold.classList.remove("is-open");
      setTimeout(() => {
        if (b.getAttribute("aria-expanded") !== "true") box.hidden = true;
      }, 260);
    }
  });
  wrap.append(b, fold);
  return wrap;
}

const SHOWN = 5;

/** Keeps open rows open across a refresh by leaving the list alone when nothing in it changed. */
function fill(target, rows, hours, empty) {
  const key = rows.map((r) => `${r.ticker}:${r.hour}:${r.launches}`).join("|");
  if (target.dataset.key === key) return;
  target.dataset.key = key;
  if (!rows.length) return target.replaceChildren(el("p", "empty", empty));
  const els = rows.map((r, i) => swarmRow(r, hours, `${target.id}-${i}`));
  target.replaceChildren(...els);
  if (rows.length <= SHOWN) return;
  // The first few, and a button for the rest. Whether it is open outlives a refresh.
  const more = el("button", "more");
  more.type = "button";
  const set = (open) => {
    target.dataset.open = open ? "1" : "";
    els.forEach((e, i) => (e.hidden = !open && i >= SHOWN));
    more.textContent = open ? "See less" : `See ${n(rows.length - SHOWN)} more`;
    more.setAttribute("aria-expanded", String(open));
  };
  more.addEventListener("click", () => {
    const open = !target.dataset.open;
    set(open);
    // Closing a long list from its foot would leave the reader far below it.
    const section = target.closest("section");
    if (!open && section.getBoundingClientRect().top < 0) section.scrollIntoView({ block: "start" });
  });
  set(Boolean(target.dataset.open));
  target.appendChild(more);
}

function hoursChart(hours) {
  const top = Math.max(...hours.map((h) => h.launches), 1);
  const s = svg("svg", { viewBox: `0 0 ${hours.length} 100`, preserveAspectRatio: "none", role: "img" });
  s.appendChild(svg("title", {})).textContent = "Launches in each hour counted";
  hours.forEach((h, i) => {
    const height = (h.launches / top) * 100;
    const r = svg("rect", { x: i + 0.12, y: 100 - height, width: 0.76, height });
    r.appendChild(svg("title", {})).textContent = `${day(h.hour)} ${clock(h.hour)} UTC: ${n(h.launches)} launches`;
    s.appendChild(r);
  });
  // One label per UTC day, as wide as the hours of that day that were counted.
  const days = el("div", "days");
  let run = 0;
  hours.forEach((h, i) => {
    run++;
    const last = i === hours.length - 1;
    if (last || day(hours[i + 1].hour) !== day(h.hour)) {
      // A day with only a few hours counted is too narrow to carry its name.
      const label = el("span", "", run >= 6 ? day(h.hour) : "");
      label.style.flex = `${run} 0 0`;
      days.appendChild(label);
      run = 0;
    }
  });
  $("hours").replaceChildren(s, days);
  const busiest = hours.reduce((a, b) => (b.launches > a.launches ? b : a));
  $("hours-note").textContent = `Busiest: ${n(busiest.launches)} in the hour from ${clock(busiest.hour)} UTC on ${day(busiest.hour)}.`;
}

/**
 * One row a launchpad: a bar as wide as its launches, filled as far as the
 * share that graduated, the part that did so inside a minute picked out.
 * Launch counts stay numbers: they run from tens to over a hundred thousand.
 */
function pads(list) {
  const pct = (v, of) => `${((v / of) * 100).toFixed(1)}%`;
  $("pads").replaceChildren(
    ...list.map((p) => {
      const row = el("div", "pad");
      row.setAttribute("role", "listitem");
      const count = el("span", "pad-n", n(p.launches));
      count.appendChild(el("small", "", p.launches === 1 ? "launch" : "launches"));
      const track = el("span", "pad-bar");
      track.setAttribute("aria-hidden", "true");
      for (const [cls, v] of [["grad", p.second], ["fast", p.within60s]]) {
        if (!v) continue;
        const part = el("span", cls);
        part.style.width = `max(2px, ${(v / p.launches) * 100}%)`;
        track.appendChild(part);
      }
      const say = el("span", "pad-say");
      if (!p.second) say.textContent = "None graduated";
      else {
        say.append(el("b", "", pct(p.second, p.launches)), ` graduated (${n(p.second)})`);
        if (p.within60s) say.append(document.createElement("br"), el("b", "fast", pct(p.within60s, p.launches)), ` within 60 seconds (${n(p.within60s)})`);
      }
      row.append(el("span", "pad-name", p.launchpad), count, track, say);
      return row;
    }),
  );
}

async function load() {
  try {
    const res = await fetch("/api/board");
    if (!res.ok) throw new Error(String(res.status));
    const { board } = await res.json();
    if (!board) {
      $("facts").textContent = "Nothing has been collected yet.";
      $("latest").replaceChildren(el("p", "empty", "No launches have been counted yet."));
      return;
    }
    const age = Date.now() / 1000 - board.to;
    $("facts").textContent = `${n(board.launches)} launches counted from ${day(board.from)} ${clock(board.from)} to ${day(board.to)} ${clock(board.to)} UTC. Newest launch counted: ${ago(age)}.`;
    $("min").textContent = board.min;
    $("times").textContent = board.minTimes;
    const days = `${Math.round(board.windowHours / 24)} days`;
    $("days").textContent = days;
    $("biggest-note").textContent = `Of the last ${days}. Each name once, at its busiest hour.`;
    const since = board.hours[Math.max(0, board.hours.length - 12)].hour;
    $("latest-note").textContent = `Since ${clock(since)} UTC on ${day(since)}. Open a row for the coins behind it.`;
    fill($("latest"), board.latest, board.hours, `No ticker was launched ${board.min} times in one hour since ${clock(since)} UTC on ${day(since)}.`);
    fill($("biggest"), board.biggest, board.hours, "No swarm has been counted yet.");
    hoursChart(board.hours);
    pads(board.launchpads);
  } catch {
    $("facts").textContent = "The count could not be read. This page tries again every minute.";
    if ($("latest").querySelector(".skeleton")) $("latest").replaceChildren(el("p", "failed", "The swarms could not be read."));
  }
}

// The drawings under "How it is counted" move once, when each is first on screen.
const how = document.querySelector(".how");
if (how && "IntersectionObserver" in window && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
  // Each part's place in its sequence, set here because the page allows no inline styles.
  for (const part of how.querySelectorAll("[data-i]")) part.style.setProperty("--i", part.dataset.i);
  how.classList.add("armed");
  const seen = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add("is-in");
        seen.unobserve(e.target);
      }
    },
    { threshold: 0.5 },
  );
  for (const s of how.querySelectorAll(".step")) seen.observe(s);
}

/**
 * A link to one swarm opens here: that hour's count above the live view,
 * read from the stored launches, so it shows for a swarm the board itself
 * no longer lists.
 */
async function shared() {
  if (location.pathname !== "/swarm") return;
  const q = new URLSearchParams(location.search);
  const box = $("shared");
  box.hidden = false;
  const now = el("a", "", "See what is swarming now");
  now.href = "/";
  const fail = (text) => box.replaceChildren(el("h2", "", "A shared swarm"), el("p", "", text), el("p", "", now));
  box.replaceChildren(el("p", "", "Reading the swarm."));
  try {
    const res = await fetch(`/api/swarm?ticker=${encodeURIComponent(q.get("t") ?? "")}&hour=${encodeURIComponent(q.get("h") ?? "")}`);
    if (!res.ok) return fail("This link does not name a ticker and an hour.");
    const { stats } = await res.json();
    if (!stats || !stats.launches) return fail("No coin was launched under that name in that hour, or its launches are no longer stored.");
    const end = stats.hour + 3600;
    const open = Date.now() / 1000 < end;
    const say = el("p", "lede");
    say.textContent = `${n(stats.launches)} ${stats.launches === 1 ? "launch" : "launches"} on Solana's launchpads between ${clock(stats.hour)} and ${clock(end)} UTC on ${day(stats.hour)}${open ? ", so far. The hour is still being counted." : `, ${ago(Date.now() / 1000 - end)}.`}`;
    const hours = stats.series.map((_, i) => ({ hour: stats.hour - (stats.series.length - 1 - i) * 3600 }));
    const row = swarmRow(stats, hours, "shared-coins");
    const kids = [el("h2", "", stats.label), say];
    if (stats.judged && !stats.swarm) kids.push(el("p", "", "By the board's rule this hour was not a swarm: it was too few launches, or too close to the name's usual."));
    kids.push(el("p", "", now), row);
    box.replaceChildren(...kids);
    row.querySelector("button").click();
  } catch {
    fail("The swarm could not be read. Load the page again in a minute.");
  }
}

shared();
load();
setInterval(load, 60_000);

// The mode switch: the visitor's own setting until they choose, then their choice, kept.
{
  const button = $("theme");
  const dark = matchMedia("(prefers-color-scheme: dark)");
  const now = () => document.documentElement.dataset.theme || (dark.matches ? "dark" : "light");
  const label = () => (button.textContent = now() === "dark" ? "Light mode" : "Dark mode");
  button.hidden = false;
  label();
  dark.addEventListener("change", label);
  button.addEventListener("click", () => {
    const next = now() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("theme", next);
    } catch {}
    label();
    dispatchEvent(new Event("themechange"));
  });
}
