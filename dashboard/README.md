# pm-AMM Markets Dashboard

Read-only dashboard for the pm-AMM prediction markets on **Solana devnet** —
built for the Solana "Perps and Prediction Markets" hackathon (main track
$50,000, submit deadline **9 Dec 2026 04:00 WIB**).

It lists the YES/NO markets created by the Telegram bot (plus every other
live market on the program) with live odds, expiry countdowns and recent
on-chain trades. **It never sends a transaction and holds no keypair.**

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

When the Telegram bot creates markets it should write them to
`<project-root>/data/markets.json` (see `data/markets.json.example` for the
format — array of PDA strings or objects with `marketPda`). Those markets get
a "Bot market" badge and their own filter tab. Until that file exists the
dashboard simply shows all live program markets.

## Deploy (Vercel) — NOT done yet

1. Push the repo (dashboard lives in `dashboard/` at the project root).
2. In Vercel: **Add New Project → import the repo → Root Directory:
   `dashboard`** (framework preset auto-detects **Next.js**).
3. No environment variables are needed for read-only mode.
4. Deploy. `vercel.json` in this folder only pins the framework; the
   install/build commands are the Next.js defaults.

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
