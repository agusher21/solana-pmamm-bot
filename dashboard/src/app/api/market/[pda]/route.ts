import { NextResponse } from "next/server";
import { fetchMarketView, fetchRecentTrades } from "@/lib/solana";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/market/<marketPda> — one market + its recent trades/activity. */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ pda: string }> },
) {
  const { pda } = await ctx.params;
  try {
    const [market, trades] = await Promise.all([
      fetchMarketView(pda),
      fetchRecentTrades(pda, 10),
    ]);
    if (!market) {
      return NextResponse.json(
        { ok: false, error: "Market not found on devnet." },
        { status: 404 },
      );
    }
    return NextResponse.json({
      ok: true,
      fetchedAt: new Date().toISOString(),
      market,
      trades,
    });
  } catch (err) {
    console.error("[api/market]", err);
    return NextResponse.json(
      { ok: false, error: "Failed to fetch market from devnet RPC." },
      { status: 502 },
    );
  }
}
