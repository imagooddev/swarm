// One rebuild of the board, run on a worker thread, so no request waits for
// it. Only what the collector wrote since the last one is read, and only the
// tokens that gained a pool are derived again; the first rebuild on a new
// store does everything and took half a minute on a small host.
import { parentPort } from "node:worker_threads";
import { build, live, replay } from "./board.ts";
import { readCreators, rpcFromEnv } from "./creators.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR, deriveFresh, loadPools, open } from "./db.ts";

/** When the collector last finished a read that worked, from its own log; null when it has none. */
function lastRead(): number | null {
  try {
    const lines = readFileSync(join(DATA_DIR, "sweeps.jsonl"), "utf8").trimEnd().split("\n");
    for (let i = lines.length - 1; i >= 0 && i > lines.length - 20; i--) {
      const s = JSON.parse(lines[i]) as { at?: string; ok?: boolean };
      const at = s.ok && s.at ? Date.parse(s.at) : NaN;
      if (Number.isFinite(at)) return Math.floor(at / 1000);
    }
  } catch {}
  return null;
}

const db = open();
loadPools(db);
// In one transaction, so the server's reads never find the launches half rebuilt.
db.exec("BEGIN");
try {
  deriveFresh(db);
  db.exec("COMMIT");
} catch (e) {
  db.exec("ROLLBACK");
  throw e;
}
// Creators come from Solana, a few thousand coins a rebuild until every launch has been read.
// Without an RPC in the environment, or when it fails, the board is built without them.
const rpc = rpcFromEnv();
let creatorsRead = 0;
if (rpc) {
  try {
    creatorsRead = await readCreators(db, rpc);
  } catch (e) {
    console.error("creators not read:", e instanceof Error ? e.message : e);
  }
}
const board = build(db);
const builtAt = Math.floor(Date.now() / 1000);
parentPort?.postMessage({
  ready: board !== null,
  boardJson: JSON.stringify({ builtAt, board }),
  replayJson: JSON.stringify({ replay: replay(db) }),
  liveJson: JSON.stringify({ builtAt, readAt: lastRead(), live: live(db) }),
  launches: board?.launches ?? 0,
  swarms: board?.latest.length ?? 0,
  creatorsRead,
});
db.close();
