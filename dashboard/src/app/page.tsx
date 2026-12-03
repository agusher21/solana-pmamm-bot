"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { MarketView } from "@/lib/solana";
import { POLL_MS } from "@/lib/constants";
import { MarketCard } from "@/components/market-card";
import { MarketDetail } from "@/components/market-detail";

type Filter = "live" | "expiring" | "resolved" | "bot" | "all";

interface Feed {
  counts: { total: number; live: number; expired: number; resolved: number; bot: number };
  fetchedAt: string;
  markets: MarketView[];
}

const PAGE_SIZE = 12;

function HomeInner() {
  const searchParams = useSearchParams();
  const marketParam = searchParams.get("market");
  const [feed, setFeed] = useState<Feed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("live");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [activity, setActivity] = useState<Record<string, { time: number; signature: string }>>({});

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch("/api/markets");
        const json = await res.json();
        if (cancelled) return;
        if (!json.ok) throw new Error(json.error ?? "Feed failed");
        setFeed(json);
        setError(null);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load markets.");
      }
    };
    load();
    const t = setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, []);

  const filtered = useMemo(() => {
    if (!feed) return [];
    const now = Math.floor(Date.now() / 1000);
    let list = feed.markets;
    if (filter === "live") list = list.filter((m) => m.status === "live");
    else if (filter === "expiring")
      list = list.filter((m) => m.status === "live" && m.endTs - now < 86400);
    else if (filter === "resolved") list = list.filter((m) => m.status === "resolved");
    else if (filter === "bot") list = list.filter((m) => m.isBotMarket);
    const q = query.trim().toLowerCase();
    if (q) list = list.filter((m) => m.name.toLowerCase().includes(q));
    return list;
  }, [feed, filter, query]);

  const pageItems = useMemo(
    () => filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE),
    [filtered, page],
  );
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));

  // Last-activity timestamps for the currently visible page only.
  useEffect(() => {
    if (pageItems.length === 0) return;
    let cancelled = false;
    const ids = pageItems.map((m) => m.publicKey).join(",");
    fetch(`/api/activity?markets=${encodeURIComponent(ids)}`)
      .then((r) => r.json())
      .then((j) => {
        if (!cancelled && j.ok) setActivity(j.activity);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pageItems]);

  useEffect(() => {
    setPage(0);
  }, [filter, query]);

  // Deep link to a single market: /?market=<marketPda> (also /market/<pda>).
  if (marketParam) {
    return <MarketDetail pda={marketParam} />;
  }

  const tabs: { key: Filter; label: string; count?: number }[] = [
    { key: "live", label: "Live", count: feed?.counts.live },
    { key: "expiring", label: "Ending < 24h" },
    { key: "resolved", label: "Resolved", count: feed?.counts.resolved },
    ...(feed && feed.counts.bot > 0
      ? [{ key: "bot" as Filter, label: "Bot markets", count: feed.counts.bot }]
      : []),
    { key: "all", label: "All", count: feed?.counts.total },
  ];

  return (
    <div>
      <section className="hero">
        <h1>Prediction markets on pm-AMM</h1>
        <p>
          Live YES/NO odds from the pm-AMM program on Solana devnet — the markets
          created by the Telegram bot, plus every other live market on the program.
          Odds refresh automatically every {POLL_MS / 1000}s. Read-only: this
          dashboard never sends a transaction.
        </p>
      </section>

      {feed && (
        <div className="stats">
          <div className="stat">
            <div className="stat-num">
              <span className="live-dot" />
              {feed.counts.live}
            </div>
            <div className="stat-label">Live markets</div>
          </div>
          <div className="stat">
            <div className="stat-num">{feed.counts.resolved}</div>
            <div className="stat-label">Resolved</div>
          </div>
          <div className="stat">
            <div className="stat-num">{feed.counts.total}</div>
            <div className="stat-label">Total on program</div>
          </div>
          <div className="stat">
            <div className="stat-num">{feed.counts.bot}</div>
            <div className="stat-label">Bot markets</div>
          </div>
        </div>
      )}

      <div className="controls">
        <div className="tabs">
          {tabs.map((t) => (
            <button
              key={t.key}
              className={`tab${filter === t.key ? " active" : ""}`}
              onClick={() => setFilter(t.key)}
            >
              {t.label}
              {typeof t.count === "number" ? ` (${t.count})` : ""}
            </button>
          ))}
        </div>
        <input
          className="search"
          type="search"
          placeholder="Search markets…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {error && (
        <div className="error-box">
          Couldn&apos;t load markets from devnet: {error} — retrying automatically.
        </div>
      )}

      {!feed && !error && (
        <div className="state">
          <span className="spinner" /> Loading live markets from devnet…
        </div>
      )}

      {feed && filtered.length === 0 && (
        <div className="state">
          <h2>No markets match</h2>
          <p>
            {filter === "bot"
              ? "The bot hasn't created a market yet (data/markets.json is empty). Switch to Live to see all program markets."
              : "Try another filter or search term."}
          </p>
        </div>
      )}

      {feed && filtered.length > 0 && (
        <>
          <div className="grid">
            {pageItems.map((m) => (
              <MarketCard key={m.publicKey} market={m} lastActivity={activity[m.publicKey]} />
            ))}
          </div>
          {pageCount > 1 && (
            <div className="pager">
              <button disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
                ← Prev
              </button>
              <span className="updated">
                Page {page + 1} of {pageCount} · {filtered.length} markets
              </span>
              <button
                disabled={page >= pageCount - 1}
                onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
              >
                Next →
              </button>
            </div>
          )}
        </>
      )}

      {feed && (
        <p className="updated" style={{ marginTop: 20 }}>
          Last refresh: {new Date(feed.fetchedAt).toLocaleTimeString()} · auto-refreshes every{" "}
          {POLL_MS / 1000}s · source: devnet RPC
        </p>
      )}
    </div>
  );
}

export default function Home() {
  return (
    <Suspense
      fallback={
        <div className="state">
          <span className="spinner" /> Loading…
        </div>
      }
    >
      <HomeInner />
    </Suspense>
  );
}
