import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, launchesOf, live, replay, swarmAt } from "../src/board.ts";
import { deriveFresh, deriveLaunches, loadPools, open } from "../src/db.ts";
import { mask } from "../src/mask.ts";
import { bars, drawable } from "../src/png.ts";
import { head, swarmWords } from "../src/share.ts";

const HOUR = 3600;
const T0 = 500_000 * HOUR;
// Collecting began this many hours before hour 0, so the early hours have enough behind them to be judged.
const LEAD = 12;
const H = (hour: number) => T0 + (hour + LEAD) * HOUR;

function seeded() {
  const db = open(":memory:");
  const ins = db.prepare("INSERT INTO launches (token, name, symbol, launchpad, launched_at, curve_pool, grad_pool, grad_at) VALUES (?,?,?,?,?,?,?,?)");
  let n = 0;
  const add = (symbol: string, hour: number, count: number, second = 0, launchpad = "pump-fun") => {
    for (let i = 0; i < count; i++) {
      const at = H(hour) + i;
      n++;
      ins.run(`token${n}`, `${symbol} coin`, symbol, launchpad, at, `pool${n}`, i < second ? `grad${n}` : null, i < second ? at + 30 : null);
    }
  };
  // 32 hours, the first 12 a quiet lead. OLD spikes early, NEW spikes in the newest hour, DRIP never swarms.
  add("OLD", 2, 40, 5);
  add("old", 3, 16);
  add("$NEW", 19, 22, 2, "meteora-dbc");
  for (let h = -LEAD; h < 20; h++) add("DRIP", h, 1);
  // FLOOD is launched 20 times every hour: over the count, never above its own rate.
  for (let h = -LEAD; h < 20; h++) add("FLOOD", h, 20);
  return db;
}

test("an empty store builds no board", () => {
  assert.equal(build(open(":memory:")), null);
});

test("the board counts every launch, hour by hour and by launchpad", () => {
  const b = build(seeded());
  assert.ok(b);
  assert.equal(b.launches, 750);
  assert.equal(b.hours.length, 32);
  assert.equal(b.hours.reduce((s, h) => s + h.launches, 0), 750);
  assert.deepEqual(b.hours.slice(14, 16).map((h) => h.launches), [61, 37]);
  assert.deepEqual(b.launchpads, [
    { launchpad: "pump-fun", launches: 728, second: 5, within60s: 5 },
    { launchpad: "meteora-dbc", launches: 22, second: 2, within60s: 2 },
  ]);
});

test("latest holds only recent swarms; biggest holds each ticker once, at its biggest hour", () => {
  const b = build(seeded());
  assert.ok(b);
  assert.deepEqual(b.latest.map((s) => [s.ticker, s.launches]), [["NEW", 22]]);
  assert.deepEqual(b.biggest.map((s) => [s.ticker, s.launches, s.second]), [
    ["OLD", 40, 5],
    ["NEW", 22, 2],
  ]);
  const old = b.biggest[0];
  assert.equal(old.series.length, 32);
  assert.deepEqual(old.series.slice(12, 17), [0, 0, 40, 16, 0]);
  assert.equal(old.series.reduce((s, n) => s + n, 0), 56);
});

test("the coins behind a swarm come back whole, with how soon each got a second pool", () => {
  const db = seeded();
  const rows = launchesOf(db, "NEW", H(19));
  assert.equal(rows.length, 22);
  assert.deepEqual(rows[0], { token: "token57", pool: "pool57", name: "$NEW coin", symbol: "$NEW", launchpad: "meteora-dbc", launchedAt: H(19), secondPoolAfterS: 30, creator: null });
  assert.equal(rows[21].secondPoolAfterS, null);
  assert.equal(launchesOf(db, "NEW", H(18)).length, 0);
});

test("a slur in a name is shown with its vowels starred, and ordinary names are left alone", () => {
  assert.equal(mask("JEWNEEGY"), "JEWN**GY");
  assert.equal(mask("Retardio"), "R*t*rdio");
  for (const fine of ["NIGERIA", "BUFFETT", "SPICE", "KIKO", "FAGIOLI", "NEGATIVE", "TRANSIT", "CHINA"]) assert.equal(mask(fine), fine);
  assert.equal(mask(null), null);
});

test("the replay carries the busy names hour by hour and marks swarms by the board's rule", () => {
  assert.equal(replay(open(":memory:")), null);
  const r = replay(seeded());
  assert.ok(r);
  assert.equal(r.hours.length, 32);
  assert.equal(r.launches.reduce((s, v) => s + v, 0), 750);
  // DRIP never reaches six in an hour, so it is left out; biggest hour first.
  assert.deepEqual(r.tickers.map((t) => t.ticker), ["OLD", "NEW", "FLOOD"]);
  const [old, fresh, flood] = r.tickers;
  assert.deepEqual(old.series.slice(14, 16), [40, 16]);
  // The second hour is measured against 15 hours that hold the first one's 40: six times its usual.
  assert.deepEqual(old.swarms, [14, 15]);
  assert.deepEqual(fresh.swarms, [31]);
  assert.deepEqual(flood.swarms, []);
  assert.ok(flood.series.every((v) => v === 20));
});

