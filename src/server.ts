// Serves the board: the page, and the two reads behind it. The board is
// rebuilt from the collector's files every two minutes on a worker thread and
// held in memory, so a request never waits on it.
// Run: node src/server.ts   (PORT sets the port, 8787 by default)
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { type SwarmAt, launchesOf, swarmAt } from "./board.ts";
import { named } from "./creators.ts";
import { say } from "../collector/usage.mjs";
import { DATA_DIR, open } from "./db.ts";
import { bars, drawable } from "./png.ts";
import { HOME, head, swarmWords } from "./share.ts";
import { ticker } from "./swarm.ts";

const PORT = Number(process.env.PORT) || 8787;
// The collector reads the newest launches every five minutes; this keeps the board within two of that.
const REBUILD_MS = 2 * 60_000;
const WEB = join(import.meta.dirname, "..", "web");
const FILES: Record<string, [string, string]> = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.css": ["app.css", "text/css; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  // One page: these two are its older addresses, and /replay opens it playing the hours.
  "/replay": ["index.html", "text/html; charset=utf-8"],
  "/live": ["index.html", "text/html; charset=utf-8"],
  // A link to one swarm: the same page, opened on that swarm, with its own words in the head.
  "/swarm": ["index.html", "text/html; charset=utf-8"],
  "/replay.css": ["replay.css", "text/css; charset=utf-8"],
  "/replay.js": ["replay.js", "text/javascript; charset=utf-8"],
  "/letters.js": ["letters.js", "text/javascript; charset=utf-8"],
  "/icon.svg": ["icon.svg", "image/svg+xml"],
};
const HEADERS = {
  "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

// This connection only reads: the coins behind one swarm. The rebuild has its own.
const db = open();
let ready = false;
let boardJson = "null";
let replayJson = "null";
let liveJson = "null";
let builtAt = 0;
let building = false;

type Built = { ready: boolean; boardJson: string; replayJson: string; liveJson: string; launches: number; swarms: number; creatorsRead: number };

// One swarm read on its own is a pass over a week of launches, and a link that is posted is fetched in a burst.
const KEEP_MS = 5 * 60_000;
const kept = new Map<string, { at: number; stats: SwarmAt | null }>();
function statsOf(tick: string, hour: number): SwarmAt | null {
  const key = `${tick}\n${hour}`;
  const held = kept.get(key);
  if (held && Date.now() - held.at < KEEP_MS) return held.stats;
  if (kept.size > 400) kept.clear();
  const stats = swarmAt(db, tick, hour);
  kept.set(key, { at: Date.now(), stats });
  return stats;
}
/** The ticker and the hour a link names, when they are a ticker and the start of a UTC hour. */
function linked(url: URL): { tick: string; hour: number } | null {
  const tick = ticker(url.searchParams.get("t"));
  const hour = Number(url.searchParams.get("h"));
  return tick && Number.isInteger(hour) && hour > 0 && hour % 3600 === 0 ? { tick, hour } : null;
}

function swarmOf(tick: string, hour: number) {
  const launches = launchesOf(db, tick, hour);
  // Read from the same rows the list shows, so the sum and the list cannot disagree.
  const read = launches.filter((l) => l.launchpad === "pump-fun" && l.creator !== null).map((l) => l.creator);
  // On the hour, the count set against the days before it: what a link to the swarm shows.
  return { ticker: tick, hour, launches, creators: named(read), stats: hour % 3600 === 0 ? statsOf(tick, hour) : null };
}

function rebuild() {
  if (building) return;
  building = true;
  const started = Date.now();
  const worker = new Worker(new URL("./rebuild.ts", import.meta.url));
  worker.once("message", (m: Built) => {
    ({ ready, boardJson, replayJson, liveJson } = m);
    builtAt = Date.now();
    console.log(`board rebuilt in ${Date.now() - started} ms: ${m.launches} launches, ${m.swarms} recent swarms, ${m.creatorsRead} creators read`);
  });
  // The last good board stays up; the page shows how old it is.
  worker.once("error", (e) => console.error("rebuild failed:", e.message));
  worker.once("exit", () => {
    building = false;
  });
}

rebuild();
setInterval(rebuild, REBUILD_MS).unref();

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://board");
  const send = (status: number, type: string, body: string | Buffer, cache = "no-store") => {
    res.writeHead(status, { ...HEADERS, "content-type": type, "cache-control": cache });
    res.end(body);
  };
  if (req.method !== "GET" && req.method !== "HEAD") return send(405, "text/plain", "GET only");

  if (url.pathname === "/api/board") return send(200, "application/json", boardJson);
  if (url.pathname === "/api/replay") return send(200, "application/json", replayJson);
  if (url.pathname === "/api/live") return send(200, "application/json", liveJson);
  if (url.pathname === "/api/swarm") {
    const tick = ticker(url.searchParams.get("ticker"));
    const hour = Number(url.searchParams.get("hour"));
    // The start of any 60 minutes: a swarm's hour, or the live window's first second.
    if (!tick || !Number.isInteger(hour) || hour <= 0) return send(400, "application/json", JSON.stringify({ error: "ticker and hour are needed" }));
    return send(200, "application/json", JSON.stringify(swarmOf(tick, hour)));
  }
  if (url.pathname === "/og.png") {
    // The picture for a link: one swarm minute by minute, in the board's orange, or every hour the board shows.
    const at = linked(url);
    const stats = at ? statsOf(at.tick, at.hour) : null;
    if (at && !stats?.launches) return send(404, "text/plain", "Not found");
    const hours = stats ? stats.minutes : ((JSON.parse(boardJson) as { board: { hours: Array<{ launches: number }> } | null } | null)?.board?.hours ?? []).map((h) => h.launches);
    // A ticker the block letters cannot spell, or one too long to read at that size, leaves the board's name as the title.
    const named = stats && stats.label.length <= 16 && drawable(stats.label);
    const count = stats ? `${stats.launches.toLocaleString("en-US")} ${stats.launches === 1 ? "LAUNCH" : "LAUNCHES"} IN ONE HOUR${Date.now() / 1000 < at!.hour + 3600 ? ", SO FAR" : ""}` : "";
    const words = stats ? { title: named ? stats.label : "SWARM", sub: count, brand: named ? "SWARM" : "", accent: !!named } : { title: "SWARM", sub: "NARRATIVES FLOODING SOLANA LAUNCHPADS" };
    return send(200, "image/png", bars(hours, stats ? "all" : null, words), "public, max-age=300");
  }
  if (url.pathname === "/healthz") {
    if (!ready) return send(503, "text/plain", "no board yet");
    // The collector's last reading of the CoinGecko allowance, when it has one.
    let usage = "";
    try {
      usage = `\n${say(JSON.parse(readFileSync(join(DATA_DIR, "usage.json"), "utf8")))}`;
    } catch {}
    return send(200, "text/plain", `ok, built ${Math.round((Date.now() - builtAt) / 1000)} s ago${usage}`);
  }

  const file = FILES[url.pathname];
  if (!file) return send(404, "text/plain", "Not found");
  // Read on each request: a few small files, and an edit shows without a restart.
  const body = readFileSync(join(WEB, file[0]));
  if (file[0] !== "index.html") return send(200, file[1], body, "no-cache");
  // The page's head is written here, so a link posted somewhere shows what it leads to.
  const origin = `${req.headers["x-forwarded-proto"] === "https" ? "https" : "http"}://${(req.headers.host ?? "localhost").replace(/[^A-Za-z0-9.:-]/g, "")}`;
  const at = url.pathname === "/swarm" ? linked(url) : null;
  const stats = at ? statsOf(at.tick, at.hour) : null;
  const query = at && stats?.launches ? `?t=${encodeURIComponent(at.tick)}&h=${at.hour}` : "";
  const words = query && stats ? swarmWords(stats, Date.now() / 1000) : HOME;
  const meta = head({ ...words, url: `${origin}${query ? "/swarm" : "/"}${query}`, image: `${origin}/og.png${query}` });
  send(url.pathname === "/swarm" && !query ? 404 : 200, file[1], body.toString("utf8").replace("<!--head-->", meta), "no-cache");
});

server.listen(PORT, () => console.log(`board on http://localhost:${PORT}`));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => server.close(() => process.exit(0)));
