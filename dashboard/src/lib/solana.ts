/**
 * Server-only Solana access for the dashboard.
 *
 * The pm-AMM SDK (@pm-amm/sdk@0.2.0) ships a CJS build and depends on
 * @anchor-lang/core (also CJS). Importing it as ESM breaks on the `BN`
 * named import, so this module loads the CJS builds explicitly via
 * createRequire and never touches ESM `import` for the SDK.
 *
 * READ-ONLY: only PmAmmClient.readOnly() is used — no keypair, no signer,
 * no transaction is ever built or sent from this dashboard.
 */
import { createRequire } from "module";
import { readFileSync, existsSync } from "fs";
import { join } from "path";
import {
  MARKET_ACCOUNT_SIZE,
  MUSDC_MINT,
  PROGRAM_ID,
  RPC_URL,
  BOT_WALLET,
} from "./constants";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const require = createRequire(import.meta.url);
// All three are CJS packages; a single require() keeps exactly one copy of
// @solana/web3.js in play (two copies break `instanceof PublicKey`).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { Connection, PublicKey }: any = require("@solana/web3.js");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { PmAmmClient, decodeName, deriveYesMint }: any = require("@pm-amm/sdk");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { i80f48ToNumber, priceFromReserves }: any = require("@pm-amm/sdk/math");

export type MarketStatus = "live" | "expired" | "resolved";

export interface MarketView {
  publicKey: string;
  marketId: number;
  name: string;
  authority: string;
  startTs: number;
  endTs: number;
  resolved: boolean;
  /** "yes" | "no" once resolved, else null. */
  winningSide: "yes" | "no" | null;
  /** YES price 0..1 (probability). NO = 1 - yes. */
  priceYes: number;
  priceNo: number;
  /** Pool size in mUSDC (human units, 6 decimals). */
  tvlUsdc: number;
  reserveYesUsdc: number;
  reserveNoUsdc: number;
  status: MarketStatus;
  /** True when this market is in the bot's data/markets.json list OR its
   *  on-chain authority is the bot wallet (BOT_WALLET) — the authority
   *  check is what makes the flag work in production, where the JSON
   *  file is never deployed. */
  isBotMarket: boolean;
}

export interface TradeEvent {
  signature: string;
  time: number;
  /** e.g. "BUY YES", "SELL NO", "LP DEPOSIT", "RESOLVED". */
  type: string;
  side?: "YES" | "NO";
  /** Executed average price, e.g. "82%". */
  prob?: string;
  wallet: string;
}

const connection = new Connection(RPC_URL, "confirmed");
const client = PmAmmClient.readOnly(
  connection,
  new PublicKey(PROGRAM_ID),
  new PublicKey(MUSDC_MINT),
);

const bnToNum = (bn: { toString(): string }): number => Number(BigInt(bn.toString()));

/**
 * Price logic copied from the reference app's use-markets.ts (proven):
 * reserves are frozen between accruals, so the price must use L_eff at the
 * last accrual timestamp, not L_eff(now) — otherwise the displayed odds
 * drift mechanically as expiry approaches.
 */
