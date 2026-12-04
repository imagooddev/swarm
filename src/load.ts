// Run: node src/load.ts   Loads the collector's files and rebuilds launches.
import { deriveLaunches, loadPools, open } from "./db.ts";

const db = open();
const added = loadPools(db);
const launches = deriveLaunches(db);
const pools = (db.prepare("SELECT COUNT(*) n FROM pools").get() as { n: number }).n;
console.log(`pools ${pools} (${added} new), launches ${launches}`);
for (const r of db
  .prepare("SELECT launchpad, COUNT(*) n, SUM(grad_pool IS NOT NULL) graduated FROM launches GROUP BY 1 ORDER BY 2 DESC")
  .all()) console.log(r);
