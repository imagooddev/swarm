// What the page shows, built from the launches table in one pass: the
// surges, each with its ticker's hour-by-hour count so the spike can be
// drawn, the launches per hour, and the launchpads. No network.

import type { DatabaseSync } from "node:sqlite";
import { NO_CREATOR, type Named, named } from "./creators.ts";
import { mask } from "./mask.ts";
import { type Launched, type Surge, surges, ticker } from "./surge.ts";

const HOUR = 3600;

export type SurgeRow = Surge & {
  /** The ticker as shown: slurs have their vowels starred. `ticker` stays whole, as the key to look the surge up by. */
  label: string;
  /** The ticker's launches in each hour of the period, oldest first, aligned to `Board.hours`. */
  series: number[];
  /** The creator wallets its pump.fun coins name, read from Solana. Null until they have been read. */
  creators: Named | null;
};

export type Board = {
  /** Unix seconds of the first and the newest launch counted. */
  from: number;
  to: number;
  launches: number;
  /** The fewest launches in one hour that count as a surge. */
  min: number;
  /** And how many times the ticker's own hourly average that hour has to be. A name launched steadily all day is a flood, not a surge. */
  minTimes: number;
  /** Every hour of the period, oldest first, with all launches in it. */
  hours: Array<{ hour: number; launches: number }>;
  launchpads: Array<{ launchpad: string; launches: number; second: number; within60s: number }>;
  /** Surges in the newest `recentHours` hours, newest hour first, biggest first within an hour. */
  latest: SurgeRow[];
  /** Each ticker's biggest hour, biggest first. */
  biggest: SurgeRow[];
};

export function build(db: DatabaseSync, opts: { min?: number; minTimes?: number; recentHours?: number; top?: number; latestCap?: number } = {}): Board | null {
  const min = opts.min ?? 15;
  const minTimes = opts.minTimes ?? 5;
  const latestCap = opts.latestCap ?? 40;
  const recentHours = opts.recentHours ?? 12;
  const top = opts.top ?? 30;
  const rows = db.prepare("SELECT symbol, launched_at launchedAt, grad_pool IS NOT NULL second FROM launches").all() as unknown as Array<{ symbol: string | null; launchedAt: number; second: number }>;
  if (!rows.length) return null;
  const launched: Launched[] = rows.map((r) => ({ symbol: r.symbol, launchedAt: r.launchedAt, second: Boolean(r.second) }));
  let from = Number.POSITIVE_INFINITY;
  let to = 0;
  for (const l of launched) {
    if (l.launchedAt < from) from = l.launchedAt;
    if (l.launchedAt > to) to = l.launchedAt;
  }
  const first = Math.floor(from / HOUR) * HOUR;
  const last = Math.floor(to / HOUR) * HOUR;
  const count = (last - first) / HOUR + 1;
  const index = (t: number) => (Math.floor(t / HOUR) * HOUR - first) / HOUR;

  const all = surges(launched, from, to, min).filter((s) => s.times === null || s.times >= minTimes);
  const latest = all.filter((s) => s.hour > last - recentHours * HOUR).sort((a, b) => b.hour - a.hour || b.launches - a.launches).slice(0, latestCap);
  const peak = new Map<string, Surge>();
  for (const s of all) {
    const held = peak.get(s.ticker);
    if (!held || s.launches > held.launches) peak.set(s.ticker, s);
  }
  const biggest = [...peak.values()].sort((a, b) => b.launches - a.launches || b.hour - a.hour).slice(0, top);

  const wanted = new Map<string, number[]>();
  for (const s of [...latest, ...biggest]) if (!wanted.has(s.ticker)) wanted.set(s.ticker, new Array<number>(count).fill(0));
  const perHour = new Array<number>(count).fill(0);
  for (const l of launched) {
    const i = index(l.launchedAt);
    perHour[i]++;
    const t = ticker(l.symbol);
    const series = t ? wanted.get(t) : undefined;
    if (series) series[i]++;
  }
  const withSeries = (s: Surge): SurgeRow => ({ ...s, label: mask(s.ticker), series: wanted.get(s.ticker) as number[], creators: named(creatorsOf(db, s.ticker, s.hour)) });

  const launchpads = db
    .prepare(
      `SELECT launchpad, COUNT(*) launches, SUM(grad_pool IS NOT NULL) second,
              SUM(grad_pool IS NOT NULL AND grad_at - launched_at <= 60) within60s
       FROM launches GROUP BY 1 ORDER BY 2 DESC`,
    )
    .all() as unknown as Board["launchpads"];

  return {
    from,
    to,
    launches: launched.length,
    min,
    minTimes,
    hours: perHour.map((launches, i) => ({ hour: first + i * HOUR, launches })),
    launchpads: launchpads.map((p) => ({ launchpad: p.launchpad, launches: Number(p.launches), second: Number(p.second), within60s: Number(p.within60s) })),
    latest: latest.map(withSeries),
    biggest: biggest.map(withSeries),
  };
}

