import { NextResponse } from "next/server";
import { fetchAllMarketViews } from "@/lib/solana";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/markets — full live feed (cached server-side for 10 s). */
export async function GET() {
  try {
    const markets = await fetchAllMarketViews();
    const now = Math.floor(Date.now() / 1000);
    return NextResponse.json({
      ok: true,
      fetchedAt: new Date().toISOString(),
      counts: {
        total: markets.length,
        live: markets.filter((m) => m.status === "live").length,
        expired: markets.filter((m) => m.status === "expired").length,
        resolved: markets.filter((m) => m.status === "resolved").length,
        bot: markets.filter((m) => m.isBotMarket).length,
      },
      serverTime: now,
      markets,
    });
  } catch (err) {
    console.error("[api/markets]", err);
    return NextResponse.json(
      { ok: false, error: "Failed to fetch markets from devnet RPC." },
      { status: 502 },
    );
  }
}