function toMarketView(
  publicKey: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  m: any,
  botMarkets: Set<string>,
  now: number,
): MarketView {
  const endTs = bnToNum(m.endTs);
  const startTs = bnToNum(m.startTs);
  const lastAccrualTs = bnToNum(m.lastAccrualTs);
  const lZero = i80f48ToNumber(m.lZero);
  const x = i80f48ToNumber(m.reserveYes);
  const y = i80f48ToNumber(m.reserveNo);
  const lEffAtLastAccrual =
    lZero * Math.sqrt(Math.max(endTs - lastAccrualTs, 1));
  const initialPriceBps: number = m.initialPriceBps ?? 0;
  const isExpired = now >= endTs;

  let price: number;
  if (m.resolved) {
    price = m.winningSide === 1 ? 1 : m.winningSide === 2 ? 0 : 0.5;
  } else if (isExpired || (x === 0 && y === 0)) {
    if (lEffAtLastAccrual > 0 && (x > 0 || y > 0)) {
      price = Math.max(0.001, Math.min(0.999, priceFromReserves(x, y, lEffAtLastAccrual)));
    } else {
      const cumYes = i80f48ToNumber(m.cumYesPerShare);
      const cumNo = i80f48ToNumber(m.cumNoPerShare);
      if (initialPriceBps > 0 && cumYes + cumNo === 0) {
        price = initialPriceBps / 10_000;
      } else if (cumYes + cumNo > 0) {
        price = cumNo / (cumYes + cumNo);
      } else {
        price = 0.5;
      }
    }
  } else {
    price =
      lEffAtLastAccrual > 0 && (x > 0 || y > 0)
        ? priceFromReserves(x, y, lEffAtLastAccrual)
        : initialPriceBps > 0
          ? initialPriceBps / 10_000
          : 0.5;
  }
  price = Math.max(0.001, Math.min(0.999, price));

  const status: MarketStatus = m.resolved
    ? "resolved"
    : isExpired
      ? "expired"
      : "live";

  return {
    publicKey,
    marketId: bnToNum(m.marketId),
    name: decodeName(m.name),
    authority: m.authority.toBase58(),
    startTs,
    endTs,
    resolved: Boolean(m.resolved),
    winningSide: m.resolved
      ? m.winningSide === 1
        ? "yes"
        : m.winningSide === 2
          ? "no"
          : null
      : null,
    priceYes: price,
    priceNo: 1 - price,
    tvlUsdc: (x + y) / 1e6,
    reserveYesUsdc: x / 1e6,
    reserveNoUsdc: y / 1e6,
    status,
    isBotMarket:
      botMarkets.has(publicKey) || m.authority.toBase58() === BOT_WALLET,
  };
}

/** In-memory cache: one fetchAllMarkets scan serves all pollers for 10 s. */
let marketsCache: { at: number; markets: MarketView[] } | null = null;
const MARKETS_CACHE_MS = 10_000;

/**
 * The bot's own market list (data/markets.json at the project root, written
 * by the Telegram bot). Tolerates: array of PDA strings, or array of objects
 * with marketPda | pda | publicKey | market (PDA string). Missing file = no
 * bot markets yet (bot not deployed) — not an error.
 */
export function readBotMarketPdas(): Set<string> {
  const candidates = [
    join(process.cwd(), "..", "data", "markets.json"),
    join(process.cwd(), "data", "markets.json"),
  ];
  for (const path of candidates) {
    try {
      if (!existsSync(path)) continue;
      const raw = JSON.parse(readFileSync(path, "utf8"));
      const list: unknown[] = Array.isArray(raw) ? raw : raw.markets ?? raw.items ?? [];
      const out = new Set<string>();
      for (const item of list) {
        if (typeof item === "string") out.add(item);
        else if (item && typeof item === "object") {
          const o = item as Record<string, unknown>;
          const pda =
            o.marketPda ?? o.pda ?? o.publicKey ?? o.market ?? o.address;
          if (typeof pda === "string") out.add(pda);
        }
      }
      return out;
    } catch {
      // Corrupt/unreadable bot list: ignore, dashboard still works.
      return new Set<string>();
    }
  }
  return new Set<string>();
}

export async function fetchAllMarketViews(): Promise<MarketView[]> {
  const now = Math.floor(Date.now() / 1000);
  if (marketsCache && Date.now() - marketsCache.at < MARKETS_CACHE_MS) {
    return marketsCache.markets;
  }
  const botMarkets = readBotMarketPdas();
  const fetched = await client.fetchAllMarkets(MARKET_ACCOUNT_SIZE);
  const markets = fetched
    .map((acc: { publicKey: { toBase58(): string }; account: unknown }) =>
      toMarketView(acc.publicKey.toBase58(), acc.account, botMarkets, now),
    )
    // Newest first — freshly created bot markets never get buried.
    .sort((a: MarketView, b: MarketView) => b.startTs - a.startTs);
  marketsCache = { at: Date.now(), markets };
  return markets;
}

export async function fetchMarketView(pda: string): Promise<MarketView | null> {
  const botMarkets = readBotMarketPdas();
  const m = await client.fetchMarket(new PublicKey(pda));
  if (!m) return null;
  return toMarketView(pda, m, botMarkets, Math.floor(Date.now() / 1000));
}

