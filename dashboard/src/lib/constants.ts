/**
 * DEVNET-ONLY constants — hardcoded guard.
 *
 * The pm-AMM program ID is ALSO live on mainnet with real USDC. The ONLY
 * thing separating devnet from mainnet here is this file: devnet RPC +
 * mock-USDC (mUSDC) mint. Never add a mainnet RPC or a mainnet mint here.
 */
export const RPC_URL = "https://api.devnet.solana.com";
export const PROGRAM_ID = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";
export const MUSDC_MINT = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";

/** Current on-chain Market account size (bytes). fetchAllMarkets() without
 *  this filter also returns old-layout accounts from earlier devnet deploys. */
export const MARKET_ACCOUNT_SIZE = 443;

/** Poll interval for the live feed (ms). No on-chain notifications exist,
 *  so the dashboard polls. */
export const POLL_MS = 12_000;

/** Devnet explorer base for transaction / account links. */
export const EXPLORER = "https://explorer.solana.com";
export const explorerTx = (sig: string) => `${EXPLORER}/tx/${sig}?cluster=devnet`;
export const explorerAccount = (addr: string) =>
  `${EXPLORER}/address/${addr}?cluster=devnet`;
