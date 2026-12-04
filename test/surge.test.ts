import assert from "node:assert/strict";
import { test } from "node:test";
import { type Launched, surges, ticker } from "../src/surge.ts";

const HOUR = 3600;
const many = (symbol: string, hour: number, n: number, second = 0): Launched[] =>
  Array.from({ length: n }, (_, i) => ({ symbol, launchedAt: hour * HOUR + i, second: i < second }));

test("one ticker is one ticker however it is written", () => {
  assert.equal(ticker(" $buffett "), "BUFFETT");
  assert.equal(ticker("Buffett"), "BUFFETT");
  assert.equal(ticker("  "), null);
  assert.equal(ticker(null), null);
});

test("an hour counts as a surge at the minimum and not under it", () => {
  const launches = [...many("AAA", 0, 15), ...many("BBB", 0, 14)];
  assert.deepEqual(surges(launches, 0, 10 * HOUR).map((s) => s.ticker), ["AAA"]);
});

test("a surge is measured against the ticker's own rate in the other hours", () => {
  // 20 in hour 5, and 9 more spread over the other 9 hours of a 10 hour period.
  const launches = [...many("aaa", 5, 20, 3), ...Array.from({ length: 9 }, (_, h) => many("$AAA", h < 5 ? h : h + 1, 1)).flat()];
  const [s] = surges(launches, 0, 10 * HOUR);
  assert.deepEqual(s, { ticker: "AAA", hour: 5 * HOUR, launches: 20, second: 3, rest: 9, restPerHour: 1, times: 20 });
});

test("a ticker seen in no other hour leads, then the sharpest, and a steady flood ranks last", () => {
  const steady = Array.from({ length: 10 }, (_, h) => many("FLOOD", h, 30)).flat();
  const launches = [...steady, ...many("ONCE", 3, 16), ...many("SPIKE", 4, 40), ...many("SPIKE", 7, 2)];
  const found = surges(launches, 0, 10 * HOUR);
  assert.deepEqual(found.slice(0, 2).map((s) => [s.ticker, s.times]), [
    ["ONCE", null],
    ["SPIKE", 180],
  ]);
  assert.equal(found.length, 12);
  assert.ok(found.slice(2).every((s) => s.ticker === "FLOOD" && s.times === 1));
});
