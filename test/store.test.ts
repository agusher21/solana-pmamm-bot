import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  addMarket,
  findMarket,
  findMarketsByChat,
  findMarketsByUser,
  findLiveMarketsByChat,
  markResolved,
  loadMarkets,
  type MarketRecord,
} from "../src/amm/store.ts";

function tmpFile(): string {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pmamm-store-")), "markets.json");
}

function rec(over: Partial<MarketRecord> = {}): MarketRecord {
  return {
    marketId: "123456789",
    marketPda: "PDA123",
    name: "Apakah SOL > $300?",
    chatId: -1001,
    createdByUserId: 42,
    authority: "BOT-PUBKEY",
    startTs: 1_700_000_000,
    endTs: 1_700_086_400,
    initialPriceBps: 5000,
    depositUsdc: 50,
    signature: "SIG1",
    createdAt: new Date().toISOString(),
    ...over,
  };
}

test("store: simpan lalu cari by marketId, chat, dan user", () => {
  const f = tmpFile();
  assert.deepEqual(loadMarkets(f), []);
  addMarket(rec(), f);
  addMarket(rec({ marketId: "987654321", chatId: -1002, createdByUserId: 7 }), f);

  const found = findMarket("123456789", f);
  assert.equal(found?.name, "Apakah SOL > $300?");
  assert.equal(findMarket(987654321, f)?.chatId, -1002); // cari pakai number juga bisa
  assert.equal(findMarket("tidak-ada", f), undefined);

  assert.equal(findMarketsByChat(-1001, f).length, 1);
  assert.equal(findMarketsByChat(-1002, f).length, 1);
  assert.equal(findMarketsByUser(42, f).length, 1);
  assert.equal(findMarketsByUser(7, f).length, 1);
});

test("store: live filter + markResolved", () => {
  const f = tmpFile();
  const now = Math.floor(Date.now() / 1000);
  addMarket(rec({ marketId: "1", endTs: now + 3600 }), f);
  addMarket(rec({ marketId: "2", endTs: now - 10 }), f); // sudah berakhir
  assert.deepEqual(findLiveMarketsByChat(-1001, now, f).map((m) => m.marketId), ["1"]);

  const resolved = markResolved("1", "yes", "RESOLVE-SIG", f);
  assert.equal(resolved?.resolved, true);
  assert.equal(resolved?.winningSide, "yes");
  assert.equal(resolved?.resolveSignature, "RESOLVE-SIG");
  assert.deepEqual(findLiveMarketsByChat(-1001, now, f), []);
  assert.equal(markResolved("tidak-ada", "no", "X", f), undefined);
});

test("store: upsert tidak duplikat marketId yang sama", () => {
  const f = tmpFile();
  addMarket(rec(), f);
  addMarket(rec({ name: "Diubah" }), f);
  assert.equal(loadMarkets(f).length, 1);
  assert.equal(findMarket("123456789", f)?.name, "Diubah");
});
