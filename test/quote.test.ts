import { test } from "node:test";
import assert from "node:assert/strict";
import {
  feeAdjustedAmountIn,
  feeAdjustedOutput,
  minOutputWithSlippage,
  buildBuyQuote,
  buildSellQuote,
  humanToRaw,
  rawToHuman,
  isExpiringSoon,
  secondsRemaining,
} from "../src/amm/quote.ts";

// Aturan spec §4.2: quote di amountIn x 0,98 (fee 2%), lalu slippage 1%.
test("fee-adjusted buy quote: 5 mUSDC -> quote di 4,9 lalu minOutput -1%", () => {
  const amountInRaw = humanToRaw(5); // 5_000_000
  assert.equal(amountInRaw, 5_000_000);
  assert.equal(feeAdjustedAmountIn(amountInRaw), 4_900_000);

  // Estimasi output kurva (misal dari estimateSwapOutput) = 8_794_849 unit (angka smoke test).
  const q = buildBuyQuote(amountInRaw, 8_794_849);
  assert.equal(q.feeAdjustedInRaw, 4_900_000);
  assert.equal(q.estimatedOutputRaw, 8_794_849);
  assert.equal(q.minOutputRaw, Math.floor(8_794_849 * 0.99));
  // Urutan wajib: minOutput dihitung dari output, BUKAN dari input.
  assert.ok(q.minOutputRaw < q.estimatedOutputRaw);
  assert.ok(q.feeAdjustedInRaw < q.amountInRaw);
});

test("fee-adjusted sell quote: potong 2% dari output, baru slippage 1%", () => {
  const q = buildSellQuote(1_000_000, 1_000_000);
  assert.equal(q.feeAdjustedOutputRaw, 980_000);
  assert.equal(q.minOutputRaw, Math.floor(980_000 * 0.99));
});

test("fee helpers: nol tetap nol, tanpa pembulatan ke atas", () => {
  assert.equal(feeAdjustedAmountIn(0), 0);
  assert.equal(feeAdjustedOutput(0), 0);
  assert.equal(minOutputWithSlippage(0), 0);
  assert.equal(feeAdjustedAmountIn(1), 0); // 1 micro x 0,98 -> floor 0
  assert.equal(minOutputWithSlippage(101), 99); // floor(101 x 0,99)
});

test("human/raw conversion 6 desimal", () => {
  assert.equal(humanToRaw(5), 5_000_000);
  assert.equal(humanToRaw(0.5), 500_000);
  assert.equal(rawToHuman(5_000_000), 5);
});

test("expiring soon: <1 jam atau <10% durasi tersisa", () => {
  const now = 1_700_000_000;
  // Total 24 jam, sisa 30 menit -> soon.
  assert.equal(isExpiringSoon(now + 1800, now - 86400 + 1800, now), true);
  // Total 24 jam, sisa 12 jam -> belum soon.
  assert.equal(isExpiringSoon(now + 43200, now - 43200, now), false);
  // Total 2 jam, sisa 10 menit (<10% dari 2 jam = 12 mnt) -> soon.
  assert.equal(isExpiringSoon(now + 600, now - 6600, now), true);
  // Sudah berakhir -> soon.
  assert.equal(isExpiringSoon(now - 10, now - 3600, now), true);
  assert.equal(secondsRemaining(now + 100, now), 100);
  assert.equal(secondsRemaining(now - 5, now), 0);
});
