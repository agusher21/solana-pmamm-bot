// Bot Telegram pm-AMM (grammy) — market YES/NO di Solana devnet.
// Design (spec §4 + §5): SATU keypair treasury bot adalah authority semua
// market yang dibuat via /market, jadi bot juga yang bisa /resolve.
// Trade dieksekusi dari dompet bot (devnet, mUSDC faucet — bukan dana nyata).
// TIDAK ADA notifikasi on-chain: harga/posisi dibaca on-demand (polling baca),
// bukan push.
import { createRequire } from "node:module";
import { Bot, InlineKeyboard, session, type Context } from "grammy";
import { addMarket, findMarket, findLatestMarketByChat, findMarketsByChat, markResolved, type MarketRecord } from "../amm/store.js";
import { isExpiringSoon, formatDuration, formatPct, secondsRemaining } from "../amm/quote.js";
import { MIN_DURATION_SECS } from "../amm/constants.js";

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const pmamm: any = require("../amm/pmamm.cjs");

export interface BotConfig {
  token: string;
  walletPath?: string;
  rpcUrl?: string;
  storePath?: string;
  /** Custom fetch for the Telegram API client. Needed on the VM: grammy's
   *  bundled node-fetch ignores the egress proxy env (EPROTO), while the
   *  global fetch honors it (NODE_USE_ENV_PROXY=1). Defaults to grammy's
   *  own fetch when unset. */
  apiFetch?: typeof fetch;
  /** Test seam: override the pm-AMM client module (defaults to the real
   *  ../amm/pmamm.cjs). Lets handler tests run fully offline. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  amm?: any;
}

interface MarketDraft {
  question?: string;
  durationSecs?: number;
  initialPriceBps?: number;
  depositUsdc?: number;
}

interface SessionData {
  marketStep?: "question" | "duration" | "price" | "deposit";
  marketDraft?: MarketDraft;
}

type MyContext = Context & { session: SessionData };

const APP_URL = "https://pm-amm-devnet.vercel.app";
const solscanTx = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
const marketLink = (marketId: string) => `${APP_URL}/market/${marketId}`;

function fmtTs(ts: number): string {
  return new Date(ts * 1000).toLocaleString("en-GB", { timeZone: "Asia/Jakarta" });
}

const HELP_TEXT =
  "🤖 *Prediction Market Bot — pm-AMM (Solana devnet)*\n\n" +
  "Commands:\n" +
  "/market — create a new YES/NO market (the bot guides you)\n" +
  "/trade <id> <yes|no> <amount mUSDC> — buy YES/NO in a market\n" +
  "  (or /trade <yes|no> <amount> to trade the latest market in this chat)\n" +
  "/positions — see the bot wallet's YES/NO + LP positions in this chat's markets\n" +
  "/resolve <id> <yes|no> — resolve a market (only this chat's markets, after it ends)\n" +
  "/saldo — bot wallet's SOL + mUSDC balance\n" +
  "/batal — cancel the market creation in progress\n\n" +
  "⚠️ Devnet only - mUSDC here is not real money. " +
  "Only the market's creator (this bot) can resolve it. " +
  "Prices get more sensitive as a market nears its end.";

/** grammy hands its own AbortSignal to the fetch it calls; undici's global
 *  fetch rejects foreign AbortSignal instances, so convert them to native
 *  signals before the call. Native signals pass through untouched. */
function toNativeFetch(fetchFn: typeof fetch): typeof fetch {
  return ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    // The signal grammy passes is AbortSignal-shaped but may be a foreign
    // (node-fetch) instance, which undici rejects — check at runtime.
    const signal = init?.signal as unknown as {
      aborted: boolean;
      reason: unknown;
      addEventListener: (type: string, cb: () => void, opts?: { once?: boolean }) => void;
    } | null | undefined;
    if (!signal || signal instanceof AbortSignal) return fetchFn(input, init);
    const ctrl = new AbortController();
    if (signal.aborted) ctrl.abort(signal.reason);
    else signal.addEventListener("abort", () => ctrl.abort(signal.reason), { once: true });
    return fetchFn(input, { ...init, signal: ctrl.signal });
  }) as typeof fetch;
}

