// The CoinGecko allowance, watched: where this month's calls will end at the
// rate they are going, and whether the 5-minute reads can stay on.
//
// The rate is the calls made between two readings an hour or so apart, so it
// follows what the collector is doing now. With no such pair (a first run, a
// long stop, a new month) it is the month's own average so far.

export const HIGH = 0.8; // projected share of the allowance past which fast reads stop
export const LOW = 0.6; // and under which they come back
const HOUR = 3_600_000;

export function reading({ used, limit }, prev, now) {
  const d = new Date(now);
  const monthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  const monthEnd = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  const since = prev ? now - Date.parse(prev.at) : 0;
  const paired = prev && used >= prev.used && since >= HOUR / 2 && since <= 6 * HOUR;
  const perHour = paired ? (used - prev.used) / (since / HOUR) : used / Math.max((now - monthStart) / HOUR, 1);
  const projected = Math.round(used + (perHour * (monthEnd - now)) / HOUR);
  const share = projected / limit;
  // Off stays off until there is clear room again: stopping the fast reads
  // lowers the rate, and that alone must not switch them back on.
  const fast = prev?.fast === false ? share < LOW : share <= HIGH;
  return { at: new Date(now).toISOString(), used, limit, perHour: Math.round(perHour), projected, fast };
}

export function say(u) {
  const n = (v) => v.toLocaleString("en-US");
  return `CoinGecko: ${n(u.used)} of ${n(u.limit)} calls used this month, ${n(u.perHour)} an hour, projected ${n(u.projected)} by the end of the month, 5-minute reads ${u.fast ? "on" : "off"}; read ${u.at}`;
}
