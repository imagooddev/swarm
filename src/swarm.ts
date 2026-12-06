// A swarm is one ticker launched many times inside one hour, far above its
// own rate over the days before it. It is counted from the launch list
// alone: no model, no prices, no extra API calls.
//
// "Its own rate" is its launches an hour over the seven days before the
// hour, or over as much of that as has been collected. Looking only
// backwards means the figure for an hour is settled when the hour ends and
// never moves again, which a link to a swarm depends on. Seven days and not
// one: measured on 83 hours of launches (2026-12-05), a one-day window let a
// long swarm become its own "usual" and dropped its later hours (SUZY at 51
// launches), where three days found the same swarms as the whole period.

export type Launched = { symbol: string | null; launchedAt: number; second: boolean };

/**
 * The same launches held as columns: one number a launch for its ticker
 * (an index into `names`, -1 for none), its time and whether it got a
 * second pool. A week of launches as one object each, three times a
 * rebuild, was 400 MB on a host with 512 (2026-12-06).
 */
export type Column = { n: number; id: Int32Array; at: Float64Array; second: Uint8Array; names: string[] };

export function columns(rows: Iterable<{ symbol: string | null; launchedAt: number; second?: unknown }>): Column {
  let cap = 1 << 16;
  let id = new Int32Array(cap);
  let at = new Float64Array(cap);
  let second = new Uint8Array(cap);
  const names: string[] = [];
  const ids = new Map<string, number>();
  let n = 0;
  for (const r of rows) {
    if (n === cap) {
      cap *= 2;
      const [i2, a2, s2] = [new Int32Array(cap), new Float64Array(cap), new Uint8Array(cap)];
      i2.set(id);
      a2.set(at);
      s2.set(second);
      [id, at, second] = [i2, a2, s2];
    }
    const t = ticker(r.symbol);
    let k = -1;
    if (t) {
      k = ids.get(t) ?? -1;
      if (k < 0) {
        k = names.length;
        names.push(t);
        ids.set(t, k);
      }
    }
    id[n] = k;
    at[n] = r.launchedAt;
    second[n] = r.second ? 1 : 0;
    n++;
  }
  return { n, id, at, second, names };
}

export type Swarm = {
  ticker: string;
  /** Unix start of the hour. */
  hour: number;
  /** Launches of this ticker in the hour. */
  launches: number;
  /** How many of those got a second pool. */
  second: number;
  /** The hours before this one it is measured against: the window, or what there is of it. */
  baseHours: number;
  /** Its launches in those hours. */
  rest: number;
  /** `rest` over `baseHours`. */
  restPerHour: number;
  /** launches over restPerHour; null when the ticker was not launched once in those hours. */
  times: number | null;
};

const HOUR = 3600;
/** How far back a ticker's usual rate is read. */
export const WINDOW_HOURS = 7 * 24;
/** With less collected than this behind it, an hour is not judged: every name would look new. */
export const MIN_HISTORY_HOURS = 12;

export type Rule = { min?: number; windowHours?: number; minHistoryHours?: number };

/** "$buffett " and "Buffett" are one ticker. Null for an empty one. */
export function ticker(symbol: string | null): string | null {
  const t = (symbol ?? "").trim().replace(/^\$+/, "").toUpperCase();
  return t || null;
}

/** The hours before `hour` it is measured against, given when collecting began. Null when there are too few to judge it. */
export function baseOf(hour: number, from: number, rule: Rule = {}): number | null {
  const behind = Math.max(0, (hour - Math.floor(from / HOUR) * HOUR) / HOUR);
  const base = Math.min(rule.windowHours ?? WINDOW_HOURS, behind);
  return base >= (rule.minHistoryHours ?? MIN_HISTORY_HOURS) && base > 0 ? base : null;
}

/** One count set against what came before it. */
export function against(launches: number, rest: number, baseHours: number): { restPerHour: number; times: number | null } {
  const restPerHour = rest / baseHours;
  return { restPerHour, times: rest ? launches / restPerHour : null };
}

/**
 * Every ticker-hour with at least `min` launches and enough collected behind
 * it to judge, sharpest first: a ticker not launched once in its window
 * leads, then by how many times its own hourly rate the hour was. `from` is
 * the first launch ever collected; `launches` need only reach one window
 * behind the oldest hour wanted.
 */
export function swarms(launches: Launched[] | Column, from: number, rule: Rule = {}): Swarm[] {
  const min = rule.min ?? 15;
  const c = Array.isArray(launches) ? columns(launches) : launches;
  // A ticker launched fewer than `min` times in all has no hour that reaches it: only the rest are counted by hour.
  const total = new Int32Array(c.names.length);
  for (let i = 0; i < c.n; i++) if (c.id[i] >= 0) total[c.id[i]]++;
  const byTicker = new Map<number, Map<number, { launches: number; second: number }>>();
  for (let i = 0; i < c.n; i++) {
    const k = c.id[i];
    if (k < 0 || total[k] < min) continue;
    const hour = Math.floor(c.at[i] / HOUR) * HOUR;
    let hours = byTicker.get(k);
    if (!hours) byTicker.set(k, (hours = new Map()));
    const row = hours.get(hour) ?? { launches: 0, second: 0 };
    row.launches++;
    if (c.second[i]) row.second++;
    hours.set(hour, row);
  }
  const out: Swarm[] = [];
  for (const [k, hours] of byTicker) {
    const t = c.names[k];
    for (const [hour, row] of hours) {
      if (row.launches < min) continue;
      const baseHours = baseOf(hour, from, rule);
      if (baseHours === null) continue;
      let rest = 0;
      for (const [h, r] of hours) if (h < hour && h >= hour - baseHours * HOUR) rest += r.launches;
      out.push({ ticker: t, hour, launches: row.launches, second: row.second, baseHours, rest, ...against(row.launches, rest, baseHours) });
    }
  }
  const rank = (s: Swarm) => s.times ?? Number.POSITIVE_INFINITY;
  return out.sort((a, b) => rank(b) - rank(a) || b.launches - a.launches || b.hour - a.hour);
}
