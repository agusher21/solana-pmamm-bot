// Klaim faucet mUSDC pm-AMM untuk pubkey bot (devnet).
// Per spec §2: respons HTTP bisa hang -> AbortController timeout 60 dtk,
// lalu verifikasi saldo on-chain; kalau saldo naik, anggap sukses.
// Jangan retry buta (1 klaim/wallet/jam, 429).
// Pakai: node scripts/claim-faucet.cjs [pubkey]
"use strict";

const fs = require("fs");
const path = require("path");
const { Connection, PublicKey } = require("@solana/web3.js");
const { getAssociatedTokenAddress } = require("@solana/spl-token");
const pmamm = require("../src/amm/pmamm.cjs");

const FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";
const TIMEOUT_MS = 60_000;

async function musdcBalance(conn, pubkey) {
  const ata = await getAssociatedTokenAddress(pmamm.MUSDC_MINT, pubkey);
  try {
    const bal = await conn.getTokenAccountBalance(ata);
    return Number(bal.value.amount) / 1e6;
  } catch {
    return 0;
  }
}

async function main() {
  const walletPath = path.join(__dirname, "..", "data", "bot-wallet.json");
  const kp = pmamm.loadKeypair(walletPath);
  const pubkey = kp.publicKey;
  const argPubkey = process.argv[2];
  if (argPubkey && argPubkey !== pubkey.toBase58()) {
    throw new Error("Argumen pubkey tidak cocok dengan data/bot-wallet.json — klaim hanya untuk wallet bot.");
  }
  const conn = pmamm.makeConnection();
  const before = await musdcBalance(conn, pubkey);
  console.log(`pubkey: ${pubkey.toBase58()}`);
  console.log(`saldo mUSDC sebelum klaim: ${before}`);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let httpOk = false;
  let httpBody = "";
  try {
    const res = await fetch(FAUCET_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: pubkey.toBase58() }),
      signal: ctrl.signal,
    });
    httpBody = await res.text();
    console.log(`faucet HTTP ${res.status}: ${httpBody.slice(0, 300)}`);
    httpOk = res.ok;
  } catch (e) {
    console.log(`faucet HTTP tidak kembali dalam ${TIMEOUT_MS / 1000} dtk (${e.name}) — cek saldo on-chain...`);
  } finally {
    clearTimeout(timer);
  }

  // Verifikasi on-chain (beri waktu propagasi; cek sampai 3x).
  let after = before;
  for (let i = 0; i < 3; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    after = await musdcBalance(conn, pubkey);
    console.log(`saldo mUSDC on-chain (cek ${i + 1}): ${after}`);
    if (after > before) break;
  }
  const sol = await conn.getBalance(pubkey);
  console.log(`saldo SOL on-chain: ${sol / 1e9} (diharapkan 0 — drip SOL faucet mati, spec §2)`);
  if (after > before) {
    console.log(`FAUCET OK: +${after - before} mUSDC (HTTP ok=${httpOk})`);
    fs.appendFileSync(
      path.join(__dirname, "..", "data", "receipts.log"),
      `[${new Date().toISOString()}] faucet claim pubkey=${pubkey.toBase58()} before=${before} after=${after} http=${httpBody.slice(0, 200)}\n`,
    );
  } else {
    console.log("FAUCET BELUM TERBUKTI: saldo tidak naik. Jangan retry buta — cek rate limit (1/jam) lalu ulangi nanti.");
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error("FAILED:", e.message);
  process.exit(1);
});
