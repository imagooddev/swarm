# Swarm

Which narratives are flooding Solana's launchpads right now.

When something catches attention, the same ticker gets launched dozens of times inside an hour: sometimes by a crowd, sometimes by one wallet. Swarm counts every launch on eight Solana launchpads, finds the hours where one ticker ran far above its own usual rate, and shows who is behind them.

Live: https://swarm.fly.dev

![The live view: every name launched in the last 60 minutes as a bubble, swarms in orange](docs/live.png)

Built from 1 December 2026 for the Long Tail hackathon (CoinGecko API x Superteam), Analytics track.

## What it shows

- **Live.** The last 60 minutes of launches, one bubble per name, sized by how many coins launched under it. Orange is a swarm. Read from CoinGecko every 5 minutes.
- **This hour and Running total.** The same view played back hour by hour over the last 7 days, with a scrubber.
- **Latest swarms and Biggest swarms.** Each swarm with its count, how many times its own usual rate it was, how many of its coins graduated, and how many creator wallets are behind it. Open a row for every coin in it, each with its full address.
- **A link to any swarm.** Every swarm has its own address (`/swarm?t=TICKER&h=HOUR`) that opens the board on that hour's record, with a title and a picture of the hour, minute by minute, for wherever the link is posted. It keeps working after the swarm has left the board.
- **Every launch, hour by hour.** The whole launch count, so a swarm can be read against how busy the hour was.
- **By launchpad.** Launches, the share that graduated, and the share that graduated within 60 seconds of launch.

![Latest swarms, with the count, the times-usual figure and the creator wallets](docs/swarms.png)

![By launchpad: launches, graduated, and graduated within 60 seconds](docs/launchpads.png)

On 5 December 2026 at 06:46 UTC the hosted board had counted 189,790 launches since 30 November 22:23 UTC.

## How it is counted

- **A launch** is a token's first pool on a launchpad: pump.fun, Meteora DBC, StonkFun, Raydium LaunchLab, LetsBonk, Bags, Moonshot or Moonit.
- **A swarm** is one ticker launched 15 or more times in one hour (UTC), and at least 5 times its own hourly average over the 7 days before. A name that is launched steadily all day is left out. `$buffett` and `Buffett` are one ticker.
- **Only the days before count.** A swarm's figures are settled when its hour ends and do not move afterwards, so a link to it says the same thing next week. An hour with fewer than 12 hours collected behind it is not judged.
- **The board shows the last 7 days.** Older launches stay stored: they are what newer swarms are measured against, and what an old link opens.
- **Graduated** means the coin has a pool on an exchange outside the launchpads, created after its launch. Each launchpad sets its own curve, so the rates are not like for like between them.
- **Creator wallets** are read from Solana (below).

Dead coins are counted like the rest. No price is shown anywhere, because a price on a launch curve is whatever the last buy printed. Names that are slurs are shown with their vowels starred.

The swarm rule is 94 lines with no model in it: `src/swarm.ts`. Seven days was chosen on the data: on 83 hours of launches (5 December 2026) a 1-day window let a long swarm become its own "usual" and dropped its later hours, while 3 days found the same swarms as the whole period.

## How CoinGecko API is used

Every launch on the board comes from one CoinGecko endpoint, the onchain pools megafilter (`/onchain/pools/megafilter`, Analyst plan or above), called from `collector/collect.mjs`:

```
networks=solana
sort=pool_created_at_desc
pool_created_hour_min=N
pool_created_hour_max=N+1
include=base_token
page=1..
```

- **Why the megafilter.** It pages through a whole hour of new pools on every Solana exchange at once (about 2,000 pools an hour), which is what counting every launch needs. The `new_pools` endpoint only holds the latest few hundred.
- **Hourly read.** Every 55 minutes the collector reads the pools created between one and two hours ago, newest first, to the last page: 75 to 81 calls.
- **5-minute read.** In between, it reads the newest hour from the top only as far as the first page with nothing new on it. This is what keeps the live view minutes old.
- **Why it runs all the time.** A dead pool drops out of the listing within days. Measured on 4 December 2026: about 2,000 pools were listed for an hour up to 3 days old, 510 for an hour 7 days old, 21 for an hour 30 days old. A launch that is not stored while it is listed cannot be counted later, so after a stop the collector first reads every hour it missed.
- **What is kept from each pool.** Address, creation time, exchange, the base token's address, name and symbol (from `include=base_token`), and the price, value, liquidity, volume and trade counts as they stood when it was seen. The board itself uses the first six: the launch is the creation time of a token's first pool on a launchpad, and graduation is a later pool of the same token on another exchange.
- **Staying inside the allowance.** Once a cycle the collector reads its own usage from `/key` and projects the month's total. If that passes 80% of the allowance the 5-minute reads stop and the hourly reads carry on alone, coming back under 60% (`collector/usage.mjs`). The figure is on `/healthz`.

Powered by [CoinGecko API](https://www.coingecko.com/en/api/).

## How Solana is used

CoinGecko says which coins launched. Solana says whose they are.

A pump.fun coin's launch pool is its bonding curve account, and that account stores a creator wallet. The board reads those accounts straight from a Solana RPC with `getMultipleAccounts`, 100 coins a call, and decodes the creator from the account data (`src/creators.ts`). No indexer is involved, and any Solana RPC works.

That turns a count into a finding. A swarm of 31 launches reads very differently when all 31 name one creator wallet than when they name 25.

The stored creator is the wallet the launcher named in the create instruction, which is not always the wallet that signed and paid: of 8 coins traced to their first transaction on 4 December 2026, 3 named the signer and 5 named another wallet. So the board says a coin "names" a wallet and never "launched by". Other launchpads keep this elsewhere and are not read.

## Run it

Needs Node 24 or later. There are no packages to install.

The quickest look is the hosted board at https://swarm.fly.dev. No launch data ships with this repo: it is CoinGecko's, and their API terms do not allow republishing it, so a local board collects its own.

1. Copy `.env.example` to `.env` and add a CoinGecko API key (Analyst plan or above). Add `SOLANA_RPC_URL` or `HELIUS_API_KEY` for the creator wallets; without either the board runs with none.
2. Start the collector and the board together:

```bash
node --env-file=.env src/start.ts
```

Then open http://localhost:8787. The live view fills within minutes, and swarms appear once 12 hours are in, because a swarm is measured against what the name did before. `COLLECT=off` serves what is already in `data/` without collecting, and `DATA_DIR` points the board at another folder.

**Tests:**

```bash
npm test
```

## How it is built

- `collector/collect.mjs` writes each pool once to `data/pools-YYYY-MM-DD.jsonl`.
- `src/db.ts` loads those files into SQLite (`node:sqlite`) and derives the launches.
- `src/swarm.ts` finds the swarms, `src/board.ts` builds the board, the replay, the live view and the record of one swarm.
- `src/share.ts` writes the title and description a posted link shows, and `src/png.ts` draws its picture straight into a PNG, block letters included, with no font file and no image library.
- `src/creators.ts` reads the creator wallets from Solana.
- `src/server.ts` serves the page, the link pictures (`/og.png`) and four JSON routes (`/api/board`, `/api/live`, `/api/replay`, `/api/swarm`), rebuilding on a worker thread every 2 minutes.
- `web/` is plain HTML, CSS and JavaScript, with the bubbles drawn on a canvas.

Node runs the TypeScript as it is, so there is no build step and no dependency to audit. The hosted board is one small machine on Fly.io with a volume (`Dockerfile`, `fly.toml`).

## Licence

MIT, see `LICENSE`. That covers the code. The launch data the board collects is CoinGecko's and is not part of this repo.
