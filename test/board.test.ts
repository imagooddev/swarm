import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, launchesOf, live, replay } from "../src/board.ts";
import { deriveFresh, deriveLaunches, loadPools, open } from "../src/db.ts";
import { mask } from "../src/mask.ts";

const HOUR = 3600;
const T0 = 500_000 * HOUR;

function seeded() {
  const db = open(":memory:");
  const ins = db.prepare("INSERT INTO launches (token, name, symbol, launchpad, launched_at, curve_pool, grad_pool, grad_at) VALUES (?,?,?,?,?,?,?,?)");
  let n = 0;
  const add = (symbol: string, hour: number, count: number, second = 0, launchpad = "pump-fun") => {
    for (let i = 0; i < count; i++) {
      const at = T0 + hour * HOUR + i;
      n++;
      ins.run(`token${n}`, `${symbol} coin`, symbol, launchpad, at, `pool${n}`, i < second ? `grad${n}` : null, i < second ? at + 30 : null);
    }
  };
  // 20 hours. OLD spikes early, NEW spikes in the newest hour, DRIP never surges.
  add("OLD", 2, 40, 5);
  add("old", 3, 16);
  add("$NEW", 19, 22, 2, "meteora-dbc");
  for (let h = 0; h < 20; h++) add("DRIP", h, 1);
  // FLOOD is launched 20 times every hour: over the count, never above its own rate.
  for (let h = 0; h < 20; h++) add("FLOOD", h, 20);
  return db;
}

test("an empty store builds no board", () => {
  assert.equal(build(open(":memory:")), null);
});

test("the board counts every launch, hour by hour and by launchpad", () => {
  const b = build(seeded());
  assert.ok(b);
  assert.equal(b.launches, 498);
  assert.equal(b.hours.length, 20);
  assert.equal(b.hours.reduce((s, h) => s + h.launches, 0), 498);
  assert.deepEqual(b.hours.slice(2, 4).map((h) => h.launches), [61, 37]);
  assert.deepEqual(b.launchpads, [
    { launchpad: "pump-fun", launches: 476, second: 5, within60s: 5 },
    { launchpad: "meteora-dbc", launches: 22, second: 2, within60s: 2 },
  ]);
});

test("latest holds only recent surges; biggest holds each ticker once, at its biggest hour", () => {
  const b = build(seeded());
  assert.ok(b);
  assert.deepEqual(b.latest.map((s) => [s.ticker, s.launches]), [["NEW", 22]]);
  assert.deepEqual(b.biggest.map((s) => [s.ticker, s.launches, s.second]), [
    ["OLD", 40, 5],
    ["NEW", 22, 2],
  ]);
  const old = b.biggest[0];
  assert.equal(old.series.length, 20);
  assert.deepEqual(old.series.slice(0, 5), [0, 0, 40, 16, 0]);
  assert.equal(old.series.reduce((s, n) => s + n, 0), 56);
});

test("the coins behind a surge come back whole, with how soon each got a second pool", () => {
  const db = seeded();
  const rows = launchesOf(db, "NEW", T0 + 19 * HOUR);
  assert.equal(rows.length, 22);
  assert.deepEqual(rows[0], { token: "token57", pool: "pool57", name: "$NEW coin", symbol: "$NEW", launchpad: "meteora-dbc", launchedAt: T0 + 19 * HOUR, secondPoolAfterS: 30, creator: null });
  assert.equal(rows[21].secondPoolAfterS, null);
  assert.equal(launchesOf(db, "NEW", T0 + 18 * HOUR).length, 0);
});

test("a slur in a name is shown with its vowels starred, and ordinary names are left alone", () => {
  assert.equal(mask("JEWNEEGY"), "JEWN**GY");
  assert.equal(mask("Retardio"), "R*t*rdio");
  for (const fine of ["NIGERIA", "BUFFETT", "SPICE", "KIKO", "FAGIOLI", "NEGATIVE", "TRANSIT", "CHINA"]) assert.equal(mask(fine), fine);
  assert.equal(mask(null), null);
});

