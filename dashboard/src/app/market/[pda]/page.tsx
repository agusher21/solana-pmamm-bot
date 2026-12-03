import { MarketDetail } from "@/components/market-detail";

export default async function MarketPage({ params }: { params: Promise<{ pda: string }> }) {
  const { pda } = await params;
  return <MarketDetail pda={pda} />;
}
