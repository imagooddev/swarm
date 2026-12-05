// Prints the swarms in the collected launches. No network.
// Run: node src/swarms.ts [minimum launches in the hour, default 15]
import { deriveLaunches, loadPools, open } from "./db.ts";
import { type Launched, swarms } from "./swarm.ts";

const min = Number(process.argv[2] ?? 15);
const db = open();
loadPools(db);
const total = deriveLaunches(db);
const span = db.prepare("SELECT MIN(launched_at) a, MAX(launched_at) b FROM launches").get() as { a: number; b: number };
const iso = (t: number) => new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ");
console.log(`${total} launches from ${iso(span.a)} to ${iso(span.b)} UTC`);

console.log("\nby launchpad: launches, graduated, graduated within 60s of launch");
for (const r of db
  .prepare(
    `SELECT launchpad, COUNT(*) n, SUM(grad_pool IS NOT NULL) second,
            SUM(grad_pool IS NOT NULL AND grad_at - launched_at <= 60) instant
     FROM launches GROUP BY 1 ORDER BY 2 DESC`,
  )
  .all() as Array<{ launchpad: string; n: number; second: number; instant: number }>) {
  console.log(`  ${r.launchpad.padEnd(18)} ${String(r.n).padStart(7)} ${String(r.second).padStart(6)} ${String(r.instant).padStart(6)}`);
}

const rows = db.prepare("SELECT symbol, launched_at launchedAt, grad_pool IS NOT NULL second FROM launches").all() as unknown as Array<{ symbol: string | null; launchedAt: number; second: number }>;
const launched: Launched[] = rows.map((r) => ({ symbol: r.symbol, launchedAt: r.launchedAt, second: Boolean(r.second) }));
const found = swarms(launched, span.a, { min });
console.log(`\n${found.length} swarms: a ticker launched ${min} or more times in one hour (UTC), sharpest first`);
for (const s of found.slice(0, 40)) {
  const against = s.times === null ? `and not once in the ${Math.round(s.baseHours)} hours before` : `against ${s.restPerHour.toFixed(2)} an hour over the ${Math.round(s.baseHours)} hours before (${Math.round(s.times)} times)`;
  console.log(`  ${iso(s.hour)}  ${s.ticker.slice(0, 16).padEnd(16)} ${String(s.launches).padStart(4)} launches, ${String(s.second).padStart(3)} graduated, ${against}`);
}
