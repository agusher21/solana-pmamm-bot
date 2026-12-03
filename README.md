# solana-pmamm-bot

A Telegram bot for YES/NO prediction markets on **pm-AMM**, running on **Solana devnet** — built for the Solana **"Perps and Prediction Markets"** hackathon ([main track, $50,000](https://hackathons.solana.com/hackathons/perps-and-prediction-markets); submissions close **9 Dec 2026, 04:00 WIB**).

Users open markets, trade YES/NO positions, and check their positions from Telegram, while a read-only web dashboard shows live odds and recent on-chain trades.

- **Live dashboard:** https://dashboard-six-eta-t56cib1m9i.vercel.app
- **Repo:** https://github.com/agusher21/solana-pmamm-bot

> **DEVNET ONLY.** This project uses mock USDC (mUSDC) on Solana devnet. No real funds, no mainnet. The pm-AMM program ID is the **same on mainnet** (with real USDC) — the devnet RPC + mUSDC mint are the only thing separating the two. Never point this bot at mainnet, and never use a mainnet keypair here.

## Features

### Telegram bot (`src/bot`, grammy)

| Command | What it does |
|---|---|
| `/start`, `/help` | Intro + command list |
| `/market` | Create a new YES/NO market (guided flow, `/batal` to cancel) |
| `/trade` | Buy YES or NO shares in a market |
| `/positions` | Show your open positions |
| `/saldo` | Show the bot wallet's devnet mUSDC / SOL balance |
| `/resolve` | Resolve a market you created (admin-only — see below) |

Market resolution is **admin-only**: only the keypair that created a market can resolve it on-chain (`market.authority == signer`), so markets created by the bot are resolved by the bot.

### Dashboard (`dashboard/`, Next.js, read-only)

- Live list of all pm-AMM markets on devnet with odds, expiry countdowns and last-trade times (polls `/api/markets` every 12 s).
- Single-market pages with recent on-chain trades, parsed from transaction history.
- Filters: Live / Ending < 24h / Resolved / Bot markets / All + search; deep links `/?market=<pda>` and `/market/<pda>`.
- **It never sends a transaction and holds no keypair.**

## Architecture

```
solana-pmamm-bot/
├── src/
│   ├── index.ts        # Entry point — exits cleanly if BOT_TOKEN is missing
│   ├── bot/            # grammy bot (commands above)
│   └── amm/            # pm-AMM integration: @pm-amm/sdk@0.2.0 via a CJS
│                       # bridge (src/amm/pmamm.cjs), quotes, market store
├── dashboard/          # Standalone Next.js dashboard (read-only)
│                       # — deployable on its own, Root Directory: dashboard
├── scripts/            # Faucet claim + unsigned-instruction verification
├── test/               # tsx --test (15 tests)
└── INTEGRATION_SPEC.md # Verified devnet research (RPC, program, faucet,
                        #   known blockers) — see also research/ (not shipped)
```

- **Bot:** TypeScript + [grammy](https://grammy.dev) + `@pm-amm/sdk@0.2.0` + `@solana/web3.js`. The SDK is CJS-only, so it is loaded through a small CJS bridge (`src/amm/pmamm.cjs`); all chain reads go through `PmAmmClient.readOnly(...)` unless a trade needs signing.
- **Dashboard:** Next.js 15 + React 19, server-side only. Same SDK via `createRequire`; odds use the reference app's proven `L_eff`-at-last-accrual price logic; server-side 10 s cache on the market scan.
- **Devnet guard:** RPC, program ID and mint are hardcoded to devnet in `src/amm/constants.ts` and `dashboard/src/lib/constants.ts`, and `assertDevnet()` refuses to start the bot on any other network.

| Item | Value |
|---|---|
| RPC | `https://api.devnet.solana.com` |
| Program ID | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` |
| mUSDC mint | `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` |

## Run it

### Bot

```bash
npm install
cp .env.example .env   # fill in BOT_TOKEN (from @BotFather), WALLET_PATH,
                       # PM_AMM_PROGRAM_ID — never commit .env
npm run dev            # tsx watch src/index.ts
```

Build & test:

```bash
npm run build          # tsc -> dist/
npm start              # node dist/index.js
npm test               # tsx --test test/  (15 tests)
```

The bot only starts when `BOT_TOKEN` is set. Without `WALLET_PATH` it can still read markets and balances, but `/market`, `/trade` and `/resolve` cannot sign. Get devnet mUSDC from the pm-AMM faucet (`POST https://pm-amm-devnet.vercel.app/api/faucet`, 1,000 mUSDC/claim) — see `scripts/claim-faucet.cjs` and `INTEGRATION_SPEC.md` §2.

### Dashboard

```bash
cd dashboard
npm install
npm run dev      # http://localhost:3000
npm run build    # production build check
npm start        # serve the production build
```

No environment variables or secrets are needed (read-only mode).

## Current status (3 Dec 2026)

- **Bot: done.** Commands `/market`, `/trade`, `/positions`, `/resolve`, `/saldo` implemented; `npx tsc --noEmit` + `npm test` pass (15/15); all four unsigned instructions verified to build (`scripts/verify-instructions.cjs`).
- **Dashboard: done.** Production build passes; live devnet feed verified (`GET /api/markets` returns live markets, single-market + activity endpoints HTTP 200 — see `dashboard/verify.log`).
- **Not yet live:** the bot has never connected to Telegram and no transaction has ever been sent. The bot wallet holds 0 devnet SOL and the public SOL drip / faucet is currently down, so the full create → trade → resolve cycle is still waiting on devnet SOL. Nothing here claims otherwise.

## Limitations

- **Devnet only** — no mainnet, no real funds, mock USDC only.
- **Resolution is admin-only** — only a market's creator can resolve it.
- **Live cycle test pending** — blocked on devnet SOL (see status above).

## Links

- **Live dashboard:** https://dashboard-six-eta-t56cib1m9i.vercel.app
- **Repo:** https://github.com/agusher21/solana-pmamm-bot
- Hackathon: https://hackathons.solana.com/hackathons/perps-and-prediction-markets
- pm-AMM reference app (devnet): https://pm-amm-devnet.vercel.app
- pm-AMM SDK: `@pm-amm/sdk@0.2.0` on npm
