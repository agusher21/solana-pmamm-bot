# pm-AMM Markets Dashboard

Read-only dashboard for the pm-AMM prediction markets on **Solana devnet** —
built for the Solana "Perps and Prediction Markets" hackathon (main track
$50,000, submit deadline **9 Dec 2026 04:00 WIB**).

It lists the YES/NO markets created by the Telegram bot (plus every other
live market on the program) with live odds, expiry countdowns and recent
on-chain trades. **It never sends a transaction and holds no keypair.**

**Live:** https://dashboard-six-eta-t56cib1m9i.vercel.app
**Repo:** https://github.com/agusher21/solana-pmamm-bot

## Devnet-only guard

Hardcoded in `src/lib/constants.ts` — there is no mainnet value anywhere:

| Item | Value |
|---|---|
| RPC | `https://api.devnet.solana.com` |
| Program ID | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` |
| mUSDC mint | `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` |

The same program ID is also live on mainnet with real USDC — the mint + RPC
above are the only thing separating the two. Do not change them.

## Run locally

```bash
cd dashboard
npm install
npm run dev      # http://localhost:3000
npm run build    # production build check
npm start        # serve the production build
```

No environment variables or secrets are needed for read-only mode
(see `.env.example`).

## How it works

- `src/lib/solana.ts` (server-only) loads the CJS builds of `@pm-amm/sdk@0.2.0`
  and `@pm-amm/sdk/math` via `createRequire` — the SDK is CJS-only and a
  plain ESM import breaks on the `BN` named import from `@anchor-lang/core`.
  All chain reads go through `PmAmmClient.readOnly(...)` (no wallet).
- `GET /api/markets` — `fetchAllMarkets(443)` (the 443-byte filter skips
  old-layout accounts), odds computed with the reference app's proven
  `L_eff`-at-last-accrual price logic. Server-side 10 s cache so polling
  doesn't hammer the RPC.
- `GET /api/market/<pda>` — one market + recent trades/activity, parsed from
  its transaction history (instruction name from program logs, YES/NO side
  and average price from pre/post token balances).
- `GET /api/activity?markets=<pda,…>` — latest signature time for up to 20
  markets (the "Last trade" line on list cards).
- The home page polls `/api/markets` every 12 s (no on-chain notifications
  exist, so polling is the mechanism). Filters: Live / Ending < 24h /
  Resolved / Bot markets / All + search.
- Deep link to one market: `/?market=<marketPda>` or `/market/<marketPda>`.
  Resolved markets show a clear banner with the winning side.

## Bot markets

A market counts as a bot market when its on-chain `authority` is the bot
wallet (`BOT_WALLET` in `src/lib/constants.ts`) — this is the rule that
works in production. The file fallback still exists: when the Telegram bot
creates markets it writes them to `<project-root>/data/markets.json` (see
`data/markets.json.example` for the format — array of PDA strings or
objects with `marketPda`), and those PDAs are flagged too. The project-root
`data/` folder is gitignored, so the file never reaches Vercel; the
authority check is what keeps the "Bot markets" tab alive on the live
site. Those markets get a "Bot market" badge and their own filter tab.

## Deploy (Vercel) — LIVE ✅

Production deploy: **https://dashboard-six-eta-t56cib1m9i.vercel.app**
(deployed 3 Dec 2026 via the Vercel CLI from this folder; project `dashboard`,
Root Directory `dashboard`, framework Next.js, **no environment variables** —
read-only mode needs none).

`vercel.json` in this folder only pins the framework; the install/build
commands are the Next.js defaults. `package.json` pins `engines.node` to
`22.x` and overrides `uuid` to `11.0.0` — see note below.

> **Deploy note (3 Dec 2026):** the first production deploy served the
> homepage (HTTP 200) but `/api/markets` returned 500
> (`ERR_REQUIRE_ESM`: `rpc-websockets` CJS-requires `uuid@14`, which is
> ESM-only, and the Vercel serverless loader does not support
> `require(esm)`). Fix: npm `overrides` force `uuid@11.0.0` everywhere —
> uuid 11 still ships a CJS build (`dist/cjs`, `{"type":"commonjs"}`) and
> both consumers only use `v1`/`v4`, which are unchanged. Verified live
> after the fix: `GET /api/markets` → HTTP 200, `ok: true`, 4,371 markets.

## Files

| Path | What |
|---|---|
| `src/lib/constants.ts` | Devnet guard constants (RPC, program, mint) |
| `src/lib/solana.ts` | Server-only SDK access, price math, activity parsing |
| `src/lib/format.ts` | Display formatting helpers |
| `src/app/page.tsx` | Market list + polling + filters + `?market=` deep link |
| `src/app/market/[pda]/page.tsx` | Single-market page |
| `src/app/api/markets/route.ts` | Live feed API (cached 10 s) |
| `src/app/api/market/[pda]/route.ts` | Single market + recent trades API |
| `src/app/api/activity/route.ts` | Last-activity API for list cards |
| `src/components/market-card.tsx` | Market card (odds bar, countdown, last trade) |
| `src/components/market-detail.tsx` | Single-market detail (odds, info, trades) |
| `verify.log` | Local verification log (build + live devnet check) |
