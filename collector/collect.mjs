// Launch collector: every Solana pool CoinGecko's onchain megafilter lists,
// stored once each in data/pools-YYYY-MM-DD.jsonl (the UTC day it was
// created), with one line per sweep in data/sweeps.jsonl.
//
// Why the megafilter and not new_pools: it pages through a whole hour of
// launches (about 2,000 pools, 100 pages), where new_pools is a 30-second
// cache of the latest few hundred. Why it has to run all the time: a dead
// pool drops out of the listing within days (measured 2026-12-04: about
// 2,000 pools listed for an hour up to 3 days old, 510 at 7 days, 21 at 30),
// so a launch not stored while it is listed cannot be found later.
//
// A sweep reads the pools created between N and N+1 hours ago, newest first.
// The window slides while it is being read, so sweeps go from recent hours to
// older ones: what slides out of one window is inside the next. Every 55
// minutes the hour-old window is read; after a stop, every hour since the
// last finished sweep is read first, up to BACKFILL_HOURS.
//
// Between those, every 5 minutes, the newest window is read from the top
// only as far as the first page with nothing new on it: about 170 pools and
// 9 pages, so the board's last hour is minutes old. New pools arrive at the
// top of a newest-first list, so what a fast read has not reached yet has
// only moved further down, where the hourly read still finds it.
//
// Once a cycle the allowance is read from CoinGecko's own count (usage.mjs,
// one call) and kept in data/usage.json: if the month is heading past 80% of
// it, the 5-minute reads stop and the hourly ones carry on alone. A restart
// inside a cycle picks the cycle up where it was instead of reading the hour
// again, which every deploy used to cost.
//
// Run: node --env-file=../.env collector/collect.mjs   (needs COINGECKO_API_KEY)

import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { reading, say } from "./usage.mjs";

const KEY = process.env.COINGECKO_API_KEY;
if (!KEY) {
  console.error("COINGECKO_API_KEY is not set");
  process.exit(1);
}
const BASE = "https://pro-api.coingecko.com/api/v3/onchain/pools/megafilter";
const DATA = join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const STATE = join(DATA, "state.json");
const USAGE = join(DATA, "usage.json");
const CYCLE_MS = 55 * 60_000;
const FAST_MS = 5 * 60_000;
const BACKFILL_HOURS = Number(process.env.BACKFILL_HOURS ?? 80);
const CALL_GAP_MS = 150;
const MAX_PAGES = 400;

