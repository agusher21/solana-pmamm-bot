"use client";

import Link from "next/link";
import type { MarketView } from "@/lib/solana";
import { fmtUsdc, pct, shortAddr, timeAgo, timeLeft } from "@/lib/format";

export function OddsBar({ priceYes }: { priceYes: number }) {
  return (
    <div className="odds-bar" aria-label={`YES ${(priceYes * 100).toFixed(1)}%`}>
      <div className="odds-bar-yes" style={{ width: `${priceYes * 100}%` }} />
    </div>
  );
}

export function MarketCard({
  market,
  lastActivity,
}: {
  market: MarketView;
  lastActivity?: { time: number; signature: string };
}) {
  return (
    <article className="card">
      <div className="card-top">
        <h3 className="card-q">
          <Link href={`/market/${market.publicKey}`}>{market.name || "(unnamed market)"}</Link>
        </h3>
        <span
          className={`badge badge-${market.status}`}
          title={market.status === "resolved" ? `Resolved: ${market.winningSide?.toUpperCase()} won` : market.status}
        >
          {market.status === "resolved"
            ? `Resolved · ${market.winningSide?.toUpperCase()}`
            : market.status}
        </span>
      </div>

      {market.resolved ? (
        <div className={`resolved-banner ${market.winningSide ?? ""}`}>
          {market.winningSide === "yes"
            ? "✓ YES won — 1 mUSDC per YES token"
            : market.winningSide === "no"
              ? "✓ NO won — 1 mUSDC per NO token"
              : "Resolved"}
        </div>
      ) : (
        <>
          <div className="odds">
            <span>
              <span className="odd-label">Yes</span>
              <span className="odd-yes">{pct(market.priceYes)}</span>
            </span>
            <span>
              <span className="odd-label">No</span>
              <span className="odd-no">{pct(market.priceNo)}</span>
            </span>
          </div>
          <OddsBar priceYes={market.priceYes} />
        </>
      )}

      <div className="card-meta">
        <span>
          Ends: <b>{market.status === "live" ? timeLeft(market.endTs) : timeAgo(market.endTs)}</b>
        </span>
        <span>
          Pool: <b>{fmtUsdc(market.tvlUsdc)} mUSDC</b>
        </span>
        {lastActivity && (
          <span>
            Last trade: <b>{timeAgo(lastActivity.time)}</b>
          </span>
        )}
        {market.isBotMarket && <span className="badge badge-bot">Bot market</span>}
      </div>

      <div className="card-meta">
        <span>
          ID <code>{market.marketId}</code>
        </span>
        <span>
          by <code title={market.authority}>{shortAddr(market.authority)}</code>
        </span>
      </div>
    </article>
  );
}
