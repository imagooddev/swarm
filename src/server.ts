// Serves the board: the page, and the two reads behind it. The board is
// rebuilt from the collector's files every two minutes on a worker thread and
// held in memory, so a request never waits on it.
// Run: node src/server.ts   (PORT sets the port, 8787 by default)
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { launchesOf } from "./board.ts";
import { named } from "./creators.ts";
import { say } from "../collector/usage.mjs";
import { DATA_DIR, open } from "./db.ts";
import { ticker } from "./surge.ts";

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
  "/replay.css": ["replay.css", "text/css; charset=utf-8"],
  "/replay.js": ["replay.js", "text/javascript; charset=utf-8"],
};
const HEADERS = {
  "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

// This connection only reads: the coins behind one surge. The rebuild has its own.
const db = open();
let ready = false;
let boardJson = "null";
let replayJson = "null";
let liveJson = "null";
let builtAt = 0;
let building = false;

type Built = { ready: boolean; boardJson: string; replayJson: string; liveJson: string; launches: number; surges: number; creatorsRead: number };

function surgeOf(tick: string, hour: number) {
  const launches = launchesOf(db, tick, hour);
  // Read from the same rows the list shows, so the sum and the list cannot disagree.
  const read = launches.filter((l) => l.launchpad === "pump-fun" && l.creator !== null).map((l) => l.creator);
  return { ticker: tick, hour, launches, creators: named(read) };
}

function rebuild() {
  if (building) return;
  building = true;
  const started = Date.now();
  const worker = new Worker(new URL("./rebuild.ts", import.meta.url));
  worker.once("message", (m: Built) => {
    ({ ready, boardJson, replayJson, liveJson } = m);
    builtAt = Date.now();
    console.log(`board rebuilt in ${Date.now() - started} ms: ${m.launches} launches, ${m.surges} recent surges, ${m.creatorsRead} creators read`);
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
  if (url.pathname === "/api/surge") {
    const tick = ticker(url.searchParams.get("ticker"));
    const hour = Number(url.searchParams.get("hour"));
    // The start of any 60 minutes: a surge's hour, or the live window's first second.
    if (!tick || !Number.isInteger(hour) || hour <= 0) return send(400, "application/json", JSON.stringify({ error: "ticker and hour are needed" }));
    return send(200, "application/json", JSON.stringify(surgeOf(tick, hour)));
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
  send(200, file[1], readFileSync(join(WEB, file[0])), "no-cache");
});

server.listen(PORT, () => console.log(`board on http://localhost:${PORT}`));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => server.close(() => process.exit(0)));
