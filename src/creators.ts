// Who is named as creator of each pump.fun launch, read from Solana itself:
// CoinGecko says which coins launched, the chain says whose they are.
//
// A pump.fun coin's launch pool is its bonding curve account, and that
// account stores a creator wallet. It is the wallet the launcher named in
// the create instruction, which is not always the wallet that signed and
// paid for the launch: of 8 coins traced to their first transaction on
// 2026-12-04, 3 named the signer and 5 named another wallet. So the board
// says "names", never "launched by". Other launchpads keep this elsewhere
// and are not read.
//
// One getMultipleAccounts call reads 100 coins, on any Solana RPC.

import type { DatabaseSync } from "node:sqlite";

export const PUMP_PROGRAM = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
/** What an unset creator reads as: 32 zero bytes. */
export const NO_CREATOR = "11111111111111111111111111111111";
/** The curve account: an 8-byte tag, five u64 reserves, one flag, then the creator's 32 bytes. */
const CREATOR_AT = 8 + 5 * 8 + 1;
const BATCH = 100;

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = "";
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = `1${out}`;
  }
  return out;
}

/** The creator stored in a bonding curve account's data, or null when the data is too short to hold one. */
export function creatorOf(data: Uint8Array): string | null {
  if (data.length < CREATOR_AT + 32) return null;
  return base58(data.subarray(CREATOR_AT, CREATOR_AT + 32));
}

export type Account = { owner: string; data: [string, string] } | null;
/** Reads accounts by address, in the order asked. */
export type ReadAccounts = (addresses: string[]) => Promise<Account[]>;

/** The RPC from the environment: SOLANA_RPC_URL, or Helius from HELIUS_API_KEY. Null when neither is set. */
export function rpcFromEnv(env: Record<string, string | undefined> = process.env): ReadAccounts | null {
  const url = env.SOLANA_RPC_URL || (env.HELIUS_API_KEY ? `https://mainnet.helius-rpc.com/?api-key=${env.HELIUS_API_KEY}` : null);
  if (!url) return null;
  return async (addresses) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getMultipleAccounts", params: [addresses, { encoding: "base64" }] }),
      signal: AbortSignal.timeout(20_000),
    });
    // The URL carries the key, so no error here ever quotes it.
    if (!res.ok) throw new Error(`Solana RPC answered ${res.status}`);
    const body = (await res.json()) as { result?: { value: Account[] }; error?: { message?: string } };
    if (!body.result) throw new Error(`Solana RPC error: ${body.error?.message ?? "no result"}`);
    return body.result.value;
  };
}

/**
 * Reads the creator of pump.fun launches that have none stored yet, newest
 * first, up to `maxCalls` calls. A coin whose account is gone or is not
 * pump.fun's is stored with no creator, so it is not asked for again.
 * Returns how many coins were read.
 */
export async function readCreators(db: DatabaseSync, read: ReadAccounts, opts: { maxCalls?: number; now?: number } = {}): Promise<number> {
  const maxCalls = opts.maxCalls ?? 300;
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const todo = db
    .prepare(
      `SELECT l.token, l.curve_pool pool FROM launches l
       WHERE l.launchpad = 'pump-fun' AND NOT EXISTS (SELECT 1 FROM creators c WHERE c.token = l.token)
       ORDER BY l.launched_at DESC LIMIT ?`,
    )
    .all(maxCalls * BATCH) as unknown as Array<{ token: string; pool: string }>;
  const put = db.prepare("INSERT OR REPLACE INTO creators (token, creator, read_at) VALUES (?,?,?)");
  let done = 0;
  for (let i = 0; i < todo.length; i += BATCH) {
    const chunk = todo.slice(i, i + BATCH);
    const accounts = await read(chunk.map((c) => c.pool));
    db.exec("BEGIN");
    chunk.forEach((c, k) => {
      const a = accounts[k];
      const creator = a && a.owner === PUMP_PROGRAM ? creatorOf(Buffer.from(a.data[0], "base64")) : null;
      put.run(c.token, creator, now);
    });
    db.exec("COMMIT");
    done += chunk.length;
  }
  return done;
}

export type Named = {
  /** The swarm's pump.fun coins whose creator was read. */
  coins: number;
  /** Distinct creator wallets those coins name. */
  wallets: number;
  /** How many of them name no creator. */
  none: number;
  /** The wallets named most, most first: at most three, and only those named on more than one coin. */
  most: Array<{ wallet: string; coins: number }>;
};

/** Sums up the creators of one set of coins. Null when none of them has been read. */
export function named(creators: Array<string | null>): Named | null {
  const read = creators.filter((c): c is string => c !== null);
  if (!read.length) return null;
  const by = new Map<string, number>();
  let none = 0;
  for (const c of read) {
    if (c === NO_CREATOR) none++;
    else by.set(c, (by.get(c) ?? 0) + 1);
  }
  const most = [...by]
    .filter(([, n]) => n > 1)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([wallet, coins]) => ({ wallet, coins }));
  return { coins: read.length, wallets: by.size, none, most };
}
