// A surge is one ticker launched many times inside one hour, far above its
// own rate over the rest of the period. It is counted from the launch list
// alone: no model, no prices, no extra API calls.

export type Launched = { symbol: string | null; launchedAt: number; second: boolean };

export type Surge = {
  ticker: string;
  /** Unix start of the hour. */
  hour: number;
  /** Launches of this ticker in the hour. */
  launches: number;
  /** How many of those got a second pool. */
  second: number;
  /** Its launches in every other hour of the period. */
  rest: number;
  /** `rest` over the other hours of the period. */
  restPerHour: number;
  /** launches over restPerHour; null when the ticker launched in no other hour. */
  times: number | null;
};

/** "$buffett " and "Buffett" are one ticker. Null for an empty one. */
export function ticker(symbol: string | null): string | null {
  const t = (symbol ?? "").trim().replace(/^\$+/, "").toUpperCase();
  return t || null;
}

/**
 * Every ticker-hour with at least `min` launches, sharpest first: a ticker
 * seen in no other hour leads, then by how many times its own hourly rate
 * the hour was. `from` and `to` bound the period the launches cover.
 */
export function surges(launches: Launched[], from: number, to: number, min = 15): Surge[] {
  const hours = Math.max(2, Math.ceil((to - from) / 3600));
  const byHour = new Map<string, { ticker: string; hour: number; launches: number; second: number }>();
  const totals = new Map<string, number>();
  for (const l of launches) {
    const t = ticker(l.symbol);
    if (!t) continue;
    const hour = Math.floor(l.launchedAt / 3600) * 3600;
    const key = `${t}\n${hour}`;
    const row = byHour.get(key) ?? { ticker: t, hour, launches: 0, second: 0 };
    row.launches++;
    if (l.second) row.second++;
    byHour.set(key, row);
    totals.set(t, (totals.get(t) ?? 0) + 1);
  }
  const out: Surge[] = [];
  for (const row of byHour.values()) {
    if (row.launches < min) continue;
    const rest = (totals.get(row.ticker) as number) - row.launches;
    const restPerHour = rest / (hours - 1);
    out.push({ ...row, rest, restPerHour, times: rest ? row.launches / restPerHour : null });
  }
  const rank = (s: Surge) => s.times ?? Number.POSITIVE_INFINITY;
  return out.sort((a, b) => rank(b) - rank(a) || b.launches - a.launches || b.hour - a.hour);
}
