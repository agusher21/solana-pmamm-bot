// /trade fallback: "/trade <yes|no> <amount>" (no ID) trades the latest
// market in this chat. Feeds fake updates to the REAL bot handlers
// (same harness pattern as research/demo/verify-english.ts) with a fake
// amm module, so no network and no messages to Toni's chat.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createBot } from "../src/bot/bot.ts";
import { addMarket, type MarketRecord } from "../src/amm/store.ts";

const CHAT = -1001;
const OTHER_CHAT = -1002;
const EMPTY_CHAT = -1003;
const USER_ID = 4242;

function rec(over: Partial<MarketRecord> = {}): MarketRecord {
  return {
    marketId: "111111111",
    marketPda: "PDA-OLD",
    name: "Old market",
    chatId: CHAT,
    createdByUserId: USER_ID,
    authority: "BOT-PUBKEY",
    startTs: 1_700_000_000,
    endTs: 1_700_086_400,
    initialPriceBps: 5000,
    depositUsdc: 50,
    signature: "SIG-OLD",
    createdAt: "2026-12-03T06:00:00.000Z",
    ...over,
  };
}

function tmpStore(): string {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pmamm-trade-")), "markets.json");
  addMarket(rec(), f);
  addMarket(
    rec({
      marketId: "222222222",
      marketPda: "PDA-NEW",
      name: "New market",
      signature: "SIG-NEW",
      createdAt: "2026-12-03T07:00:00.000Z",
    }),
    f,
  );
  addMarket(rec({ marketId: "333333333", marketPda: "PDA-OTHER", name: "Other chat market", chatId: OTHER_CHAT }), f);
  return f;
}

interface Harness {
  send: (chatId: number, text: string) => Promise<void>;
  lastReply: () => string;
  lastPda: () => string | undefined;
}

async function makeHarness(storePath: string): Promise<Harness> {
  const now = Math.floor(Date.now() / 1000);
  let lastPda: string | undefined;
  const replies: string[] = [];

  // Fake amm: quoteBuy records which market PDA it was asked about and
  // returns a canned live-market quote (no chain, no network).
  const fakeAmm = {
    RPC_URL: "https://fake.invalid",
    createReadOnlyClient: () => ({}),
    quoteBuy: async (_readOnly: unknown, marketPda: string, _side: string, _amount: number) => {
      lastPda = marketPda;
      const name = marketPda === "PDA-NEW" ? "New market" : marketPda === "PDA-OLD" ? "Old market" : "Other chat market";
      return {
        market: {
          name,
          priceYes: 0.5,
          resolved: false,
          secondsRemaining: 7200,
          endTs: now + 7200,
          startTs: now - 100,
        },
        estimatedOutputRaw: 1_900_000,
        priceAfter: 0.52,
      };
    },
  };

  const bot = createBot({
    token: "000000000:FAKE-TOKEN-FOR-OFFLINE-HARNESS",
    storePath,
    amm: fakeAmm,
    apiFetch: globalThis.fetch,
  });

  bot.api.config.use(async (_prev, method, payload, _signal) => {
    if (method === "sendMessage" && payload && typeof payload === "object") {
      const p = payload as Record<string, unknown>;
      replies.push(String(p.text ?? ""));
      return { ok: true, result: { message_id: 999, date: 0, chat: { id: p.chat_id }, text: p.text } } as never;
    }
    if (method === "answerCallbackQuery") return { ok: true, result: true } as never;
    if (method === "getMe")
      return { ok: true, result: { id: 9204180472, is_bot: true, first_name: "BanzaiOdds", username: "BanzaiOdds_bot" } } as never;
    return { ok: true, result: true } as never;
  });

  await bot.init();

  let updateId = 1000;
  let messageId = 500;
  return {
    async send(chatId: number, text: string) {
      updateId += 1;
      messageId += 1;
      const update = {
        update_id: updateId,
        message: {
          message_id: messageId,
          date: now,
          chat: { id: chatId, type: "group", title: "harness" },
          from: { id: USER_ID, is_bot: false, first_name: "Tester", username: "tester" },
          text,
          entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0].length }],
        },
      };
      await bot.handleUpdate(update as never);
    },
    lastReply: () => replies[replies.length - 1] ?? "",
    lastPda: () => lastPda,
  };
}

test("trade tanpa ID memakai market terbaru di chat ini", async () => {
  const h = await makeHarness(tmpStore());
  await h.send(CHAT, "/trade yes 2");
  assert.equal(h.lastPda(), "PDA-NEW");
  assert.match(h.lastReply(), /New market/);
  assert.match(h.lastReply(), /Buy: YES worth 2 mUSDC/);
});

test("trade tanpa ID dan tanpa market di chat → error jelas (Inggris)", async () => {
  const h = await makeHarness(tmpStore());
  await h.send(EMPTY_CHAT, "/trade yes 2");
  assert.equal(h.lastPda(), undefined);
  assert.match(h.lastReply(), /No markets in this chat yet/);
  assert.match(h.lastReply(), /\/trade <marketId> <yes\|no> <amount mUSDC>/);
});

test("trade dengan ID tetap memakai ID itu (bukan yang terbaru)", async () => {
  const h = await makeHarness(tmpStore());
  await h.send(CHAT, "/trade 111111111 yes 2");
  assert.equal(h.lastPda(), "PDA-OLD");
  assert.match(h.lastReply(), /Old market/);
});
