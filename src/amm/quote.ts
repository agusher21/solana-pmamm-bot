// Quote math murni (tanpa I/O) — aturan dari INTEGRATION_SPEC.md §4.2 + §6:
// - estimateSwapOutput itu FEE-UNAWARE: quote dulu di amountIn x 0,98 (fee 2%),
//   lalu slippage 1% untuk minOutput.
// - send.swap pakai RAW 6-desimal (micro mUSDC); send.* lain pakai human units.
// - Harga makin sensitif menjelang endTs (L_eff menyusut) -> peringatan trade.
import { SWAP_FEE_BPS, SLIPPAGE_BPS, MUSDC_DECIMALS } from "./constants.js";

/** Potong fee 2% dari input beli: amountIn x (1 - fee). */
export function feeAdjustedAmountIn(amountInRaw: number, feeBps: number = SWAP_FEE_BPS): number {
  if (amountInRaw <= 0) return 0;
  return Math.floor((amountInRaw * (10000 - feeBps)) / 10000);
}

/** Potong fee 2% dari output jual (fee dipotong dari output kurva saat jual). */
export function feeAdjustedOutput(outputRaw: number, feeBps: number = SWAP_FEE_BPS): number {
  if (outputRaw <= 0) return 0;
  return Math.floor((outputRaw * (10000 - feeBps)) / 10000);
}

/** minOutput setelah slippage: output x (1 - slippage). */
export function minOutputWithSlippage(outputRaw: number, slippageBps: number = SLIPPAGE_BPS): number {
  if (outputRaw <= 0) return 0;
  return Math.floor((outputRaw * (10000 - slippageBps)) / 10000);
}

export interface BuyQuote {
  /** Input mentah yang dikirim ke swap (micro mUSDC). */
  amountInRaw: number;
  /** Input setelah potong fee 2% — yang di-quote ke estimateSwapOutput. */
  feeAdjustedInRaw: number;
  /** Output kurva (estimasi token YES/NO yang diterima, raw). */
  estimatedOutputRaw: number;
  /** minOutput yang dikirim ke swap (output - slippage 1%). */
  minOutputRaw: number;
}

/**
 * Rakit quote BELI dari output kurva yang sudah dihitung estimateSwapOutput
 * pada feeAdjustedInRaw. Urutan WAJIB: fee dulu, baru slippage.
 */
export function buildBuyQuote(amountInRaw: number, estimatedOutputRaw: number): BuyQuote {
  const feeAdjustedInRaw = feeAdjustedAmountIn(amountInRaw);
  const minOutputRaw = minOutputWithSlippage(estimatedOutputRaw);
  return { amountInRaw, feeAdjustedInRaw, estimatedOutputRaw, minOutputRaw };
}

export interface SellQuote {
  amountInRaw: number;
  estimatedOutputRaw: number;
  /** Output setelah potong fee 2% (jual), sebelum slippage. */
  feeAdjustedOutputRaw: number;
  minOutputRaw: number;
}

/** Rakit quote JUAL: output kurva -> potong fee 2% -> potong slippage 1%. */
export function buildSellQuote(amountInRaw: number, estimatedOutputRaw: number): SellQuote {
  const feeAdjustedOutputRaw = feeAdjustedOutput(estimatedOutputRaw);
  const minOutputRaw = minOutputWithSlippage(feeAdjustedOutputRaw);
  return { amountInRaw, estimatedOutputRaw, feeAdjustedOutputRaw, minOutputRaw };
}

/** Human mUSDC -> raw micro-unit (6 desimal). */
export function humanToRaw(human: number): number {
  return Math.floor(human * 10 ** MUSDC_DECIMALS);
}

/** Raw micro-unit -> human mUSDC. */
export function rawToHuman(raw: number): number {
  return raw / 10 ** MUSDC_DECIMALS;
}

/** Sisa detik sampai market berakhir (tidak negatif). */
export function secondsRemaining(endTs: number, nowSecs: number = Math.floor(Date.now() / 1000)): number {
  return Math.max(0, endTs - nowSecs);
}

/**
 * Market "hampir berakhir" -> harga sangat sensitif (L_eff menyusut).
 * Peringatan tampil di /trade bila sisa < 1 jam ATAU < 10% dari total durasi.
 */
export function isExpiringSoon(
  endTs: number,
  startTs: number,
  nowSecs: number = Math.floor(Date.now() / 1000),
): boolean {
  const remaining = secondsRemaining(endTs, nowSecs);
  if (remaining <= 0) return true;
  if (remaining < 3600) return true;
  const total = Math.max(1, endTs - startTs);
  return remaining / total < 0.1;
}

/** Format durasi detik jadi "2j 15m" / "45m" / "30d". */
export function formatDuration(secs: number): string {
  if (secs < 60) return `${secs}d`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m`;
  if (secs < 86400) {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    return m ? `${h}j ${m}m` : `${h}j`;
  }
  return `${(secs / 86400).toFixed(1)} hari`;
}

/** Format harga 0..1 jadi "82,4%". */
export function formatPct(price: number): string {
  return `${(price * 100).toFixed(1).replace(".", ",")}%`;
}
