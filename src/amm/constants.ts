// Konstanta pm-AMM devnet — terverifikasi LIVE 3 Des 2026 (INTEGRATION_SPEC.md §1).
// Program ID SAMA dengan mainnet: satu-satunya pembeda adalah RPC + mint.
// JANGAN ubah nilai-nilai ini tanpa verifikasi on-chain ulang.
export const RPC_URL = "https://api.devnet.solana.com";
export const PROGRAM_ID = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";
export const MUSDC_MINT = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";
export const PROTOCOL_DAO = "4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph";
export const FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";

/** Fee swap 2% (SWAP_FEE_BPS = 200 di program). */
export const SWAP_FEE_BPS = 200;
/** Slippage default 1% untuk minOutput. */
export const SLIPPAGE_BPS = 100;
/** Desimal mUSDC. */
export const MUSDC_DECIMALS = 6;
/** Ukuran akun Market layout saat ini (untuk fetchAllMarkets filter). */
export const MARKET_ACCOUNT_SIZE = 443;
/** Durasi minimum market on-chain (detik). */
export const MIN_DURATION_SECS = 300;
/** Harga awal valid (bps): 1%..99% YES. */
export const MIN_PRICE_BPS = 100;
export const MAX_PRICE_BPS = 9900;

/** Mint USDC mainnet — TIDAK BOLEH muncul di konfigurasi bot ini. */
export const MAINNET_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
/** Host RPC mainnet — TIDAK BOLEH dipakai. */
export const MAINNET_RPC_HOSTS = ["api.mainnet-beta.solana.com", "mainnet"] as const;

export interface DevnetConfig {
  rpcUrl: string;
  programId: string;
  mint: string;
}

/**
 * Guard devnet: tolak jalan kalau ada nilai mainnet / nilai bukan-devnet.
 * Dipanggil sebelum client pm-AMM dibuat — di index.ts, di pmamm.cjs, dan di test.
 */
export function assertDevnet(cfg: DevnetConfig): void {
  const { rpcUrl, programId, mint } = cfg;
  if (!rpcUrl || typeof rpcUrl !== "string") throw new Error("Guard devnet: RPC URL kosong");
  const lower = rpcUrl.toLowerCase();
  if (lower.includes("mainnet") || lower.includes("mainnet-beta")) {
    throw new Error(`Guard devnet: RPC mainnet ditolak: ${rpcUrl}`);
  }
  if (!lower.includes("devnet")) {
    throw new Error(`Guard devnet: RPC bukan devnet: ${rpcUrl}`);
  }
  if (programId !== PROGRAM_ID) {
    throw new Error(`Guard devnet: program ID bukan devnet: ${programId}`);
  }
  if (mint === MAINNET_USDC_MINT) {
    throw new Error("Guard devnet: mint USDC mainnet ditolak");
  }
  if (mint !== MUSDC_MINT) {
    throw new Error(`Guard devnet: mint bukan mUSDC devnet: ${mint}`);
  }
}

/** Konstanta devnet default sebagai satu objek. */
export const DEVNET_CONFIG: DevnetConfig = {
  rpcUrl: RPC_URL,
  programId: PROGRAM_ID,
  mint: MUSDC_MINT,
};
