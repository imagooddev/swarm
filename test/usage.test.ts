import assert from "node:assert/strict";
import { test } from "node:test";
import { reading, say } from "../collector/usage.mjs";

const NOW = Date.UTC(2026, 11, 4, 15); // 4 December, 15:00 UTC: 87 hours in, 657 to go
const LIMIT = 500_000;

test("with no earlier reading the rate is the month's average so far", () => {
  const u = reading({ used: 8_700, limit: LIMIT }, null, NOW);
  assert.equal(u.perHour, 100);
  assert.equal(u.projected, 8_700 + 100 * 657);
  assert.equal(u.fast, true);
});

test("with a reading an hour old the rate is the calls made since", () => {
  const prev = { at: new Date(NOW - 3_600_000).toISOString(), used: 21_000, fast: true };
  const u = reading({ used: 21_230, limit: LIMIT }, prev, NOW);
  assert.equal(u.perHour, 230);
  assert.equal(u.projected, 21_230 + 230 * 657);
  assert.equal(u.fast, true);
});

test("fast reads stop past 80% projected and come back only under 60%", () => {
  const prev = { at: new Date(NOW - 3_600_000).toISOString(), used: 20_000, fast: true };
  // 600 an hour: 20,600 + 394,200 = 414,800, 83% of the allowance.
  const off = reading({ used: 20_600, limit: LIMIT }, prev, NOW);
  assert.equal(off.fast, false);
  // An hour on, 1,100 calls over the two hours on record: 550 an hour, 76%, between the two marks, so still off.
  const later = NOW + 3_600_000;
  const still = reading({ used: 21_100, limit: LIMIT }, off, later);
  assert.equal(still.fast, false);
  // 700 over the two hours: 350 an hour, 50%, back on.
  const back = reading({ used: 20_700, limit: LIMIT }, off, later);
  assert.equal(back.fast, true);
});

test("a reading too close, too old, or from before a reset falls back to the month's average", () => {
  for (const prev of [
    { at: new Date(NOW - 60_000).toISOString(), used: 8_000, fast: true },
    { at: new Date(NOW - 10 * 3_600_000).toISOString(), used: 8_000, fast: true },
    { at: new Date(NOW - 3_600_000).toISOString(), used: 400_000, fast: true },
  ]) assert.equal(reading({ used: 8_700, limit: LIMIT }, prev, NOW).perHour, 100);
});

test("the health line says what was read", () => {
  const u = reading({ used: 8_700, limit: LIMIT }, null, NOW);
  assert.equal(say(u), "CoinGecko: 8,700 of 500,000 calls used this month, 100 an hour, projected 74,400 by the end of the month, 5-minute reads on; read 2026-12-04T15:00:00.000Z");
});

test("one busy hour is spread over the readings of the last six", () => {
  const at = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
  // Five quiet hours at 250, then 1,500 calls of somebody's testing in the last one.
  const prev = { at: at(1), used: 21_000, fast: true, past: [5, 4, 3, 2].map((h) => ({ at: at(h), used: 21_000 - (h - 1) * 250 })) };
  const u = reading({ used: 22_750, limit: LIMIT }, prev, NOW);
  assert.equal(u.perHour, 550); // 2,750 over five hours, where the last hour alone reads 1,750
  assert.equal(u.fast, true);
  assert.equal(u.past.length, 5);
  // Readings older than six hours, or from before a reset, are dropped.
  const old = { at: at(1), used: 21_000, fast: true, past: [{ at: at(9), used: 1_000 }, { at: at(2), used: 400_000 }] };
  assert.deepEqual(reading({ used: 21_250, limit: LIMIT }, old, NOW).past, [{ at: at(1), used: 21_000 }]);
});
