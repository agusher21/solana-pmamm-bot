import { NextResponse } from "next/server";
import { fetchLastActivity } from "@/lib/solana";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/activity?markets=<pda1,pda2,...> — last on-chain activity
 * (latest signature time) for up to 20 markets, so list cards can show
 * "last trade 3m ago" without fetching full tx history per market.
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const markets = (searchParams.get("markets") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 20);
  if (markets.length === 0) {
    return NextResponse.json({ ok: true, activity: {} });
  }
  try {
    const activity = await fetchLastActivity(markets);
    return NextResponse.json({ ok: true, activity });
  } catch (err) {
    console.error("[api/activity]", err);
    return NextResponse.json(
      { ok: false, error: "Failed to fetch activity from devnet RPC." },
      { status: 502 },
    );
  }
}
