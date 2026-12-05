// The board on the sample in sample/: twelve hours of Solana launches as the
// collector stored them (2026-12-03, 00:00 to 12:00 UTC), so the board can be
// seen with no API key and nothing collected. The sample is unpacked into
// data-sample/ once, and the server reads that folder instead of data/.
// Run: npm run sample   (PORT sets the port, 8787 by default)
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const root = join(import.meta.dirname, "..");
const out = join(root, "data-sample");
mkdirSync(out, { recursive: true });
for (const f of readdirSync(join(root, "sample")).filter((n) => n.endsWith(".jsonl.gz"))) {
  const to = join(out, f.slice(0, -3));
  if (!existsSync(to)) writeFileSync(to, gunzipSync(readFileSync(join(root, "sample", f))));
}
process.env.DATA_DIR = out;
await import("./server.ts");
