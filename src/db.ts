// The board's store: every pool the collector saw and the launches derived
// from them. Nothing here says what a launch went on to reach: a price on a
// bonding curve is one buy's print, so the board counts launches and second
// pools, which are events, and leaves prices out.

import { DatabaseSync } from "node:sqlite";
import { closeSync, mkdirSync, openSync, readSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The collector's folder, or the one DATA_DIR names (to run the board on a copy). */
export const DATA_DIR = process.env.DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), "..", "data");

// A pool on one of these is the bonding curve a coin is born on, so its
// creation time is the coin's launch. A pool anywhere else is either where a
// curve coin moved to, or a new pool for a token that already existed, which
// is not a launch.
export const LAUNCHPADS = new Set([
  "pump-fun",
  "meteora-dbc",
  "stonkfun",
  "raydium-launchlab",
  "letsbonk-fun",
  "bags-fm",
  "moonshot",
  "moonit",
]);

export function open(path = join(DATA_DIR, "board.db")): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS pools (
      pool TEXT PRIMARY KEY,
      token TEXT NOT NULL,
      dex TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      seen_at INTEGER NOT NULL,
      name TEXT, symbol TEXT, pair TEXT,
      price_usd REAL, fdv_usd REAL, reserve_usd REAL,
      volume_h24_usd REAL, buys_h24 INTEGER, sells_h24 INTEGER, buyers_h24 INTEGER
    );
    CREATE INDEX IF NOT EXISTS pools_token ON pools (token, created_at);
    CREATE TABLE IF NOT EXISTS launches (
      token TEXT PRIMARY KEY,
      name TEXT, symbol TEXT,
      launchpad TEXT NOT NULL,
      launched_at INTEGER NOT NULL,
      curve_pool TEXT NOT NULL,
      grad_pool TEXT, grad_dex TEXT, grad_at INTEGER,
      supply REAL
    );
    -- How far into each of the collector's files the pools table has been filled.
    CREATE TABLE IF NOT EXISTS loaded (file TEXT PRIMARY KEY, bytes INTEGER NOT NULL);
    -- Tokens with a pool loaded since launches was last derived.
    CREATE TABLE IF NOT EXISTS fresh_tokens (token TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS creators (
      token TEXT PRIMARY KEY,
      creator TEXT,
      read_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS launches_at ON launches (launched_at);
    CREATE INDEX IF NOT EXISTS launches_symbol ON launches (symbol);
  `);
  return db;
}

const unix = (iso: string) => Math.floor(Date.parse(iso) / 1000);

/**
 * Copies what the collector has written since the last call into the pools
 * table: each file is read from where the last read ended, whole lines
 * only, so a line still being written waits for the next call. Tokens that
 * gained a pool are noted for `deriveFresh`. Returns how many pools were new.
 */
export function loadPools(db: DatabaseSync, dir = DATA_DIR): number {
  const ins = db.prepare(
    `INSERT OR IGNORE INTO pools (pool, token, dex, created_at, seen_at, name, symbol, pair,
       price_usd, fdv_usd, reserve_usd, volume_h24_usd, buys_h24, sells_h24, buyers_h24)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  );
  const note = db.prepare("INSERT OR IGNORE INTO fresh_tokens (token) VALUES (?)");
  const at = db.prepare("SELECT bytes FROM loaded WHERE file = ?");
  const mark = db.prepare("INSERT OR REPLACE INTO loaded (file, bytes) VALUES (?,?)");
  let added = 0;
  for (const f of readdirSync(dir).filter((n) => /^pools-.*\.jsonl$/.test(n)).sort()) {
    const path = join(dir, f);
    const from = Number((at.get(f) as { bytes: number } | undefined)?.bytes ?? 0);
    const size = statSync(path).size;
    if (size <= from) continue;
    const buf = Buffer.alloc(size - from);
    const fd = openSync(path, "r");
    try {
      readSync(fd, buf, 0, buf.length, from);
    } finally {
      closeSync(fd);
    }
    const end = buf.lastIndexOf(10);
    if (end < 0) continue;
    db.exec("BEGIN");
    for (const line of buf.subarray(0, end).toString("utf8").split("\n")) {
      if (!line) continue;
      const p = JSON.parse(line);
      const r = ins.run(
        p.pool, p.token, p.dex, unix(p.created_at), unix(p.seen_at), p.name, p.symbol, p.pair,
        p.price_usd == null ? null : Number(p.price_usd), p.fdv_usd, p.reserve_usd,
        p.volume_h24_usd, p.buys_h24, p.sells_h24, p.buyers_h24,
      );
      if (Number(r.changes)) {
        added++;
        note.run(p.token);
      }
    }
    mark.run(f, from + end + 1);
    db.exec("COMMIT");
  }
  return added;
}

