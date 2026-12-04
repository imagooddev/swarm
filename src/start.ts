// The hosted entry: the board's server and the collector in one process
// tree, because they share one data folder and a host gives a volume to one
// machine. The collector is a child that is started again if it stops; the
// server runs here. Locally the two are still run on their own.
// Run: node src/start.ts   (COLLECT=off serves the board without collecting)
import { spawn } from "node:child_process";
import { join } from "node:path";

const RESTART_MS = 30_000;
let stopping = false;
let child: ReturnType<typeof spawn> | null = null;

function collect() {
  child = spawn(process.execPath, [join(import.meta.dirname, "..", "collector", "collect.mjs")], { stdio: "inherit" });
  child.on("exit", (code, signal) => {
    child = null;
    if (stopping) return;
    console.error(`collector stopped (${signal ?? code}), starting it again in ${RESTART_MS / 1000} s`);
    setTimeout(collect, RESTART_MS).unref();
  });
}

if (process.env.COLLECT !== "off") collect();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    stopping = true;
    child?.kill(signal);
  });
}

await import("./server.ts");
