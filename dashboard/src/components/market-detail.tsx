"use client";

import { useEffect, useState } from "react";
import type { MarketView, TradeEvent } from "@/lib/solana";
import { explorerAccount, explorerTx } from "@/lib/constants";
import { fmtUsdc, fmtDateTime, pct, shortAddr, timeAgo, timeLeft } from "@/lib/format";
import { OddsBar } from "./market-card";

interface DetailData {
  market: MarketView;
  trades: TradeEvent[];
}

/** Single-market view, used by /market/[pda] and by /?market=<pda>. */
export function MarketDetail({ pda }: { pda: string }) {
  const [data, setData] = useState<DetailData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/market/${pda}`);
        const json = await res.json();
        if (cancelled) return;
        if (!json.ok) {
          setError(json.error ?? "Market not found.");
          return;
        }
        setData(json);
        setError(null);
      } catch {
        if (!cancelled) setError("Network error while fetching this market.");
      }
    };
    load();
    const t = setInterval(load, 12_000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [pda]);

  if (error) {
    return (
      <div className="state">
        <h2>Market not found</h2>
        <p>{error}</p>
        <p>
          <a href="/">← Back to all markets</a>
        </p>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="state">
        <span className="spinner" /> Loading market from devnet…
      </div>
    );
  }

  const { market, trades } = data;
  return (
    <div>
      <a className="back" href="/">
        ← All markets
      </a>
      <div className="detail-head">
        <h1>{market.name || "(unnamed market)"}</h1>
        <span className={`badge badge-${market.status}`}>
          {market.status === "resolved"
            ? `Resolved · ${market.winningSide?.toUpperCase()} won`
            : market.status}
        </span>
        {market.isBotMarket && <span className="badge badge-bot">Bot market</span>}
      </div>

      {market.resolved && (
        <div className={`resolved-banner ${market.winningSide ?? ""}`} style={{ marginTop: 14 }}>
          {market.winningSide === "yes"
            ? "✓ YES won — winners claim 1 mUSDC per YES token."
            : market.winningSide === "no"
              ? "✓ NO won — winners claim 1 mUSDC per NO token."
              : "Resolved."}
        </div>
      )}

      <div className="detail-grid">
        <div className="panel">
          <h2>Odds</h2>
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
          <div style={{ marginTop: 10 }}>
            <OddsBar priceYes={market.priceYes} />
          </div>
          <div style={{ marginTop: 16 }}>
            <div className="kv">
              <span>Ends</span>
              <span>
                {fmtDateTime(market.endTs)} ({market.status === "live" ? timeLeft(market.endTs) : "ended"})
              </span>
            </div>
            <div className="kv">
              <span>Pool (YES + NO reserves)</span>
              <span>{fmtUsdc(market.tvlUsdc)} mUSDC</span>
            </div>
            <div className="kv">
              <span>YES reserve</span>
              <span>{fmtUsdc(market.reserveYesUsdc)} mUSDC</span>
            </div>
            <div className="kv">
              <span>NO reserve</span>
              <span>{fmtUsdc(market.reserveNoUsdc)} mUSDC</span>
            </div>
          </div>
        </div>

        <div className="panel">
          <h2>Market info</h2>
          <div className="kv">
            <span>Market ID</span>
            <span>{market.marketId}</span>
          </div>
          <div className="kv">
            <span>Market PDA</span>
            <span>
              <a href={explorerAccount(market.publicKey)} target="_blank" rel="noreferrer">
                {shortAddr(market.publicKey)}
              </a>
            </span>
          </div>
          <div className="kv">
            <span>Creator / authority</span>
            <span>
              <a href={explorerAccount(market.authority)} target="_blank" rel="noreferrer">
                {shortAddr(market.authority)}
              </a>
            </span>
          </div>
          <div className="kv">
            <span>Started</span>
            <span>{fmtDateTime(market.startTs)}</span>
          </div>
          <div className="kv">
            <span>Status</span>
            <span>{market.status}</span>
          </div>
          <p style={{ color: "var(--text-dim)", fontSize: 13, margin: "12px 0 0" }}>
            This dashboard is read-only — trading happens in the Telegram bot or
            the reference app. No wallet is connected here.
          </p>
        </div>
      </div>

      <div className="panel" style={{ marginTop: 14 }}>
        <h2>Recent trades &amp; activity</h2>
        {trades.length === 0 ? (
          <p className="empty">No on-chain activity for this market yet.</p>
        ) : (
          trades.map((t) => (
            <div className="trade" key={t.signature}>
              <span>
                <span
                  className={`trade-type ${t.side === "YES" ? "yes" : t.side === "NO" ? "no" : ""}`}
                >
                  {t.type}
                </span>
                {t.prob && <span style={{ color: "var(--text-dim)" }}> @ {t.prob}</span>}
                <span style={{ color: "var(--text-dim)" }}>
                  {" "}
                  · by <code>{shortAddr(t.wallet)}</code>
                </span>
              </span>
              <span className="trade-meta">
                <a href={explorerTx(t.signature)} target="_blank" rel="noreferrer">
                  {timeAgo(t.time)}
                </a>
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
