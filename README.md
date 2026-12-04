# Surge board

Which tickers are flooding Solana's launchpads right now: one name launched many times inside an hour, measured against its own rate over the rest of the period. Every launch is counted, dead ones included, and no price is shown, because a price on a bonding curve is one buy's print.

Status: foundation. Built from 1 December 2026 for the Long Tail hackathon.

## Setup

Needs Node 24 or later. There is nothing to install.

1. Copy `.env.example` to `.env` and add a CoinGecko API key (Analyst plan or above).
2. Run the tests: `npm test`
3. Collect launches with `node --env-file=.env collector/collect.mjs`, then print the surges with `node src/surges.ts`.

## How CoinGecko API is used

To be written against the finished build. The one endpoint the board calls is the onchain pools megafilter, from `collector/collect.mjs`.

## How Solana is used

To be written against the finished build.

## Screenshots

To be added.

Data provided by [CoinGecko](https://www.coingecko.com/en/api).