/**
 * Rebuilds launches from pools. A launch is a token's earliest launchpad
 * pool; its graduation pool is the earliest pool it has anywhere else,
 * created after the launch. Supply is the snapshot's FDV over its price.
 */
export function deriveLaunches(db: DatabaseSync): number {
  const pads = [...LAUNCHPADS].map((d) => `'${d}'`).join(",");
  db.exec(`
    DELETE FROM launches;
    INSERT INTO launches (token, name, symbol, launchpad, launched_at, curve_pool, supply)
    SELECT token, name, symbol, dex, created_at, pool,
           CASE WHEN price_usd > 0 AND fdv_usd > 0 THEN fdv_usd / price_usd END
    FROM pools p
    WHERE dex IN (${pads})
      AND created_at = (SELECT MIN(created_at) FROM pools q WHERE q.token = p.token AND q.dex IN (${pads}))
    GROUP BY token;
    UPDATE launches SET (grad_pool, grad_dex, grad_at) = (
      SELECT pool, dex, created_at FROM pools g
      WHERE g.token = launches.token AND g.dex NOT IN (${pads}) AND g.created_at >= launches.launched_at
      ORDER BY g.created_at LIMIT 1
    );
  `);
  return Number((db.prepare("SELECT COUNT(*) n FROM launches").get() as { n: number }).n);
}

/**
 * The same, for the tokens that gained a pool since the last derive only:
 * a new pool is either a new launch or where an old one graduated to, and
 * no other token's row can change. Falls back to the whole rebuild when
 * launches is empty. Returns how many tokens were redone.
 */
export function deriveFresh(db: DatabaseSync): number {
  const fresh = Number((db.prepare("SELECT COUNT(*) n FROM fresh_tokens").get() as { n: number }).n);
  const have = Number((db.prepare("SELECT COUNT(*) n FROM launches").get() as { n: number }).n);
  if (!have) {
    deriveLaunches(db);
    db.exec("DELETE FROM fresh_tokens");
    return fresh;
  }
  if (!fresh) return 0;
  const pads = [...LAUNCHPADS].map((d) => `'${d}'`).join(",");
  db.exec(`
    DELETE FROM launches WHERE token IN (SELECT token FROM fresh_tokens);
    INSERT INTO launches (token, name, symbol, launchpad, launched_at, curve_pool, supply)
    SELECT token, name, symbol, dex, created_at, pool,
           CASE WHEN price_usd > 0 AND fdv_usd > 0 THEN fdv_usd / price_usd END
    FROM pools p
    WHERE token IN (SELECT token FROM fresh_tokens) AND dex IN (${pads})
      AND created_at = (SELECT MIN(created_at) FROM pools q WHERE q.token = p.token AND q.dex IN (${pads}))
    GROUP BY token;
    UPDATE launches SET (grad_pool, grad_dex, grad_at) = (
      SELECT pool, dex, created_at FROM pools g
      WHERE g.token = launches.token AND g.dex NOT IN (${pads}) AND g.created_at >= launches.launched_at
      ORDER BY g.created_at LIMIT 1
    ) WHERE token IN (SELECT token FROM fresh_tokens);
    DELETE FROM fresh_tokens;
  `);
  return fresh;
}
