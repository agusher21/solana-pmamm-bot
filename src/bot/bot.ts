// Bot Telegram pm-AMM (grammy) — market YES/NO di Solana devnet.
// Design (spec §4 + §5): SATU keypair treasury bot adalah authority semua
// market yang dibuat via /market, jadi bot juga yang bisa /resolve.
// Trade dieksekusi dari dompet bot (devnet, mUSDC faucet — bukan dana nyata).
// TIDAK ADA notifikasi on-chain: harga/posisi dibaca on-demand (polling baca),
// bukan push.
import { createRequire } from "node:module";
import { Bot, InlineKeyboard, session, type Context } from "grammy";
import { addMarket, findMarket, findMarketsByChat, markResolved, type MarketRecord } from "../amm/store.js";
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
  return new Date(ts * 1000).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" });
}

const HELP_TEXT =
  "🤖 *Bot Market Prediksi pm-AMM (Solana devnet)*\n\n" +
  "Perintah:\n" +
  "/market — buat market YES/NO baru (bot pandu langkahnya)\n" +
  "/trade <id> <yes|no> <jumlah mUSDC> — beli YES/NO di market\n" +
  "/positions — lihat posisi YES/NO + LP dompet bot di market chat ini\n" +
  "/resolve <id> <yes|no> — resolve market (hanya market chat ini, setelah berakhir)\n" +
  "/saldo — saldo SOL + mUSDC dompet bot\n" +
  "/batal — batalkan pembuatan market yang sedang berjalan\n\n" +
  "⚠️ Devnet saja — mUSDC di sini bukan uang sungguhan. " +
  "Market hanya bisa di-resolve oleh pembuatnya (bot ini). " +
  "Harga makin sensitif menjelang market berakhir.";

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
  const rpcUrl = cfg.rpcUrl ?? pmamm.RPC_URL;
  const storePath = cfg.storePath;
  const readOnly = pmamm.createReadOnlyClient(rpcUrl);

  let signing: ReturnType<typeof pmamm.createSigningClient> | null = null;
  let signingError: string | null = null;
  function getSigning() {
    if (signing) return signing;
    if (signingError) throw new Error(signingError);
    if (!cfg.walletPath) {
      throw new Error("Dompet bot belum dikonfigurasi (WALLET_PATH kosong di .env).");
    }
    try {
      signing = pmamm.createSigningClient(cfg.walletPath, rpcUrl);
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
      "Halo! 👋 Saya bot market prediksi YES/NO di Solana devnet (pm-AMM).\n\n" +
        "Buat market dengan /market, beli YES/NO dengan /trade, cek posisi dengan /positions.\n\n" +
        "Ketik /help untuk daftar perintah.",
    );
  });

  bot.command("help", async (ctx) => {
    await ctx.reply(HELP_TEXT, { parse_mode: "Markdown" });
  });

  bot.command("batal", async (ctx) => {
    ctx.session.marketStep = undefined;
    ctx.session.marketDraft = undefined;
    await ctx.reply("Pembuatan market dibatalkan. Ketik /market untuk mulai lagi.");
  });

  // ---------------- /market: alur interaktif ----------------
  bot.command("market", async (ctx) => {
    try {
      getSigning(); // pastikan dompet ada sebelum mulai alur
    } catch (e) {
      await ctx.reply(`❌ Tidak bisa buat market: ${(e as Error).message}`);
      return;
    }
    ctx.session.marketDraft = {};
    ctx.session.marketStep = "question";
    await ctx.reply("📝 *Buat market baru*\n\nKirim pertanyaan marketnya (1–64 karakter).\nContoh: `Apakah SOL > $300 akhir Desember?`", {
      parse_mode: "Markdown",
    });
  });

  bot.command("saldo", async (ctx) => {
    try {
      const { connection } = getSigning();
      const balances = await pmamm.getBalances(connection, botPubkey());
      await ctx.reply(
        `💰 *Saldo dompet bot*\n\nSOL: ${balances.sol}\n` +
          `mUSDC: ${balances.musdc}\n\nPubkey:\`${botPubkey()}\``,
        { parse_mode: "Markdown" },
      );
    } catch (e) {
      await ctx.reply(`❌ Gagal cek saldo: ${(e as Error).message}`);
    }
  });

  // ---------------- /trade ----------------
  bot.command("trade", async (ctx) => {
    const args = (ctx.match as string).trim().split(/\s+/).filter(Boolean);
    if (args.length !== 3) {
      await ctx.reply("Format: /trade <marketId> <yes|no> <jumlah mUSDC>\nContoh: /trade 123456789 yes 5");
      return;
    }
    const [marketIdRaw, sideRaw, amountRaw] = args;
    const side = sideRaw.toLowerCase();
    if (side !== "yes" && side !== "no") {
      await ctx.reply("Sisi harus `yes` atau `no`.");
      return;
    }
    const amount = Number(amountRaw);
    if (!Number.isFinite(amount) || amount <= 0) {
      await ctx.reply("Jumlah harus angka > 0 (mUSDC).");
      return;
    }
    const record = storePath ? findMarket(marketIdRaw, storePath) : findMarket(marketIdRaw);
    if (!record) {
      await ctx.reply(`❌ Market ${marketIdRaw} tidak dikenal bot ini. Buat dulu dengan /market.`);
      return;
    }
    try {
      const quote = await pmamm.quoteBuy(readOnly, record.marketPda, side, amount);
      const m = quote.market;
      if (m.resolved) {
        await ctx.reply("❌ Market sudah di-resolve, tidak bisa trade lagi.");
        return;
      }
      if (m.secondsRemaining <= 0) {
        await ctx.reply("❌ Market sudah berakhir, tidak bisa trade lagi.");
        return;
      }
      const warn = isExpiringSoon(m.endTs, m.startTs)
        ? "\n\n⚠️ *Market hampir berakhir — harga sangat sensitif!* Quote bisa bergeser cepat, pertimbangkan jumlah kecil."
        : "";
      const kb = new InlineKeyboard()
        .text("✅ Ya, beli", `trade:${record.marketId}:${side}:${amount}`)
        .text("❌ Batal", "trade:cancel");
      await ctx.reply(
        `📊 *Quote trade*\n\n` +
          `Market: ${m.name}\n` +
          `Harga YES sekarang: ${formatPct(m.priceYes)}\n` +
          `Beli: ${side.toUpperCase()} senilai ${amount} mUSDC\n` +
          `Perkiraan diterima: ~${(quote.estimatedOutputRaw / 1e6).toFixed(4)} ${side.toUpperCase()} (setelah fee 2%)\n` +
          `Harga setelah trade: ${formatPct(quote.priceAfter)}\n` +
          `Berakhir: ${fmtTs(m.endTs)} (${formatDuration(m.secondsRemaining)} lagi)${warn}\n\n` +
          `Lanjut beli?`,
        { parse_mode: "Markdown", reply_markup: kb },
      );
    } catch (e) {
      await ctx.reply(`❌ Gagal hitung quote: ${(e as Error).message}`);
    }
  });

  bot.callbackQuery(/^trade:(.+)$/, async (ctx) => {
    const payload = ctx.match[1];
    await ctx.answerCallbackQuery();
    if (payload === "cancel") {
      await ctx.editMessageText("Trade dibatalkan.");
      return;
    }
    const [, marketId, side, amountStr] = payload.split(":");
    const amount = Number(amountStr);
    const record = storePath ? findMarket(marketId, storePath) : findMarket(marketId);
    if (!record) {
      await ctx.editMessageText("❌ Market tidak ditemukan.");
      return;
    }
    try {
      const { client } = getSigning();
      // Quote ulang fresh sesaat sebelum kirim (harga bergerak).
      const quote = await pmamm.quoteBuy(readOnly, record.marketPda, side, amount);
      if (quote.market.resolved || quote.market.secondsRemaining <= 0) {
        await ctx.editMessageText("❌ Market sudah berakhir / di-resolve. Trade dibatalkan.");
        return;
      }
      const direction = side === "yes" ? "usdcToYes" : "usdcToNo";
      const { signature } = await pmamm.swap(
        client,
        record.marketPda,
        direction,
        quote.amountInRaw,
        quote.minOutputRaw,
      );
      await ctx.editMessageText(
        `✅ *Trade berhasil!*\n\nBeli ${side.toUpperCase()} ${amount} mUSDC di "${record.name}".\n` +
          `Signature: \`${signature}\`\n${solscanTx(signature)}`,
        { parse_mode: "Markdown" },
      );
    } catch (e) {
      await ctx.editMessageText(`❌ Trade gagal: ${(e as Error).message}`);
    }
  });

  bot.callbackQuery(/^market:confirm$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const draft = ctx.session.marketDraft;
    if (!draft?.question || !draft.durationSecs || !draft.initialPriceBps) {
      await ctx.editMessageText("❌ Data market tidak lengkap. Ulangi dengan /market.");
      return;
    }
    try {
      const { client, keypair } = getSigning();
      const res = await pmamm.createMarket(client, {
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
        `🎉 *Market dibuat!*\n\n"${record.name}"\n` +
          `Market ID: \`${record.marketId}\`\n` +
          `Harga awal YES: ${formatPct(draft.initialPriceBps / 10000)}\n` +
          `Berakhir: ${fmtTs(record.endTs)}\n` +
          `Deposit awal: ${record.depositUsdc} mUSDC\n` +
          `Buka di app: ${marketLink(record.marketId)}\n` +
          `Signature: \`${res.signature}\`\n${solscanTx(res.signature)}\n\n` +
          `Trade: /trade ${record.marketId} yes 5`,
        { parse_mode: "Markdown" },
      );
    } catch (e) {
      await ctx.editMessageText(`❌ Gagal buat market: ${(e as Error).message}`);
    }
  });

  bot.callbackQuery(/^market:cancel$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    ctx.session.marketStep = undefined;
    ctx.session.marketDraft = undefined;
    await ctx.editMessageText("Pembuatan market dibatalkan.");
  });

  // ---------------- /positions ----------------
  bot.command("positions", async (ctx) => {
    const chatId = ctx.chat?.id ?? 0;
    const records = storePath ? findMarketsByChat(chatId, storePath) : findMarketsByChat(chatId);
    if (records.length === 0) {
      await ctx.reply("Belum ada market di chat ini. Buat dulu dengan /market.");
      return;
    }
    try {
      const { connection } = getSigning();
      const owner = botPubkey();
      const lines: string[] = ["📋 *Posisi dompet bot di market chat ini*\n"];
      for (const rec of records) {
        const pos = await pmamm.getPosition(readOnly, connection, rec.marketPda, owner);
        if (!pos) {
          lines.push(`• ${rec.name} — data market tidak ditemukan on-chain`);
          continue;
        }
        const m = pos.market;
        const status = m.resolved
          ? `✅ resolve: ${m.winningSide === 1 ? "YES" : "NO"} menang`
          : m.secondsRemaining > 0
            ? `⏳ live, ${formatPct(m.priceYes)} YES, ${formatDuration(m.secondsRemaining)} lagi`
            : "⌛ berakhir, belum di-resolve";
        lines.push(
          `• *${rec.name}* (ID \`${rec.marketId}\`)\n` +
            `  ${status}\n` +
            `  YES: ${pos.yes} | NO: ${pos.no}` +
            (pos.lp ? ` | LP deposit: ${pos.lp.collateralDeposited} mUSDC` : ""),
        );
      }
      lines.push("\nℹ️ Trade dieksekusi dari dompet bot (devnet). Klaim kemenangan setelah resolve via /resolve.");
      await ctx.reply(lines.join("\n"), { parse_mode: "Markdown" });
    } catch (e) {
      await ctx.reply(`❌ Gagal baca posisi: ${(e as Error).message}`);
    }
  });

  // ---------------- /resolve ----------------
  bot.command("resolve", async (ctx) => {
    const args = (ctx.match as string).trim().split(/\s+/).filter(Boolean);
    if (args.length !== 2) {
      await ctx.reply("Format: /resolve <marketId> <yes|no>\nContoh: /resolve 123456789 yes");
      return;
    }
    const [marketIdRaw, sideRaw] = args;
    const side = sideRaw.toLowerCase();
    if (side !== "yes" && side !== "no") {
      await ctx.reply("Hasil harus `yes` atau `no`.");
      return;
    }
    const chatId = ctx.chat?.id ?? 0;
    const record = storePath ? findMarket(marketIdRaw, storePath) : findMarket(marketIdRaw);
    if (!record || record.chatId !== chatId) {
      await ctx.reply("❌ Market itu bukan dibuat di chat ini — hanya market chat ini yang bisa di-resolve di sini.");
      return;
    }
    if (record.resolved) {
      await ctx.reply(`Market sudah di-resolve: ${record.winningSide?.toUpperCase()} menang.`);
      return;
    }
    try {
      const { client } = getSigning();
      const market = await pmamm.fetchMarket(readOnly, record.marketPda);
      if (!market) {
        await ctx.reply("❌ Market tidak ditemukan on-chain.");
        return;
      }
      if (market.authority !== botPubkey()) {
        await ctx.reply("❌ Bot ini bukan authority market tersebut, jadi tidak bisa me-resolve.");
        return;
      }
      if (market.secondsRemaining > 0) {
        await ctx.reply(
          `❌ Market belum berakhir — tersisa ${formatDuration(market.secondsRemaining)} (berakhir ${fmtTs(market.endTs)}).`,
        );
        return;
      }
      const { signature } = await pmamm.resolveMarket(client, record.marketPda, side);
      if (storePath) markResolved(record.marketId, side as "yes" | "no", signature, storePath);
      else markResolved(record.marketId, side as "yes" | "no", signature);
      let claimNote = "";
      try {
        const claim = await pmamm.claimWinnings(client, record.marketPda);
        claimNote += `\nKlaim kemenangan: \`${claim.signature}\``;
      } catch (e) {
        claimNote += `\nKlaim kemenangan gagal/nihil: ${(e as Error).message}`;
      }
      try {
        const lp = await pmamm.claimLpResiduals(client, record.marketPda);
        claimNote += `\nKlaim sisa LP: \`${lp.signature}\``;
      } catch (e) {
        claimNote += `\nKlaim sisa LP gagal/nihil: ${(e as Error).message}`;
      }
      await ctx.reply(
        `🏁 *Market di-resolve: ${side.toUpperCase()} menang!*\n\n"${record.name}"\n` +
          `Resolve signature: \`${signature}\`\n${solscanTx(signature)}${claimNote}`,
        { parse_mode: "Markdown" },
      );
    } catch (e) {
      await ctx.reply(`❌ Resolve gagal: ${(e as Error).message}`);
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
        await ctx.reply("Pertanyaan harus 1–64 karakter. Coba lagi (atau /batal).");
        return;
      }
      draft.question = text;
      ctx.session.marketStep = "duration";
      await ctx.reply("⏱️ Berapa lama market berjalan? Kirim durasi dalam **jam** (contoh: `24` untuk 1 hari, minimal 0,1 jam).", {
        parse_mode: "Markdown",
      });
      return;
    }
    if (step === "duration") {
      const hours = Number(text.replace(",", "."));
      if (!Number.isFinite(hours) || hours <= 0) {
        await ctx.reply("Durasi harus angka jam > 0. Coba lagi (atau /batal).");
        return;
      }
      const secs = Math.floor(hours * 3600);
      if (secs < MIN_DURATION_SECS) {
        await ctx.reply(`Durasi minimum ${MIN_DURATION_SECS} detik (0,1 jam). Coba lagi.`);
        return;
      }
      draft.durationSecs = secs;
      ctx.session.marketStep = "price";
      await ctx.reply("📈 Harga awal YES berapa persen? Kirim angka 1–99 (contoh: `50`).", {
        parse_mode: "Markdown",
      });
      return;
    }
    if (step === "price") {
      const pct = Number(text.replace(",", "."));
      if (!Number.isFinite(pct) || pct < 1 || pct > 99) {
        await ctx.reply("Harga awal harus 1–99 (%). Coba lagi (atau /batal).");
        return;
      }
      draft.initialPriceBps = Math.round(pct * 100);
      ctx.session.marketStep = "deposit";
      await ctx.reply(
        "💧 Deposit likuiditas awal berapa mUSDC? Kirim angka (contoh: `50`, atau `0` tanpa seed). " +
          "Deposit pertama mengkalibrasi likuiditas market.",
        { parse_mode: "Markdown" },
      );
      return;
    }
    if (step === "deposit") {
      const dep = Number(text.replace(",", "."));
      if (!Number.isFinite(dep) || dep < 0) {
        await ctx.reply("Deposit harus angka ≥ 0 (mUSDC). Coba lagi (atau /batal).");
        return;
      }
      draft.depositUsdc = dep;
      ctx.session.marketStep = undefined;
      const kb = new InlineKeyboard().text("✅ Ya, buat market", "market:confirm").text("❌ Batal", "market:cancel");
      await ctx.reply(
        `📋 *Ringkasan market*\n\n` +
          `Pertanyaan: ${draft.question}\n` +
          `Durasi: ${formatDuration(draft.durationSecs ?? 0)}\n` +
          `Harga awal YES: ${formatPct((draft.initialPriceBps ?? 5000) / 10000)}\n` +
          `Deposit awal: ${dep} mUSDC\n\nBuat market ini? (dibuat + di-resolve oleh dompet bot, devnet)`,
        { parse_mode: "Markdown", reply_markup: kb },
      );
      return;
    }
  });

  return bot;
}
