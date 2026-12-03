// Verifikasi build keempat instruksi unsigned dari kode bot (src/amm/pmamm.cjs).
// TANPA mengirim tx, TANPA butuh SOL — membuktikan jalur integrasi sampai
// langkah signing. Butuh akses RPC devnet (baca program + market).
// Pakai: node scripts/verify-instructions.cjs
"use strict";

const pmamm = require("../src/amm/pmamm.cjs");

async function main() {
  console.log("=== verify unsigned instructions (no tx sent) ===");
  const client = pmamm.createReadOnlyClient();
  const conn = pmamm.makeConnection();

  const prog = await conn.getAccountInfo(pmamm.PROGRAM_ID);
  console.log(`program executable=${prog.executable} lamports=${prog.lamports}`);

  // Ambil satu market live sebagai target ix swap/resolve/deposit.
  const markets = await pmamm.fetchAllMarkets(client);
  const now = Math.floor(Date.now() / 1000);
  const live = markets.filter((m) => !m.resolved && m.endTs > now);
  console.log(`fetchAllMarkets: ${markets.length} total, ${live.length} live`);
  const target = live.length ? live[0] : markets[0];
  console.log(`target market: id=${target.marketId} "${target.name}" YES=${(target.priceYes * 100).toFixed(1)}%`);

  // Quote live via kode bot (fee-adjusted).
  const quote = await pmamm.quoteBuy(client, target.marketPda, "yes", 5);
  console.log(
    `quoteBuy 5 mUSDC YES: in=${quote.amountInRaw} feeAdjusted=${quote.feeAdjustedInRaw} ` +
      `estOut=${quote.estimatedOutputRaw} minOut=${quote.minOutputRaw} priceAfter=${(quote.priceAfter * 100).toFixed(2)}%`,
  );

  const ixs = await pmamm.buildUnsignedInstructions(client, target.marketPda);
  let ok = true;
  for (const ix of ixs) {
    const isProgram = ix.programId === pmamm.PROGRAM_ID.toBase58();
    console.log(`ix.${ix.name}: program=${ix.programId.slice(0, 4)}… keys=${ix.keys} dataLen=${ix.dataLen} programMatch=${isProgram}`);
    if (!isProgram || ix.keys <= 0 || ix.dataLen <= 0) ok = false;
  }
  if (ixs.length !== 4) ok = false;
  console.log(ok ? "=== VERIFY OK: 4 instruksi unsigned berhasil di-build ===" : "=== VERIFY GAGAL ===");
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error("FAILED:", e.stack || e.message);
  process.exit(1);
});
