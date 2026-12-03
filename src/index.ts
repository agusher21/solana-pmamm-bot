// Entry point bot Telegram pm-AMM (Solana devnet).
// HANYA jalan kalau BOT_TOKEN ada di .env; kalau tidak ada, print pesan jelas
// lalu exit 0 — jangan crash, jangan loop retry.
import "dotenv/config";
import { createBot } from "./bot/bot.js";
import { DEVNET_CONFIG, assertDevnet } from "./amm/constants.js";

const token = process.env.BOT_TOKEN?.trim();

if (!token) {
  console.log("BOT_TOKEN belum diisi — bot tidak jalan, isi via Secure Vault");
  console.log("Cara: buat bot di @BotFather, simpan token ke .env sebagai BOT_TOKEN=<token>");
  process.exit(0);
}

try {
  assertDevnet({
    rpcUrl: process.env.SOLANA_RPC_URL ?? DEVNET_CONFIG.rpcUrl,
    programId: process.env.PM_AMM_PROGRAM_ID ?? DEVNET_CONFIG.programId,
    mint: process.env.MUSDC_MINT ?? DEVNET_CONFIG.mint,
  });
} catch (e) {
  console.error(`Guard devnet gagal: ${(e as Error).message}`);
  process.exit(1);
}

const walletPath = process.env.WALLET_PATH?.trim() || undefined;
if (!walletPath) {
  console.warn("WALLET_PATH belum diisi — /market, /trade, /resolve tidak bisa jalan (baca saja tetap bisa).");
}

const bot = createBot({
  token,
  walletPath,
  rpcUrl: process.env.SOLANA_RPC_URL ?? DEVNET_CONFIG.rpcUrl,
});

bot.catch((err) => {
  console.error("Error bot:", err);
});

bot.start();
console.log("Bot Telegram pm-AMM jalan (devnet). Tekan Ctrl+C untuk berhenti.");