test("the live window is the 60 minutes up to the newest launch, in five-minute buckets", () => {
  assert.equal(live(open(":memory:")), null);
  const db = seeded();
  const l = live(db);
  assert.ok(l);
  // The newest launch is NEW's twenty-second of hour 19.
  assert.equal(l.to, H(19) + 21);
  assert.equal(l.from, l.to - HOUR + 1);
  // Hour 19 whole (22 NEW, 1 DRIP, 20 FLOOD) and nothing of hour 18: its launches all fall in its first 20 seconds.
  assert.equal(l.launches, 43);
  assert.deepEqual(l.tickers.map((t) => [t.ticker, t.total, t.swarm]), [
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

test("the board shows a rolling window, and measures a swarm against the window before it", () => {
  const db = seeded();
  // Ten hours shown: hours 10 to 19. OLD's swarms are older than that and gone from the board.
  const b = build(db, { windowHours: 10, minHistoryHours: 5 });
  assert.ok(b);
  assert.equal(b.windowHours, 10);
  assert.equal(b.hours.length, 10);
  assert.equal(b.hours[0].hour, H(10));
  assert.equal(b.from, H(10));
  assert.equal(b.launches, 10 * 21 + 22);
  assert.deepEqual(b.biggest.map((s) => s.ticker), ["NEW"]);
  assert.deepEqual(b.launchpads.map((p) => [p.launchpad, p.launches]), [["pump-fun", 210], ["meteora-dbc", 22]]);
  const r = replay(db, { windowHours: 10, minHistoryHours: 5 });
  assert.equal(r?.hours.length, 10);
  assert.deepEqual(r?.tickers.map((t) => t.ticker), ["NEW", "FLOOD"]);
});

test("one swarm read on its own gives the board's figures, and the same ones after later launches", () => {
  const db = seeded();
  const b = build(db);
  const onBoard = b?.biggest.find((s) => s.ticker === "OLD");
  const before = swarmAt(db, "OLD", H(3));
  assert.ok(before);
  // 16 launches against the 40 of the hour before, spread over the 15 hours collected by then.
  assert.equal(before.launches, 16);
  assert.equal(before.rest, 40);
  assert.equal(before.baseHours, 15);
  assert.equal(before.times, 6);
  assert.equal(before.swarm, true);
  assert.equal(before.series.length, 48);
  assert.deepEqual(before.series.slice(-3), [0, 40, 16]);
  // The fixture launches one coin a second from the top of the hour.
  assert.deepEqual(before.minutes.slice(0, 2), [16, 0]);
  assert.equal(before.minutes.length, 60);
  const first = swarmAt(db, "OLD", H(2));
  assert.deepEqual([first?.launches, first?.second, first?.times, first?.swarm], [40, 5, null, true]);
  assert.deepEqual([onBoard?.launches, onBoard?.times, onBoard?.baseHours], [first?.launches, first?.times, first?.baseHours]);
  // A day on, OLD is launched 500 more times. What its old hour was does not move.
  const ins = db.prepare("INSERT INTO launches (token, name, symbol, launchpad, launched_at, curve_pool) VALUES (?,?,?,?,?,?)");
  for (let i = 0; i < 500; i++) ins.run(`later${i}`, "OLD again", "OLD", "pump-fun", H(40) + i, `laterpool${i}`);
  const after = swarmAt(db, "OLD", H(3));
  assert.deepEqual([after?.launches, after?.rest, after?.baseHours, after?.times], [16, 40, 15, 6]);
  // An hour with too little collected behind it is not judged, and one nobody launched in is empty.
  assert.deepEqual([swarmAt(db, "FLOOD", H(-LEAD + 2))?.judged, swarmAt(db, "FLOOD", H(-LEAD + 2))?.swarm], [false, false]);
  assert.equal(swarmAt(db, "NOBODY", H(3))?.launches, 0);
});

test("a link's picture is a PNG of the right size, and its words escape whatever the ticker holds", () => {
  const png = bars([0, 3, 9, 1], "all");
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
  // Words change the picture, and a ticker the block letters cannot spell is not drawn in part.
  const worded = bars([0, 3, 9, 1], "all", { title: "OLD", sub: "40 LAUNCHES IN ONE HOUR", brand: "SWARM", accent: true });
  assert.equal(worded.readUInt32BE(16), 1200);
  assert.ok(!worded.equals(png));
  assert.deepEqual([drawable("B*GC**N"), drawable("old-1"), drawable("狗"), drawable("")], [true, true, false, false]);
  const db = seeded();
  const s = swarmAt(db, "OLD", H(2));
  assert.ok(s);
  const done = swarmWords(s, H(2) + 2 * HOUR);
  assert.equal(done.title, "OLD: 40 launches in one hour");
  assert.match(done.description, /^OLD was launched 40 times on Solana's launchpads, \d\d:00 to \d\d:00 UTC on \d+ \w+ \d{4}\.$/);
  // Half way through the hour the count is not final, and the words say so.
  assert.equal(swarmWords(s, H(2) + 1800).title, "OLD: 40 launches in one hour, so far");
  const html = head({ title: '"><script>x</script>', description: "a & b", url: "https://board.test/swarm?t=A%26B&h=1", image: "https://board.test/og.png" });
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&quot;&gt;&lt;script&gt;"));
  assert.ok(html.includes('content="a &amp; b"'));
});
