// The CoinGecko allowance, watched: where this month's calls will end at the
// rate they are going, and whether the 5-minute reads can stay on.
//
// The rate is the calls made since the oldest reading of the last six hours,
// so it follows what the collector is doing now without taking one busy hour
// for the rest of the month: the key is shared, and 1,500 calls of testing
// in an hour once read as 780,000 by the month's end and stopped the fast
// reads (2026-12-05). With no reading to pair with (a first run, a long
// stop, a new month) it is the month's own average so far.

export const HIGH = 0.8; // projected share of the allowance past which fast reads stop
export const LOW = 0.6; // and under which they come back
const HOUR = 3_600_000;

export function reading({ used, limit }, prev, now) {
  const d = new Date(now);
  const monthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  const monthEnd = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  // Earlier readings, oldest first: the last one's own history, then itself.
  const past = prev ? [...(prev.past ?? []), { at: prev.at, used: prev.used }].filter((p) => now - Date.parse(p.at) <= 6 * HOUR && p.used <= used) : [];
  const base = past.find((p) => now - Date.parse(p.at) >= HOUR / 2);
  const perHour = base ? (used - base.used) / ((now - Date.parse(base.at)) / HOUR) : used / Math.max((now - monthStart) / HOUR, 1);
  const projected = Math.round(used + (perHour * (monthEnd - now)) / HOUR);
  const share = projected / limit;
  // Off stays off until there is clear room again: stopping the fast reads
  // lowers the rate, and that alone must not switch them back on.
  const fast = prev?.fast === false ? share < LOW : share <= HIGH;
  return { at: new Date(now).toISOString(), used, limit, perHour: Math.round(perHour), projected, fast, past };
}

export function say(u) {
  const n = (v) => v.toLocaleString("en-US");
  return `CoinGecko: ${n(u.used)} of ${n(u.limit)} calls used this month, ${n(u.perHour)} an hour, projected ${n(u.projected)} by the end of the month, 5-minute reads ${u.fast ? "on" : "off"}; read ${u.at}`;
}