export function createBot(cfg: BotConfig): Bot<MyContext> {
  const bot = new Bot<MyContext>(
    cfg.token,
    cfg.apiFetch ? { client: { fetch: toNativeFetch(cfg.apiFetch) } } : undefined,
  );
  const amm = cfg.amm ?? pmamm;
  const rpcUrl = cfg.rpcUrl ?? amm.RPC_URL;
  const storePath = cfg.storePath;
  const readOnly = amm.createReadOnlyClient(rpcUrl);

  let signing: ReturnType<typeof amm.createSigningClient> | null = null;
  let signingError: string | null = null;
  function getSigning() {
    if (signing) return signing;
    if (signingError) throw new Error(signingError);
    if (!cfg.walletPath) {
      throw new Error("Bot wallet is not configured (WALLET_PATH is empty in .env).");
    }
    try {
      signing = amm.createSigningClient(cfg.walletPath, rpcUrl);
      return signing;
    } catch (e) {
      signingError = (e as Error).message;
      throw e;
    }
  }
  function botPubkey(): string {
    return getSigning().keypair.publicKey.toBase58();
  }

  bot.use(session({ initial: (): SessionData => ({}) }));

  bot.command("start", async (ctx) => {
    await ctx.reply(
      "Hello! 👋 I'm a YES/NO prediction market bot on Solana devnet (pm-AMM).\n\n" +
        "Create a market with /market, buy YES/NO with /trade, check positions with /positions.\n\n" +
        "Type /help for the command list.",
    );
  });

  bot.command("help", async (ctx) => {
    await ctx.reply(HELP_TEXT, { parse_mode: "Markdown" });
  });

  bot.command("batal", async (ctx) => {
    ctx.session.marketStep = undefined;
    ctx.session.marketDraft = undefined;
    await ctx.reply("Market creation cancelled. Type /market to start again.");
  });

  // ---------------- /market: alur interaktif ----------------
  bot.command("market", async (ctx) => {
    try {
      getSigning(); // pastikan dompet ada sebelum mulai alur
    } catch (e) {
      await ctx.reply(`❌ Cannot create market: ${(e as Error).message}`);
      return;
    }
    ctx.session.marketDraft = {};
    ctx.session.marketStep = "question";
    await ctx.reply("📝 *Create a new market*\n\nSend the market question (1–64 characters).\nExample: `Will SOL be above $300 by end of December?`", {
      parse_mode: "Markdown",
    });
  });

  bot.command("saldo", async (ctx) => {
    try {
      const { connection } = getSigning();
      const balances = await amm.getBalances(connection, botPubkey());
      await ctx.reply(
        `💰 *Bot wallet balance*\n\nSOL: ${balances.sol}\n` +
          `mUSDC: ${balances.musdc}\n\nPubkey:\`${botPubkey()}\``,
        { parse_mode: "Markdown" },
      );
    } catch (e) {
      await ctx.reply(`❌ Failed to check balance: ${(e as Error).message}`);
    }
  });

  // ---------------- /trade ----------------
  bot.command("trade", async (ctx) => {
    const args = (ctx.match as string).trim().split(/\s+/).filter(Boolean);
    if (args.length !== 2 && args.length !== 3) {
      await ctx.reply(
        "Format: /trade <marketId> <yes|no> <amount mUSDC>\n" +
          "Or short: /trade <yes|no> <amount> — trades the latest market in this chat\n" +
          "Example: /trade 123456789 yes 5",
      );
      return;
    }
    // Short form: /trade <yes|no> <amount> — latest market in this chat.
    let marketIdRaw: string;
    let sideRaw: string;
    let amountRaw: string;
    if (args.length === 2) {
      [sideRaw, amountRaw] = args;
      const chatId = ctx.chat?.id ?? 0;
      const latest = storePath ? findLatestMarketByChat(chatId, storePath) : findLatestMarketByChat(chatId);
      if (!latest) {
        await ctx.reply(
          "❌ No markets in this chat yet. Create one with /market first, " +
            "or give a market ID: /trade <marketId> <yes|no> <amount mUSDC>.",
        );
        return;
      }
      marketIdRaw = latest.marketId;
    } else {
      [marketIdRaw, sideRaw, amountRaw] = args;
    }
    const side = sideRaw.toLowerCase();
    if (side !== "yes" && side !== "no") {
      await ctx.reply("Side must be `yes` or `no`.");
      return;
    }
    const amount = Number(amountRaw);
    if (!Number.isFinite(amount) || amount <= 0) {
      await ctx.reply("Amount must be a number > 0 (mUSDC).");
      return;
    }
    const record = storePath ? findMarket(marketIdRaw, storePath) : findMarket(marketIdRaw);
    if (!record) {
      await ctx.reply(`❌ Market ${marketIdRaw} is unknown to this bot. Create one with /market first.`);
      return;
    }
    try {
      const quote = await amm.quoteBuy(readOnly, record.marketPda, side, amount);
      const m = quote.market;
      if (m.resolved) {
        await ctx.reply("❌ Market is already resolved, no more trading.");
        return;
      }
      if (m.secondsRemaining <= 0) {
        await ctx.reply("❌ Market has ended, no more trading.");
        return;
      }
      const warn = isExpiringSoon(m.endTs, m.startTs)
        ? "\n\n⚠️ *Market is about to end - price is very sensitive!* The quote can move fast, consider a small amount."
        : "";
      const kb = new InlineKeyboard()
        .text("✅ Yes, buy", `trade:${record.marketId}:${side}:${amount}`)
        .text("❌ Cancel", "trade:cancel");
      await ctx.reply(
        `📊 *Trade quote*\n\n` +
          `Market: ${m.name}\n` +
          `Current YES price: ${formatPct(m.priceYes)}\n` +
          `Buy: ${side.toUpperCase()} worth ${amount} mUSDC\n` +
          `Estimated receive: ~${(quote.estimatedOutputRaw / 1e6).toFixed(4)} ${side.toUpperCase()} (after 2% fee)\n` +
          `Price after trade: ${formatPct(quote.priceAfter)}\n` +
          `Ends: ${fmtTs(m.endTs)} (${formatDuration(m.secondsRemaining)} left)${warn}\n\n` +
          `Proceed with the buy?`,
        { parse_mode: "Markdown", reply_markup: kb },
      );
    } catch (e) {
      await ctx.reply(`❌ Failed to calculate quote: ${(e as Error).message}`);
    }
  });

  bot.callbackQuery(/^trade:(.+)$/, async (ctx) => {
    const payload = ctx.match[1];
    await ctx.answerCallbackQuery();
    if (payload === "cancel") {
      await ctx.editMessageText("Trade cancelled.");
      return;
    }
    const [marketId, side, amountStr] = payload.split(":");
    const amount = Number(amountStr);
    const record = storePath ? findMarket(marketId, storePath) : findMarket(marketId);
    if (!record) {
      await ctx.editMessageText("❌ Market not found.");
      return;
    }
    try {
      const { client } = getSigning();
      // Accrue dulu (standalone tx), baru quote fresh, baru swap — spec §9
      // lesson 4: swap on-chain memanggil accrue_first(), jadi quote dari
      // reserve stale pra-accrual membuat minOutput ketinggian dan swap gagal
      // SlippageExceeded (6007). Terjadi live 3 Des 19:38 WIB (market dibuat
      // 16:44, tidak pernah di-accrue, ~3 jam decay).
      await amm.accrueMarket(client, record.marketPda);
      // Quote ulang fresh sesaat sebelum kirim (harga bergerak).
      const quote = await amm.quoteBuy(readOnly, record.marketPda, side, amount);
      if (quote.market.resolved || quote.market.secondsRemaining <= 0) {
        await ctx.editMessageText("❌ Market has ended / been resolved. Trade cancelled.");
        return;
      }
      const direction = side === "yes" ? "usdcToYes" : "usdcToNo";
      const { signature } = await amm.swap(
        client,
        record.marketPda,
        direction,
        quote.amountInRaw,
        quote.minOutputRaw,
      );
      await ctx.editMessageText(
        `✅ *Trade successful!*\n\nBought ${side.toUpperCase()} ${amount} mUSDC in "${record.name}".\n` +
          `Signature: \`${signature}\`\n${solscanTx(signature)}`,
        { parse_mode: "Markdown" },
      );
    } catch (e) {
      await ctx.editMessageText(`❌ Trade failed: ${(e as Error).message}`);
    }
  });

  bot.callbackQuery(/^market:confirm$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const draft = ctx.session.marketDraft;
    if (!draft?.question || !draft.durationSecs || !draft.initialPriceBps) {
      await ctx.editMessageText("❌ Market data incomplete. Start over with /market.");
      return;
    }
    try {
      const { client, keypair } = getSigning();
      const res = await amm.createMarket(client, {
        name: draft.question,
        durationSecs: draft.durationSecs,
        initialPriceBps: draft.initialPriceBps,
        depositUsdc: draft.depositUsdc ?? 0,
      });
      const now = Math.floor(Date.now() / 1000);
      const record: MarketRecord = {
        marketId: res.marketId,
        marketPda: res.marketPda,
        name: draft.question,
        chatId: ctx.chat?.id ?? 0,
        createdByUserId: ctx.from?.id ?? 0,
        createdByUsername: ctx.from?.username,
        authority: keypair.publicKey.toBase58(),
        startTs: now,
        endTs: now + draft.durationSecs,
        initialPriceBps: draft.initialPriceBps,
        depositUsdc: draft.depositUsdc ?? 0,
        signature: res.signature,
        createdAt: new Date().toISOString(),
      };
      if (storePath) addMarket(record, storePath);
      else addMarket(record);
      ctx.session.marketStep = undefined;
      ctx.session.marketDraft = undefined;
      await ctx.editMessageText(
        `🎉 *Market created!*\n\n"${record.name}"\n` +
          `Market ID: \`${record.marketId}\`\n` +
          `Starting YES price: ${formatPct(draft.initialPriceBps / 10000)}\n` +
          `Ends: ${fmtTs(record.endTs)}\n` +
          `Initial deposit: ${record.depositUsdc} mUSDC\n` +
          `Open in app: ${marketLink(record.marketId)}\n` +
          `Signature: \`${res.signature}\`\n${solscanTx(res.signature)}\n\n` +
          `Trade: /trade ${record.marketId} yes 5`,
        { parse_mode: "Markdown" },
      );
    } catch (e) {
      await ctx.editMessageText(`❌ Failed to create market: ${(e as Error).message}`);
    }
  });

  bot.callbackQuery(/^market:cancel$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    ctx.session.marketStep = undefined;
    ctx.session.marketDraft = undefined;
    await ctx.editMessageText("Market creation cancelled.");
  });

  // ---------------- /positions ----------------
  bot.command("positions", async (ctx) => {
    const chatId = ctx.chat?.id ?? 0;
    const records = storePath ? findMarketsByChat(chatId, storePath) : findMarketsByChat(chatId);
    if (records.length === 0) {
      await ctx.reply("No markets in this chat yet. Create one with /market first.");
      return;
    }
    try {
      const { connection } = getSigning();
      const owner = botPubkey();
      const lines: string[] = ["📋 *Bot wallet positions in this chat's markets*\n"];
      for (const rec of records) {
        const pos = await amm.getPosition(readOnly, connection, rec.marketPda, owner);
        if (!pos) {
          lines.push(`• ${rec.name} — market data not found on-chain`);
          continue;
        }
        const m = pos.market;
        const status = m.resolved
          ? `✅ resolved: ${m.winningSide === 1 ? "YES" : "NO"} won`
          : m.secondsRemaining > 0
            ? `⏳ live, ${formatPct(m.priceYes)} YES, ${formatDuration(m.secondsRemaining)} left`
            : "⌛ ended, not yet resolved";
        lines.push(
          `• *${rec.name}* (ID \`${rec.marketId}\`)\n` +
            `  ${status}\n` +
            `  YES: ${pos.yes} | NO: ${pos.no}` +
            (pos.lp ? ` | LP deposit: ${pos.lp.collateralDeposited} mUSDC` : ""),
        );
      }
      lines.push("\nℹ️ Trades are executed from the bot wallet (devnet). Claim winnings after resolving via /resolve.");
      await ctx.reply(lines.join("\n"), { parse_mode: "Markdown" });
    } catch (e) {
      await ctx.reply(`❌ Failed to read positions: ${(e as Error).message}`);
    }
  });

  // ---------------- /resolve ----------------
  bot.command("resolve", async (ctx) => {
    const args = (ctx.match as string).trim().split(/\s+/).filter(Boolean);
    if (args.length !== 2) {
      await ctx.reply("Format: /resolve <marketId> <yes|no>\nExample: /resolve 123456789 yes");
      return;
    }
    const [marketIdRaw, sideRaw] = args;
    const side = sideRaw.toLowerCase();
    if (side !== "yes" && side !== "no") {
      await ctx.reply("Result must be `yes` or `no`.");
      return;
    }
    const chatId = ctx.chat?.id ?? 0;
    const record = storePath ? findMarket(marketIdRaw, storePath) : findMarket(marketIdRaw);
    if (!record || record.chatId !== chatId) {
      await ctx.reply("❌ That market was not created in this chat - only this chat's markets can be resolved here.");
      return;
    }
    if (record.resolved) {
      await ctx.reply(`Market already resolved: ${record.winningSide?.toUpperCase()} won.`);
      return;
    }
    try {
      const { client } = getSigning();
      const market = await amm.fetchMarket(readOnly, record.marketPda);
      if (!market) {
        await ctx.reply("❌ Market not found on-chain.");
        return;
      }
      if (market.authority !== botPubkey()) {
        await ctx.reply("❌ This bot is not that market's authority, so it cannot resolve it.");
        return;
      }
      if (market.secondsRemaining > 0) {
        await ctx.reply(
          `❌ Market has not ended yet - ${formatDuration(market.secondsRemaining)} left (ends ${fmtTs(market.endTs)}).`,
        );
        return;
      }
      const { signature } = await amm.resolveMarket(client, record.marketPda, side);
      if (storePath) markResolved(record.marketId, side as "yes" | "no", signature, storePath);
      else markResolved(record.marketId, side as "yes" | "no", signature);
      let claimNote = "";
      try {
        const claim = await amm.claimWinnings(client, record.marketPda);
        claimNote += `\nWinnings claim: \`${claim.signature}\``;
      } catch (e) {
        claimNote += `\nWinnings claim failed/none: ${(e as Error).message}`;
      }
      try {
        const lp = await amm.claimLpResiduals(client, record.marketPda);
        claimNote += `\nLP residual claim: \`${lp.signature}\``;
      } catch (e) {
        claimNote += `\nLP residual claim failed/none: ${(e as Error).message}`;
      }
      await ctx.reply(
        `🏁 *Market resolved: ${side.toUpperCase()} won!*\n\n"${record.name}"\n` +
          `Resolve signature: \`${signature}\`\n${solscanTx(signature)}${claimNote}`,
        { parse_mode: "Markdown" },
      );
    } catch (e) {
      await ctx.reply(`❌ Resolve failed: ${(e as Error).message}`);
    }
  });

  // ---------------- Alur /market: tangkap jawaban teks ----------------
  bot.on("message:text", async (ctx) => {
    const step = ctx.session.marketStep;
    const draft = ctx.session.marketDraft;
    if (!step || !draft) return;
    const text = ctx.msg.text.trim();

    if (step === "question") {
      if (Buffer.byteLength(text, "utf8") < 1 || Buffer.byteLength(text, "utf8") > 64) {
        await ctx.reply("Question must be 1–64 characters. Try again (or /batal).");
        return;
      }
      draft.question = text;
      ctx.session.marketStep = "duration";
      await ctx.reply("⏱️ How long should the market run? Send the duration in **hours** (example: `24` for 1 day, minimum 0.1 hours).", {
        parse_mode: "Markdown",
      });
      return;
    }
    if (step === "duration") {
      const hours = Number(text.replace(",", "."));
      if (!Number.isFinite(hours) || hours <= 0) {
        await ctx.reply("Duration must be a number of hours > 0. Try again (or /batal).");
        return;
      }
      const secs = Math.floor(hours * 3600);
      if (secs < MIN_DURATION_SECS) {
        await ctx.reply(`Minimum duration is ${MIN_DURATION_SECS} seconds (0.1 hours). Try again.`);
        return;
      }
      draft.durationSecs = secs;
      ctx.session.marketStep = "price";
      await ctx.reply("📈 What is the starting YES price in percent? Send a number 1–99 (example: `50`).", {
        parse_mode: "Markdown",
      });
      return;
    }
    if (step === "price") {
      const pct = Number(text.replace(",", "."));
      if (!Number.isFinite(pct) || pct < 1 || pct > 99) {
        await ctx.reply("Starting price must be 1–99 (%). Try again (or /batal).");
        return;
      }
      draft.initialPriceBps = Math.round(pct * 100);
      ctx.session.marketStep = "deposit";
      await ctx.reply(
        "💧 How much initial liquidity deposit in mUSDC? Send a number (example: `50`, or `0` for no seed). " +
          "The first deposit calibrates the market's liquidity.",
        { parse_mode: "Markdown" },
      );
      return;
    }
    if (step === "deposit") {
      const dep = Number(text.replace(",", "."));
      if (!Number.isFinite(dep) || dep < 0) {
        await ctx.reply("Deposit must be a number ≥ 0 (mUSDC). Try again (or /batal).");
        return;
      }
      draft.depositUsdc = dep;
      ctx.session.marketStep = undefined;
      const kb = new InlineKeyboard().text("✅ Yes, create market", "market:confirm").text("❌ Cancel", "market:cancel");
      await ctx.reply(
        `📋 *Market summary*\n\n` +
          `Question: ${draft.question}\n` +
          `Duration: ${formatDuration(draft.durationSecs ?? 0)}\n` +
          `Starting YES price: ${formatPct((draft.initialPriceBps ?? 5000) / 10000)}\n` +
          `Initial deposit: ${dep} mUSDC\n\nCreate this market? (created + resolved by the bot wallet, devnet)`,
        { parse_mode: "Markdown", reply_markup: kb },
      );
      return;
    }
  });

  return bot;
}