/** The stored creator of each pump.fun coin of `tick` launched in the hour starting at `hour`. */
function creatorsOf(db: DatabaseSync, tick: string, hour: number): Array<string | null> {
  const rows = db
    .prepare("SELECT l.symbol, c.creator FROM launches l JOIN creators c ON c.token = l.token WHERE l.launched_at >= ? AND l.launched_at < ?")
    .all(hour, hour + HOUR) as unknown as Array<{ symbol: string | null; creator: string | null }>;
  return rows.filter((r) => ticker(r.symbol) === tick).map((r) => r.creator);
}

export type LaunchRow = {
  token: string;
  pool: string;
  name: string | null;
  symbol: string | null;
  launchpad: string;
  launchedAt: number;
  secondPoolAfterS: number | null;
  /** The creator wallet the coin names, null when it was not read or names none. */
  creator: string | null;
};

/** The coins behind one surge: every launch of `tick` in the 60 minutes starting at `hour`, which need not be on the hour, oldest first. */
export function launchesOf(db: DatabaseSync, tick: string, hour: number): LaunchRow[] {
  const rows = db
    .prepare(
      `SELECT l.token, l.curve_pool pool, l.name, l.symbol, l.launchpad, l.launched_at launchedAt, l.grad_at gradAt, c.creator
       FROM launches l LEFT JOIN creators c ON c.token = l.token
       WHERE l.launched_at >= ? AND l.launched_at < ? ORDER BY l.launched_at`,
    )
    .all(hour, hour + HOUR) as unknown as Array<{ token: string; pool: string; name: string | null; symbol: string | null; launchpad: string; launchedAt: number; gradAt: number | null; creator: string | null }>;
  return rows
    .filter((r) => ticker(r.symbol) === tick)
    .map((r) => ({ token: r.token, pool: r.pool, name: mask(r.name), symbol: mask(r.symbol), launchpad: r.launchpad, launchedAt: r.launchedAt, secondPoolAfterS: r.gradAt === null ? null : r.gradAt - r.launchedAt, creator: r.creator === NO_CREATOR ? null : r.creator }));
}

export type Replay = {
  /** Unix start of every hour of the period, oldest first. */
  hours: number[];
  /** All launches in each of those hours. */
  launches: number[];
  /** The busiest names: each one's launches hour by hour, and the hours (as indexes) that were surges. */
  tickers: Array<{ ticker: string; label: string; series: number[]; surges: number[] }>;
};

/**
 * The period hour by hour for the names that were ever launched `floor`
 * times in one hour, the `cap` busiest of them. Surges are marked by the
 * board's own rule, so the two pages never disagree about what one is.
 */