/** Last on-chain activity (signature time) for a batch of markets. */
export async function fetchLastActivity(
  pdas: string[],
): Promise<Record<string, { time: number; signature: string }>> {
  const out: Record<string, { time: number; signature: string }> = {};
  await Promise.all(
    pdas.slice(0, 20).map(async (pda) => {
      try {
        const sigs = await connection.getSignaturesForAddress(new PublicKey(pda), {
          limit: 1,
        });
        if (sigs[0]?.blockTime) {
          out[pda] = { time: sigs[0].blockTime, signature: sigs[0].signature };
        }
      } catch {
        // One dead market must not fail the whole batch.
      }
    }),
  );
  return out;
}

const TRADE_LABELS: Record<string, { t: string; c: "yes" | "no" | "muted" }> = {
  DepositLiquidity: { t: "LP DEPOSIT", c: "yes" },
  WithdrawLiquidity: { t: "LP WITHDRAW", c: "no" },
  RedeemPair: { t: "REDEEM", c: "muted" },
  ClaimWinnings: { t: "SETTLE", c: "yes" },
  ResolveMarket: { t: "RESOLVED", c: "muted" },
};

/**
 * Recent trades / activity for one market, parsed from its transaction
 * history (same approach as the reference app's recent-trades.tsx):
 * instruction name from program logs + YES/NO side and avg price from
 * pre/post token balances.
 */
export async function fetchRecentTrades(
  pda: string,
  limit = 10,
): Promise<TradeEvent[]> {
  const marketKey = new PublicKey(pda);
  const yesMintKey = deriveYesMint(new PublicKey(PROGRAM_ID), marketKey).toBase58();
  const sigs = await connection.getSignaturesForAddress(marketKey, { limit });
  const events: TradeEvent[] = [];

  for (const sig of sigs) {
    try {
      const tx = await connection.getParsedTransaction(sig.signature, {
        maxSupportedTransactionVersion: 0,
      });
      if (!tx || tx.meta?.err || !sig.blockTime) continue;
      const logs = tx.meta?.logMessages ?? [];
      const ixLog = logs.find((l: string) => l.includes("Instruction:"));
      const ixName = ixLog?.replace(/.*Instruction: /, "")?.trim() ?? "";
      if (
        !["Swap", "DepositLiquidity", "WithdrawLiquidity", "RedeemPair", "ClaimWinnings", "ResolveMarket"].includes(ixName)
      ) {
        continue;
      }
      const wallet =
        tx.transaction.message.accountKeys[0]?.pubkey?.toBase58() ?? "";
      if (ixName === "Swap") {
        const pre = tx.meta?.preTokenBalances ?? [];
        const post = tx.meta?.postTokenBalances ?? [];
        let side: "YES" | "NO" | undefined;
        let bought = false;
        let prob: string | undefined;
        for (const postBal of post) {
          if (postBal.owner !== wallet || postBal.mint === MUSDC_MINT) continue;
          const preBal = pre.find((p: { accountIndex?: number }) => p.accountIndex === postBal.accountIndex);
          const delta =
            Number(postBal.uiTokenAmount.amount) -
            Number(preBal?.uiTokenAmount?.amount ?? "0");
          if (delta === 0) continue;
          side = postBal.mint === yesMintKey ? "YES" : "NO";
          bought = delta > 0;
          const usdcPost = post.find(
            (p: { owner?: string; mint?: string }) => p.owner === wallet && p.mint === MUSDC_MINT,
          );
          const usdcPre = pre.find(
            (p: { owner?: string; mint?: string }) => p.owner === wallet && p.mint === MUSDC_MINT,
          );
          if (usdcPost && usdcPre) {
            const usdcDelta = Math.abs(
              Number(usdcPost.uiTokenAmount.amount) -
                Number(usdcPre.uiTokenAmount.amount),
            );
            const tokenDelta = Math.abs(delta);
            if (tokenDelta > 0) {
              prob = `${Math.round((usdcDelta / tokenDelta) * 100)}%`;
            }
          }
          break;
        }
        events.push({
          signature: sig.signature,
          time: sig.blockTime,
          type: bought ? `BUY ${side ?? ""}`.trim() : `SELL ${side ?? ""}`.trim(),
          side,
          prob,
          wallet,
        });
      } else {
        events.push({
          signature: sig.signature,
          time: sig.blockTime,
          type: TRADE_LABELS[ixName]?.t ?? ixName,
          wallet,
        });
      }
    } catch {
      continue;
    }
  }
  return events;
}
