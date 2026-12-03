// /trade confirm button: tapping "✅ Yes, buy" on a trade quote must execute
// the swap for the market in the quote — not reply "Market not found."
// REGRESSION (3 Des 2026, live: Toni tapped confirm on /trade yes 2 and the
// bot answered "❌ Market not found"): the callback handler destructured
// `const [, marketId, side, amountStr] = payload.split(":")`, but ctx.match[1]
// from /^trade:(.+)$/ is already "marketId:side:amount" (the "trade:" prefix
// is consumed by the regex), so the leading comma skipped the market ID and
// the lookup ran on marketId="yes". Fix: no leading comma.
// Feeds a fake callback_query update to the REAL bot handlers with a fake amm
// module, so no network and no messages to Toni's chat.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createBot } from "../src/bot/bot.ts";
import { addMarket, type MarketRecord } from "../src/amm/store.ts";

const CHAT = -1001;
const USER_ID = 4242;

function rec(over: Partial<MarketRecord> = {}): MarketRecord {
  return {
    marketId: "222222222",
    marketPda: "PDA-NEW",
    name: "New market",
    chatId: CHAT,
    createdByUserId: USER_ID,
    authority: "BOT-PUBKEY",
    startTs: 1_700_000_000,
    endTs: 1_700_086_400,
    initialPriceBps: 5000,
    depositUsdc: 50,
    signature: "SIG-NEW",
    createdAt: "2026-12-03T07:00:00.000Z",
    ...over,
  };
}

interface Harness {
  tapTradeConfirm: (chatId: number, data: string) => Promise<void>;
  lastEdit: () => string;
  lastSwapPda: () => string | undefined;
  calls: () => string[];
}

async function makeHarness(): Promise<Harness> {
  const now = Math.floor(Date.now() / 1000);
  const storeFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pmamm-confirm-")), "markets.json");
  addMarket(rec(), storeFile);

  let lastSwapPda: string | undefined;
  const edits: string[] = [];
  const calls: string[] = [];

  const fakeAmm = {
    RPC_URL: "https://fake.invalid",
    createReadOnlyClient: () => ({}),
    createSigningClient: () => ({
      client: {},
      keypair: { publicKey: { toBase58: () => "BOT-PUBKEY" } },
    }),
    accrueMarket: async (_client: unknown, marketPda: string) => {
      calls.push(`accrue:${marketPda}`);
      return { signature: "FAKE-ACCRUE-SIG" };
    },
    quoteBuy: async (_readOnly: unknown, marketPda: string, _side: string, _amount: number) => ({
      market: {
        name: "New market",
        priceYes: 0.5,
        resolved: false,
        secondsRemaining: 7200,
        endTs: now + 7200,
        startTs: now - 100,
      },
      amountInRaw: 2_000_000,
      minOutputRaw: 1_800_000,
      estimatedOutputRaw: 1_900_000,
      priceAfter: 0.52,
    }),
    swap: async (_client: unknown, marketPda: string, _direction: string, _amountIn: number, _minOut: number) => {
      calls.push(`swap:${marketPda}`);
      lastSwapPda = marketPda;
      return { signature: "FAKE-TRADE-SIG" };
    },
  };

  const bot = createBot({
    token: "000000000:FAKE-TOKEN-FOR-OFFLINE-HARNESS",
    storePath: storeFile,
    walletPath: "fake-wallet.json",
    amm: fakeAmm,
    apiFetch: globalThis.fetch,
  });

  bot.api.config.use(async (_prev, method, payload, _signal) => {
    if (method === "editMessageText" && payload && typeof payload === "object") {
      const p = payload as Record<string, unknown>;
      edits.push(String(p.text ?? ""));
      return { ok: true, result: { message_id: 999, date: 0, chat: { id: p.chat_id }, text: p.text } } as never;
    }
    if (method === "answerCallbackQuery") return { ok: true, result: true } as never;
    if (method === "getMe")
      return { ok: true, result: { id: 9204180472, is_bot: true, first_name: "BanzaiOdds", username: "BanzaiOdds_bot" } } as never;
    return { ok: true, result: true } as never;
  });

  await bot.init();

  let updateId = 2000;
  let messageId = 600;
  return {
    async tapTradeConfirm(chatId: number, data: string) {
      updateId += 1;
      messageId += 1;
      const update = {
        update_id: updateId,
        callback_query: {
          id: `cq${updateId}`,
          from: { id: USER_ID, is_bot: false, first_name: "Tester", username: "tester" },
          message: {
            message_id: messageId,
            date: now,
            chat: { id: chatId, type: "group", title: "harness" },
            text: "Trade quote",
          },
          chat_instance: "ci1",
          data,
        },
      };
      await bot.handleUpdate(update as never);
    },
    lastEdit: () => edits[edits.length - 1] ?? "",
    lastSwapPda: () => lastSwapPda,
    calls: () => calls,
  };
}

test("tap confirm pada quote /trade yes 2 mengeksekusi swap di market itu", async () => {
  const h = await makeHarness();
  await h.tapTradeConfirm(CHAT, "trade:222222222:yes:2");
  assert.equal(h.lastSwapPda(), "PDA-NEW");
  assert.match(h.lastEdit(), /Trade successful/);
  assert.match(h.lastEdit(), /FAKE-TRADE-SIG/);
  assert.doesNotMatch(h.lastEdit(), /Market not found/);
});

test("confirm accrue dulu sebelum swap (spec §9 lesson 4)", async () => {
  const h = await makeHarness();
  await h.tapTradeConfirm(CHAT, "trade:222222222:yes:2");
  assert.deepEqual(h.calls(), ["accrue:PDA-NEW", "swap:PDA-NEW"]);
});