test("the replay carries the busy names hour by hour and marks surges by the board's rule", () => {
  assert.equal(replay(open(":memory:")), null);
  const r = replay(seeded());
  assert.ok(r);
  assert.equal(r.hours.length, 20);
  assert.equal(r.launches.reduce((s, v) => s + v, 0), 498);
  // DRIP never reaches six in an hour, so it is left out; biggest hour first.
  assert.deepEqual(r.tickers.map((t) => t.ticker), ["OLD", "NEW", "FLOOD"]);
  const [old, fresh, flood] = r.tickers;
  assert.deepEqual(old.series.slice(2, 4), [40, 16]);
  assert.deepEqual(old.surges, [2, 3]);
  assert.deepEqual(fresh.surges, [19]);
  assert.deepEqual(flood.surges, []);
  assert.ok(flood.series.every((v) => v === 20));
});

test("the live window is the 60 minutes up to the newest launch, in five-minute buckets", () => {
  assert.equal(live(open(":memory:")), null);
  const db = seeded();
  const l = live(db);
  assert.ok(l);
  // The newest launch is NEW's twenty-second of hour 19.
  assert.equal(l.to, T0 + 19 * HOUR + 21);
  assert.equal(l.from, l.to - HOUR + 1);
  // Hour 19 whole (22 NEW, 1 DRIP, 20 FLOOD) and nothing of hour 18: its launches all fall in its first 20 seconds.
  assert.equal(l.launches, 43);
  assert.deepEqual(l.tickers.map((t) => [t.ticker, t.total, t.surge]), [
    ["NEW", 22, true],
    ["FLOOD", 20, false],
  ]);
  assert.equal(l.tickers[0].buckets.length, 12);
  assert.equal(l.tickers[0].buckets.reduce((s, v) => s + v, 0), 22);
  assert.equal(launchesOf(db, "NEW", l.from).length, 22);
});

test("pools are loaded from where the last read ended, and only tokens that gained a pool are derived again", () => {
  const dir = mkdtempSync(join(tmpdir(), "board-"));
  const file = join(dir, "pools-2026-12-01.jsonl");
  const pool = (n: number, token: string, dex: string, at: string) => `${JSON.stringify({ pool: `p${n}`, token, dex, created_at: at, seen_at: at, name: token, symbol: token.toUpperCase(), pair: "x", price_usd: null, fdv_usd: null, reserve_usd: null, volume_h24_usd: null, buys_h24: null, sells_h24: null, buyers_h24: null })}\n`;
  appendFileSync(file, pool(1, "aaa", "pump-fun", "2026-12-01T00:00:00Z") + pool(2, "bbb", "pump-fun", "2026-12-01T00:01:00Z"));
  const db = open(":memory:");
  assert.equal(loadPools(db, dir), 2);
  assert.equal(deriveFresh(db), 2);
  assert.equal(loadPools(db, dir), 0);
  assert.equal(deriveFresh(db), 0);
  // aaa graduates, ccc launches, and a line is still being written.
  appendFileSync(file, pool(3, "aaa", "pumpswap", "2026-12-01T00:05:00Z") + pool(4, "ccc", "pump-fun", "2026-12-01T00:06:00Z") + '{"pool":"p5","tok');
  assert.equal(loadPools(db, dir), 2);
  assert.equal(deriveFresh(db), 2);
  const rows = db.prepare("SELECT token, grad_pool FROM launches ORDER BY token").all() as unknown as Array<{ token: string; grad_pool: string | null }>;
  assert.deepEqual(rows.map((r) => [r.token, r.grad_pool]), [["aaa", "p3"], ["bbb", null], ["ccc", null]]);
  // The same store derived from nothing gives the same rows.
  deriveLaunches(db);
  assert.deepEqual((db.prepare("SELECT token, grad_pool FROM launches ORDER BY token").all() as unknown as Array<{ token: string; grad_pool: string | null }>).map((r) => [r.token, r.grad_pool]), [["aaa", "p3"], ["bbb", null], ["ccc", null]]);
  appendFileSync(file, 'en":"ddd","dex":"pump-fun","created_at":"2026-12-01T00:07:00Z","seen_at":"2026-12-01T00:07:00Z","name":"d","symbol":"D","pair":"x","price_usd":null,"fdv_usd":null,"reserve_usd":null,"volume_h24_usd":null,"buys_h24":null,"sells_h24":null,"buyers_h24":null}\n');
  assert.equal(loadPools(db, dir), 1);
});

test("a name written for a web page is shown as plain text", () => {
  assert.equal(mask("L&amp;C"), "L&C");
  assert.equal(mask("F&AMP;F"), "F&F");
  assert.equal(mask("M&gt;T"), "M>T");
  assert.equal(mask("A&B"), "A&B");
});
