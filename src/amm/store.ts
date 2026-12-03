// Mapping marketId <-> chat/user/pertanyaan.
// On-chain TIDAK ADA query "market saya" (spec §5) — bot WAJIB simpan sendiri.
// Disimpan di file JSON lokal (data/markets.json, gitignored).
import * as fs from "node:fs";
import * as path from "node:path";

export interface MarketRecord {
  marketId: string;
  marketPda: string;
  name: string;
  chatId: number;
  createdByUserId: number;
  createdByUsername?: string;
  authority: string; // pubkey bot (pembuat market = satu-satunya resolver)
  startTs: number;
  endTs: number;
  initialPriceBps: number;
  depositUsdc: number;
  signature: string;
  resolved?: boolean;
  winningSide?: "yes" | "no";
  resolveSignature?: string;
  createdAt: string;
}

export const DEFAULT_STORE_PATH = path.join(process.cwd(), "data", "markets.json");

function ensureDir(filePath: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

export function loadMarkets(filePath: string = DEFAULT_STORE_PATH): MarketRecord[] {
  try {
    if (!fs.existsSync(filePath)) return [];
    const raw = fs.readFileSync(filePath, "utf8").trim();
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as MarketRecord[];
  } catch {
    return [];
  }
}

export function saveMarkets(markets: MarketRecord[], filePath: string = DEFAULT_STORE_PATH): void {
  ensureDir(filePath);
  fs.writeFileSync(filePath, JSON.stringify(markets, null, 2) + "\n", "utf8");
}

/** Simpan market baru (upsert by marketId). */
export function addMarket(record: MarketRecord, filePath: string = DEFAULT_STORE_PATH): MarketRecord {
  const markets = loadMarkets(filePath);
  const idx = markets.findIndex((m) => m.marketId === record.marketId);
  if (idx >= 0) markets[idx] = record;
  else markets.push(record);
  saveMarkets(markets, filePath);
  return record;
}

/** Cari market by marketId (string atau number). */
export function findMarket(marketId: string | number, filePath: string = DEFAULT_STORE_PATH): MarketRecord | undefined {
  const id = String(marketId);
  return loadMarkets(filePath).find((m) => m.marketId === id);
}

/** Semua market yang dibuat di satu chat. */
export function findMarketsByChat(chatId: number, filePath: string = DEFAULT_STORE_PATH): MarketRecord[] {
  return loadMarkets(filePath).filter((m) => m.chatId === chatId);
}

/** Market terbaru (by createdAt) di satu chat. Dipakai fallback /trade
 *  tanpa ID: trade di market terakhir yang dibuat di chat ini. */
export function findLatestMarketByChat(chatId: number, filePath: string = DEFAULT_STORE_PATH): MarketRecord | undefined {
  const recs = findMarketsByChat(chatId, filePath);
  if (recs.length === 0) return undefined;
  // createdAt ISO — banding leksikografis = kronologis. Tie: yang
  // belakangan di file (lebih baru) menang.
  return recs.reduce((a, b) => (a.createdAt > b.createdAt ? a : b));
}

/** Semua market yang dibuat oleh satu user Telegram. */
export function findMarketsByUser(userId: number, filePath: string = DEFAULT_STORE_PATH): MarketRecord[] {
  return loadMarkets(filePath).filter((m) => m.createdByUserId === userId);
}

/** Market yang masih live (belum resolve + belum berakhir) di satu chat. */
export function findLiveMarketsByChat(
  chatId: number,
  nowSecs: number = Math.floor(Date.now() / 1000),
  filePath: string = DEFAULT_STORE_PATH,
): MarketRecord[] {
  return findMarketsByChat(chatId, filePath).filter((m) => !m.resolved && m.endTs > nowSecs);
}

/** Tandai market sudah di-resolve. */
export function markResolved(
  marketId: string | number,
  winningSide: "yes" | "no",
  resolveSignature: string,
  filePath: string = DEFAULT_STORE_PATH,
): MarketRecord | undefined {
  const markets = loadMarkets(filePath);
  const rec = markets.find((m) => m.marketId === String(marketId));
  if (!rec) return undefined;
  rec.resolved = true;
  rec.winningSide = winningSide;
  rec.resolveSignature = resolveSignature;
  saveMarkets(markets, filePath);
  return rec;
}
