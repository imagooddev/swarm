import assert from "node:assert/strict";
import { test } from "node:test";
import { type Launched, baseOf, surges, ticker } from "../src/surge.ts";

const HOUR = 3600;
const many = (symbol: string, hour: number, n: number, second = 0): Launched[] =>
  Array.from({ length: n }, (_, i) => ({ symbol, launchedAt: hour * HOUR + i, second: i < second }));
// Collecting began at hour 0; hour 20 has 20 hours behind it.
const FROM = 0;

test("one ticker is one ticker however it is written", () => {
  assert.equal(ticker(" $buffett "), "BUFFETT");
  assert.equal(ticker("Buffett"), "BUFFETT");
  assert.equal(ticker("  "), null);
  assert.equal(ticker(null), null);
});

test("an hour counts as a surge at the minimum and not under it", () => {
  const launches = [...many("AAA", 20, 15), ...many("BBB", 20, 14)];
  assert.deepEqual(surges(launches, FROM).map((s) => s.ticker), ["AAA"]);
});

test("a surge is measured against the ticker's own rate over the hours before it", () => {
  // 20 in hour 20, one in each of ten earlier hours, and 50 an hour later that must not count.
  const launches = [...many("aaa", 20, 20, 3), ...Array.from({ length: 10 }, (_, h) => many("$AAA", h + 5, 1)).flat(), ...many("AAA", 21, 14)];
  const [s] = surges(launches, FROM);
  assert.deepEqual(s, { ticker: "AAA", hour: 20 * HOUR, launches: 20, second: 3, baseHours: 20, rest: 10, restPerHour: 0.5, times: 40 });
});

test("only the window before the hour is counted, and an hour with too little behind it is not judged", () => {
  // 30 launches long ago, outside a 24-hour window: by hour 40 the name is new again.
  const launches = [...many("AAA", 2, 30), ...many("AAA", 40, 15)];
  const found = surges(launches, FROM, { windowHours: 24 });
  assert.deepEqual(found.map((s) => [s.hour / HOUR, s.baseHours, s.rest, s.times]), [[40, 24, 0, null]]);
  // Hour 2 has two hours behind it: under the twelve needed.
  assert.equal(baseOf(2 * HOUR, FROM), null);
  assert.equal(baseOf(12 * HOUR, FROM), 12);
  assert.equal(baseOf(400 * HOUR, FROM), 168);
  // Inside the window the old launches are its usual: 15 against 30 over 24 hours.
  assert.equal(surges([...many("AAA", 20, 30), ...many("AAA", 40, 15)], FROM, { windowHours: 24 }).find((s) => s.hour === 40 * HOUR)?.times, 12);
});

test("a ticker not launched in its window leads, then the sharpest, and a steady flood ranks last", () => {
  const steady = Array.from({ length: 30 }, (_, h) => many("FLOOD", h, 30)).flat();
  const launches = [...steady, ...many("ONCE", 23, 16), ...many("SPIKE", 24, 40), ...many("SPIKE", 17, 2)];
  const found = surges(launches, FROM);
  assert.deepEqual(found.slice(0, 2).map((s) => [s.ticker, s.times]), [
    ["ONCE", null],
    ["SPIKE", 480],
  ]);
  // FLOOD is judged from hour 12 on: 18 hours, each exactly its usual.
  assert.equal(found.length, 20);
  assert.ok(found.slice(2).every((s) => s.ticker === "FLOOD" && s.times === 1));
});