export function replay(db: DatabaseSync, opts: { min?: number; minTimes?: number; floor?: number; cap?: number } = {}): Replay | null {
  const min = opts.min ?? 15;
  const minTimes = opts.minTimes ?? 5;
  const floor = opts.floor ?? 6;
  const cap = opts.cap ?? 140;
  const rows = db.prepare("SELECT symbol, launched_at launchedAt FROM launches").all() as unknown as Array<{ symbol: string | null; launchedAt: number }>;
  if (!rows.length) return null;
  let from = Number.POSITIVE_INFINITY;
  let to = 0;
  for (const r of rows) {
    if (r.launchedAt < from) from = r.launchedAt;
    if (r.launchedAt > to) to = r.launchedAt;
  }
  const first = Math.floor(from / HOUR) * HOUR;
  const count = (Math.floor(to / HOUR) * HOUR - first) / HOUR + 1;
  const index = (t: number) => (Math.floor(t / HOUR) * HOUR - first) / HOUR;
  const launches = new Array<number>(count).fill(0);
  const series = new Map<string, number[]>();
  for (const r of rows) {
    const i = index(r.launchedAt);
    launches[i]++;
    const t = ticker(r.symbol);
    if (!t) continue;
    let s = series.get(t);
    if (!s) series.set(t, (s = new Array<number>(count).fill(0)));
    s[i]++;
  }
  const marked = new Map<string, number[]>();
  const launched: Launched[] = rows.map((r) => ({ symbol: r.symbol, launchedAt: r.launchedAt, second: false }));
  for (const s of surges(launched, from, to, min)) {
    if (s.times !== null && s.times < minTimes) continue;
    const list = marked.get(s.ticker) ?? [];
    list.push(index(s.hour));
    marked.set(s.ticker, list);
  }
  const tickers = [...series]
    .map(([t, s]) => ({ ticker: t, label: mask(t), series: s, surges: (marked.get(t) ?? []).sort((a, b) => a - b), peak: Math.max(...s) }))
    .filter((t) => t.peak >= floor)
    .sort((a, b) => b.peak - a.peak || a.ticker.localeCompare(b.ticker))
    .slice(0, cap)
    .map(({ peak: _peak, ...t }) => t);
  return { hours: launches.map((_, i) => first + i * HOUR), launches, tickers };
}

export type Live = {
  /** The window: the 60 minutes ending at the newest launch counted (unix seconds, both ends inside). */
  from: number;
  to: number;
  /** Every launch in the window, whatever its name. */
  launches: number;
  /** Seconds in one bucket of a name's `buckets`. */
  bucketS: number;
  /** Names launched at least twice in the window, most launched first. */
  tickers: Array<{
    ticker: string;
    label: string;
    total: number;
    /** Its launches in each five minutes of the window, oldest first. */
    buckets: number[];
    /** By the board's rule, on the window: `min` launches, and `minTimes` its own hourly average outside it. */
    surge: boolean;
  }>;
};

/**
 * The last 60 minutes of launches, ending at the newest launch counted
 * rather than at the clock, so the window is never part empty for being
 * read a few minutes late: the page says how old it is.
 */
export function live(db: DatabaseSync, opts: { min?: number; minTimes?: number; floor?: number; cap?: number } = {}): Live | null {
  const min = opts.min ?? 15;
  const minTimes = opts.minTimes ?? 5;
  const floor = opts.floor ?? 2;
  const cap = opts.cap ?? 140;
  const BUCKET = 300;
  const rows = db.prepare("SELECT symbol, launched_at launchedAt FROM launches").all() as unknown as Array<{ symbol: string | null; launchedAt: number }>;
  if (!rows.length) return null;
  let first = Number.POSITIVE_INFINITY;
  let to = 0;
  for (const r of rows) {
    if (r.launchedAt < first) first = r.launchedAt;
    if (r.launchedAt > to) to = r.launchedAt;
  }
  const from = to - HOUR + 1;
  const hours = Math.max(2, Math.ceil((to - first) / HOUR));
  const totals = new Map<string, number>();
  const inside = new Map<string, number[]>();
  let launches = 0;
  for (const r of rows) {
    const within = r.launchedAt >= from;
    if (within) launches++;
    const t = ticker(r.symbol);
    if (!t) continue;
    totals.set(t, (totals.get(t) ?? 0) + 1);
    if (!within) continue;
    let b = inside.get(t);
    if (!b) inside.set(t, (b = new Array<number>(HOUR / BUCKET).fill(0)));
    b[Math.floor((r.launchedAt - from) / BUCKET)]++;
  }
  const tickers = [...inside]
    .map(([t, buckets]) => {
      const total = buckets.reduce((s, v) => s + v, 0);
      const rest = (totals.get(t) as number) - total;
      const restPerHour = rest / (hours - 1);
      return { ticker: t, label: mask(t), total, buckets, surge: total >= min && (rest === 0 || total / restPerHour >= minTimes) };
    })
    .filter((t) => t.total >= floor)
    .sort((a, b) => b.total - a.total || a.ticker.localeCompare(b.ticker))
    .slice(0, cap);
  return { from, to, launches, bucketS: BUCKET, tickers };
}
