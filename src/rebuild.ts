// One rebuild of the board, run on a worker thread: reading every collected
// file and deriving the launches takes seconds (half a minute on a small
// host), and on the server's own thread every request would wait for it.
import { parentPort } from "node:worker_threads";
import { build, replay } from "./board.ts";
import { deriveLaunches, loadPools, open } from "./db.ts";

const db = open();
loadPools(db);
// In one transaction, so the server's reads never find the launches half rebuilt.
db.exec("BEGIN");
try {
  deriveLaunches(db);
  db.exec("COMMIT");
} catch (e) {
  db.exec("ROLLBACK");
  throw e;
}
const board = build(db);
const builtAt = Math.floor(Date.now() / 1000);
parentPort?.postMessage({
  ready: board !== null,
  boardJson: JSON.stringify({ builtAt, board }),
  replayJson: JSON.stringify({ replay: replay(db) }),
  launches: board?.launches ?? 0,
  surges: board?.latest.length ?? 0,
});
db.close();
