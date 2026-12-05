import assert from "node:assert/strict";
import { test } from "node:test";
import { build, launchesOf } from "../src/board.ts";
import { type Account, NO_CREATOR, PUMP_PROGRAM, base58, creatorOf, named, readCreators, rpcFromEnv } from "../src/creators.ts";
import { open } from "../src/db.ts";

const HOUR = 3600;
const T0 = 500_000 * HOUR;
const wallet = (n: number) => base58(new Uint8Array(32).fill(n));
/** A bonding curve account as the chain returns it, naming `creator` (a fill byte; 0 names nobody). */
const curve = (creator: number, owner = PUMP_PROGRAM): Account => {
  const data = Buffer.alloc(206);
  data.fill(creator, 49, 81);
  return { owner, data: [data.toString("base64"), "base64"] };
};

test("base58 writes zero bytes as ones, and an unset creator reads as the all-ones address", () => {
  assert.equal(base58(new Uint8Array(32)), NO_CREATOR);
  assert.equal(base58(new Uint8Array([0, 0, 1])), "112");
  assert.equal(creatorOf(new Uint8Array(80)), null);
  assert.equal(creatorOf(Buffer.from((curve(7) as { data: [string, string] }).data[0], "base64")), wallet(7));
});

test("the RPC comes from SOLANA_RPC_URL or a Helius key, and is absent without either", () => {
  assert.equal(rpcFromEnv({}), null);
  assert.equal(typeof rpcFromEnv({ SOLANA_RPC_URL: "http://rpc.test" }), "function");
  assert.equal(typeof rpcFromEnv({ HELIUS_API_KEY: "k" }), "function");
});

function seeded() {
  const db = open(":memory:");
  const ins = db.prepare("INSERT INTO launches (token, name, symbol, launchpad, launched_at, curve_pool) VALUES (?,?,?,?,?,?)");
  // 20 pump.fun coins and 2 on another launchpad, all BUFF in one hour; one stray an hour before, so the hour has one behind it to be judged against.
  for (let i = 0; i < 20; i++) ins.run(`t${i}`, "Buff", "BUFF", "pump-fun", T0 + HOUR + i, `p${i}`);
  for (let i = 20; i < 22; i++) ins.run(`t${i}`, "Buff", "BUFF", "meteora-dbc", T0 + HOUR + i, `p${i}`);
  ins.run("stray", "Other", "OTHER", "pump-fun", T0, "pstray");
  return db;
}

test("creators are read once, a hundred accounts a call, newest first, and only for pump.fun", async () => {
  const db = seeded();
  const asked: string[][] = [];
  const read = async (addresses: string[]) => {
    asked.push(addresses);
    // p0 to p9 name wallet 1, p10 to p14 name wallet 2, p15 names nobody, p16 is gone, p17 is not pump.fun's, the rest name themselves.
    return addresses.map((a): Account => {
      const n = a === "pstray" ? 99 : Number(a.slice(1));
      if (n < 10) return curve(1);
      if (n < 15) return curve(2);
      if (n === 15) return curve(0);
      if (n === 16) return null;
      if (n === 17) return curve(3, "SomeOtherProgram");
      return curve(n);
    });
  };
  assert.equal(await readCreators(db, read, { now: 5 }), 21);
  assert.equal(asked.length, 1);
  assert.equal(asked[0][0], "p19");
  assert.equal(asked[0].includes("p20"), false);
  assert.equal(await readCreators(db, read), 0);
  assert.equal(asked.length, 1);

  const b = build(db, { min: 15, minHistoryHours: 1 });
  assert.ok(b);
  assert.deepEqual(b.biggest[0].creators, {
    coins: 18,
    wallets: 4,
    none: 1,
    most: [
      { wallet: wallet(1), coins: 10 },
      { wallet: wallet(2), coins: 5 },
    ],
  });
  const rows = launchesOf(db, "BUFF", T0 + HOUR);
  assert.equal(rows[0].creator, wallet(1));
  assert.equal(rows[15].creator, null);
  assert.equal(rows[16].creator, null);
  assert.equal(rows[21].creator, null);
});

test("a surge whose coins were never read has no creator count", () => {
  assert.equal(build(seeded(), { min: 15, minHistoryHours: 1 })?.biggest[0].creators, null);
  assert.equal(named([null, null]), null);
});

test("a read that stops only asks for a call's worth at a time", async () => {
  const db = seeded();
  let calls = 0;
  await readCreators(db, async (a) => {
    calls++;
    return a.map(() => curve(1));
  }, { maxCalls: 1 });
  assert.equal(calls, 1);
});
