// The board's store: every pool the collector saw and the launches derived
// from them. Nothing here says what a launch went on to reach: a price on a
// bonding curve is one buy's print, so the board counts launches and second
// pools, which are events, and leaves prices out.

import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "data");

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

/** Copies the collector's files into the pools table. Safe to run again. */
export function loadPools(db: DatabaseSync, dir = DATA_DIR): number {
  const ins = db.prepare(
    `INSERT OR IGNORE INTO pools (pool, token, dex, created_at, seen_at, name, symbol, pair,
       price_usd, fdv_usd, reserve_usd, volume_h24_usd, buys_h24, sells_h24, buyers_h24)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  );
  let added = 0;
  for (const f of readdirSync(dir).filter((n) => /^pools-.*\.jsonl$/.test(n)).sort()) {
    db.exec("BEGIN");
    for (const line of readFileSync(join(dir, f), "utf8").split("\n")) {
      if (!line) continue;
      const p = JSON.parse(line);
      const r = ins.run(
        p.pool, p.token, p.dex, unix(p.created_at), unix(p.seen_at), p.name, p.symbol, p.pair,
        p.price_usd == null ? null : Number(p.price_usd), p.fdv_usd, p.reserve_usd,
        p.volume_h24_usd, p.buys_h24, p.sells_h24, p.buyers_h24,
      );
      added += Number(r.changes);
    }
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
