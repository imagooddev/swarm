// Serves the board: the page, and the two reads behind it. The board is
// rebuilt from the collector's files every ten minutes and held in memory,
// so a request never waits on the database.
// Run: node src/server.ts   (PORT sets the port, 8787 by default)
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { type Board, build, launchesOf, replay } from "./board.ts";
import { deriveLaunches, loadPools, open } from "./db.ts";
import { ticker } from "./surge.ts";

const PORT = Number(process.env.PORT) || 8787;
const REBUILD_MS = 10 * 60_000;
const WEB = join(import.meta.dirname, "..", "web");
const FILES: Record<string, [string, string]> = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.css": ["app.css", "text/css; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/replay": ["replay.html", "text/html; charset=utf-8"],
  "/replay.css": ["replay.css", "text/css; charset=utf-8"],
  "/replay.js": ["replay.js", "text/javascript; charset=utf-8"],
};
const HEADERS = {
  "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

const db = open();
let board: Board | null = null;
let boardJson = "null";
let replayJson = "null";
let builtAt = 0;

function rebuild() {
  const started = Date.now();
  try {
    loadPools(db);
    deriveLaunches(db);
    board = build(db);
    replayJson = JSON.stringify({ replay: replay(db) });
    builtAt = Date.now();
    boardJson = JSON.stringify({ builtAt: Math.floor(builtAt / 1000), board });
    console.log(`board rebuilt in ${Date.now() - started} ms: ${board?.launches ?? 0} launches, ${board?.latest.length ?? 0} recent surges`);
  } catch (e) {
    // The last good board stays up; the page shows how old it is.
    console.error("rebuild failed:", e instanceof Error ? e.message : e);
  }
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
  if (url.pathname === "/api/surge") {
    const tick = ticker(url.searchParams.get("ticker"));
    const hour = Number(url.searchParams.get("hour"));
    if (!tick || !Number.isInteger(hour) || hour % 3600 !== 0) return send(400, "application/json", JSON.stringify({ error: "ticker and hour are needed" }));
    return send(200, "application/json", JSON.stringify({ ticker: tick, hour, launches: launchesOf(db, tick, hour) }));
  }
  if (url.pathname === "/healthz") return send(board ? 200 : 503, "text/plain", board ? `ok, built ${Math.round((Date.now() - builtAt) / 1000)} s ago` : "no board yet");

  const file = FILES[url.pathname];
  if (!file) return send(404, "text/plain", "Not found");
  // Read on each request: a few small files, and an edit shows without a restart.
  send(200, file[1], readFileSync(join(WEB, file[0])), "no-cache");
});

server.listen(PORT, () => console.log(`board on http://localhost:${PORT}`));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => server.close(() => process.exit(0)));