mkdirSync(DATA, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (v) => (v == null ? null : Number(v));

const seen = new Set();
for (const f of readdirSync(DATA).filter((n) => n.startsWith("pools-"))) {
  for (const line of readFileSync(join(DATA, f), "utf8").split("\n")) {
    if (line) seen.add(JSON.parse(line).pool);
  }
}

let calls = 0;
async function page(hour, n) {
  const url = `${BASE}?networks=solana&sort=pool_created_at_desc&pool_created_hour_min=${hour}&pool_created_hour_max=${hour + 1}&include=base_token&page=${n}`;
  for (let attempt = 1; attempt <= 4; attempt++) {
    calls++;
    try {
      const res = await fetch(url, {
        headers: { "x-cg-pro-api-key": KEY, accept: "application/json" },
        signal: AbortSignal.timeout(30_000),
      });
      if (res.ok) return await res.json();
      if (res.status === 429) await sleep(60_000);
      else await sleep(2_000 * attempt);
    } catch {
      await sleep(2_000 * attempt);
    }
  }
  return null;
}

function record(p, tokens, seenAt) {
  const a = p.attributes;
  const tokenId = p.relationships.base_token.data.id;
  const t = tokens.get(tokenId) ?? {};
  const m5 = a.transactions?.m5 ?? {};
  const h1 = a.transactions?.h1 ?? {};
  const h24 = a.transactions?.h24 ?? {};
  return {
    pool: a.address,
    created_at: a.pool_created_at,
    dex: p.relationships.dex.data.id,
    token: t.address ?? tokenId.replace(/^solana_/, ""),
    name: t.name ?? null,
    symbol: t.symbol ?? null,
    pair: a.name,
    seen_at: new Date(seenAt).toISOString(),
    age_s: Math.round((seenAt - Date.parse(a.pool_created_at)) / 1000),
    price_usd: a.base_token_price_usd,
    fdv_usd: num(a.fdv_usd),
    market_cap_usd: num(a.market_cap_usd),
    reserve_usd: num(a.reserve_in_usd),
    volume_h1_usd: num(a.volume_usd?.h1),
    volume_h24_usd: num(a.volume_usd?.h24),
    buys_m5: m5.buys ?? null,
    sells_m5: m5.sells ?? null,
    buys_h1: h1.buys ?? null,
    sells_h1: h1.sells ?? null,
    buyers_h1: h1.buyers ?? null,
    buys_h24: h24.buys ?? null,
    sells_h24: h24.sells ?? null,
    buyers_h24: h24.buyers ?? null,
  };
}

// One hour of launches. Returns false when a page could not be read, so the
// caller does not mark the hour as covered.
async function sweep(hour, untilSeen = false) {
  const started = Date.now();
  let listed = 0;
  let fresh = 0;
  let pages = 0;
  let ok = true;
  for (let n = 1; n <= MAX_PAGES; n++) {
    const body = await page(hour, n);
    if (!body) {
      ok = false;
      break;
    }
    const data = body.data ?? [];
    if (data.length === 0) break;
    pages = n;
    listed += data.length;
    const tokens = new Map((body.included ?? []).filter((x) => x.type === "token").map((x) => [x.id, x.attributes]));
    const seenAt = Date.now();
    const before = fresh;
    for (const p of data) {
      if (seen.has(p.attributes.address)) continue;
      seen.add(p.attributes.address);
      fresh++;
      appendFileSync(
        join(DATA, `pools-${p.attributes.pool_created_at.slice(0, 10)}.jsonl`),
        `${JSON.stringify(record(p, tokens, seenAt))}\n`,
      );
    }
    if (untilSeen && fresh === before) break;
    await sleep(CALL_GAP_MS);
  }
  appendFileSync(
    join(DATA, "sweeps.jsonl"),
    `${JSON.stringify({ at: new Date(started).toISOString(), hours_ago: hour, fast: untilSeen || undefined, pages, listed, fresh, ok, calls_total: calls, s: Math.round((Date.now() - started) / 1000) })}\n`,
  );
  return ok;
}

let usage = existsSync(USAGE) ? JSON.parse(readFileSync(USAGE, "utf8")) : null;
/** Reads the allowance, at most once a cycle. A failed read keeps the last one. */
async function checkUsage() {
  if (usage && Date.now() - Date.parse(usage.at) < CYCLE_MS) return;
  try {
    calls++;
    const res = await fetch("https://pro-api.coingecko.com/api/v3/key", { headers: { "x-cg-pro-api-key": KEY }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(String(res.status));
    const j = await res.json();
    const used = Number(j.current_total_monthly_calls);
    const limit = Number(j.monthly_call_credit);
    if (!(used >= 0) || !(limit > 0)) throw new Error("no figures");
    const was = usage?.fast;
    usage = reading({ used, limit }, usage, Date.now());
    writeFileSync(USAGE, JSON.stringify(usage));
    if (was !== usage.fast) console.log(say(usage));
  } catch (e) {
    console.log(`usage not read: ${e.message}`);
  }
}

const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : { last_cycle_at: null };
console.log(`collector up, ${seen.size} pools already stored, last cycle ${state.last_cycle_at ?? "never"}`);

// A restart inside a cycle carries on with that cycle's fast reads.
let resumed = state.last_cycle_at && Date.now() - Date.parse(state.last_cycle_at) < CYCLE_MS ? Date.parse(state.last_cycle_at) : 0;
for (;;) {
  await checkUsage();
  const cycleStart = resumed || Date.now();
  if (!resumed) await cycle(cycleStart);
  resumed = 0;
  // Fast reads of the newest window until the next full cycle is due.
  for (;;) {
    const left = CYCLE_MS - (Date.now() - cycleStart);
    if (left <= 0) break;
    await sleep(Math.min(FAST_MS, Math.max(left, 30_000)));
    if (CYCLE_MS - (Date.now() - cycleStart) <= 0) break;
    if (usage?.fast !== false) await sweep(0, true);
  }
}

async function cycle(cycleStart) {
  const behindH = state.last_cycle_at ? Math.ceil((cycleStart - Date.parse(state.last_cycle_at)) / 3_600_000) : BACKFILL_HOURS;
  const deepest = Math.min(BACKFILL_HOURS, Math.max(1, behindH));
  let allOk = true;
  for (let hour = state.last_cycle_at ? 1 : 0; hour <= deepest; hour++) {
    if (!(await sweep(hour))) allOk = false;
  }
  if (allOk) {
    state.last_cycle_at = new Date(cycleStart).toISOString();
    writeFileSync(STATE, JSON.stringify(state));
  }
  console.log(`${new Date().toISOString()} cycle to ${deepest}h ${allOk ? "ok" : "incomplete"}, ${seen.size} pools, ${calls} calls`);
}
