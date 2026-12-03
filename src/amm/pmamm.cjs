// pm-AMM client wrapper — CommonJS (.cjs) karena @pm-amm/sdk@0.2.0 dan
// @anchor-lang/core itu CJS-only; proyek ini ESM ("type": "module"), jadi
// lapisan ini adalah bridge require() untuk seluruh akses on-chain.
// Semua konstanta + pola diambil dari INTEGRATION_SPEC.md — jangan ubah angka
// tanpa verifikasi on-chain ulang.
//
// ATURAN UNIT (sumber bug #1, spec §6):
// - send.swap / send.redeemPair pakai RAW 6-desimal (micro mUSDC).
// - send.* lain (createMarket depositUsdc, depositLiquidity) pakai HUMAN units.
// - estimateSwapOutput FEE-UNAWARE: quote di amountIn x 0,98, lalu slippage 1%.

"use strict";

const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { getAssociatedTokenAddress } = require("@solana/spl-token");
const { PmAmmClient } = require("@pm-amm/sdk");
const { i80f48ToNumber, priceFromReserves, estimateSwapOutput } = require("@pm-amm/sdk/math");

// --- Konstanta devnet terverifikasi LIVE (spec §1) ---
const RPC_URL = "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const MUSDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const SWAP_FEE_BPS = 200;
const SLIPPAGE_BPS = 100;
const MARKET_ACCOUNT_SIZE = 443;

const RECEIPTS_PATH = path.join(__dirname, "..", "..", "data", "receipts.log");

function logReceipt(line) {
  const entry = `[${new Date().toISOString()}] ${line}`;
  console.log(entry);
  try {
    fs.mkdirSync(path.dirname(RECEIPTS_PATH), { recursive: true });
    fs.appendFileSync(RECEIPTS_PATH, entry + "\n");
  } catch {
    // Receipt file gagal ditulis — jangan gagalkan transaksi karenanya.
  }
}

/** Guard devnet: tolak nilai mainnet / bukan-devnet sebelum client dibuat. */
function assertDevnet({ rpcUrl, programId, mint }) {
  const rpc = String(rpcUrl || "");
  if (rpc.toLowerCase().includes("mainnet")) {
    throw new Error(`Devnet guard: mainnet RPC rejected: ${rpc}`);
  }
  if (!rpc.toLowerCase().includes("devnet")) {
    throw new Error(`Devnet guard: RPC is not devnet: ${rpc}`);
  }
  if (String(programId) !== PROGRAM_ID.toBase58()) {
    throw new Error(`Devnet guard: program ID is not devnet: ${programId}`);
  }
  if (String(mint) !== MUSDC_MINT.toBase58()) {
    throw new Error(`Devnet guard: mint is not devnet mUSDC: ${mint}`);
  }
}

function makeConnection(rpcUrl = RPC_URL) {
  // confirmTransactionInitialTimeout 90s: devnet lambat — tx 2zXwNbVM...
  // (3 Des 2026, slot 528934013) landing tapi web3.js default 30s
  // menyerah duluan dan bot salah lapor "Failed to create market".
  // 90s = 3x default; masih di bawah blockhash ~150s.
  return new Connection(rpcUrl, { commitment: "confirmed", confirmTransactionInitialTimeout: 90_000 });
}

/** Client read-only (tanpa keypair): list market, harga, posisi. */
function createReadOnlyClient(rpcUrl = RPC_URL) {
  assertDevnet({ rpcUrl, programId: PROGRAM_ID.toBase58(), mint: MUSDC_MINT.toBase58() });
  return PmAmmClient.readOnly(makeConnection(rpcUrl), PROGRAM_ID, MUSDC_MINT);
}

/** Muat keypair Solana dari file JSON array 64-byte (format Solana CLI). */
function loadKeypair(walletPath) {
  const raw = JSON.parse(fs.readFileSync(walletPath, "utf8"));
  return Keypair.fromSecretKey(Uint8Array.from(raw));
}

/** Client signing dari keypair file (WALLET_PATH di .env). */
function createSigningClient(walletPath, rpcUrl = RPC_URL) {
  assertDevnet({ rpcUrl, programId: PROGRAM_ID.toBase58(), mint: MUSDC_MINT.toBase58() });
  const kp = loadKeypair(walletPath);
  const conn = makeConnection(rpcUrl);
  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, MUSDC_MINT);
  return { client, keypair: kp, connection: conn };
}

// --- Normalisasi data market on-chain ke objek polos ---
function decodeName(nameArr) {
  return Buffer.from(nameArr || []).toString("utf8").replace(/\0/g, "").trim();
}

function normalizeMarket(pda, account) {
  if (!account) return null;
  const now = Math.floor(Date.now() / 1000);
  const endTs = account.endTs.toNumber();
  const lEff = i80f48ToNumber(account.lZero) * Math.sqrt(Math.max(endTs - now, 1));
  const x = i80f48ToNumber(account.reserveYes);
  const y = i80f48ToNumber(account.reserveNo);
  return {
    marketPda: pda.toBase58(),
    marketId: account.marketId.toString(),
    name: decodeName(account.name),
    authority: account.authority.toBase58(),
    startTs: account.startTs.toNumber(),
    endTs,
    resolved: account.resolved,
    winningSide: account.winningSide, // 0 = belum resolve, 1 = yes, 2 = no (enum on-chain)
    initialPriceBps: account.initialPriceBps,
    reserveYes: x,
    reserveNo: y,
    lZero: i80f48ToNumber(account.lZero),
    lEff,
    priceYes: priceFromReserves(x, y, lEff),
    secondsRemaining: Math.max(0, endTs - now),
  };
}

/** Ambil satu market + harga YES saat ini. */
async function fetchMarket(client, marketPda) {
  const pda = typeof marketPda === "string" ? new PublicKey(marketPda) : marketPda;
  const account = await client.fetchMarket(pda);
  return normalizeMarket(pda, account);
}

/** Semua market (layout 443) — filter sendiri by resolved/endTs. */
async function fetchAllMarkets(client) {
  const all = await client.fetchAllMarkets(MARKET_ACCOUNT_SIZE);
  return all
    .map((m) => normalizeMarket(m.publicKey, m.account))
    .filter(Boolean);
}

/** Harga YES saat ini (0..1) dari reserve + L_eff. */
function priceOf(market) {
  return priceFromReserves(market.reserveYes, market.reserveNo, market.lEff);
}

// --- Quote (fee-adjusted, spec §4.2) ---
function feeAdjustedIn(amountInRaw) {
  return Math.floor((amountInRaw * (10000 - SWAP_FEE_BPS)) / 10000);
}
function minOutFrom(outputRaw) {
  return Math.floor((outputRaw * (10000 - SLIPPAGE_BPS)) / 10000);
}

/**
 * Quote BELI YES/NO dengan `amountHuman` mUSDC.
 * Urutan wajib: quote estimateSwapOutput di (amountIn x 0,98), lalu minOutput = output x 0,99.
 */
async function quoteBuy(client, marketPda, side, amountHuman) {
  const market = await fetchMarket(client, marketPda);
  if (!market) throw new Error("quoteBuy: market not found");
  const amountInRaw = Math.floor(amountHuman * 1e6);
  const adjustedIn = feeAdjustedIn(amountInRaw);
  const { output, priceAfter, priceImpact } = estimateSwapOutput(
    market.reserveYes,
    market.reserveNo,
    market.lEff,
    adjustedIn,
    side,
  );
  return {
    market,
    side,
    amountInRaw,
    feeAdjustedInRaw: adjustedIn,
    estimatedOutputRaw: Math.floor(output),
    minOutputRaw: minOutFrom(Math.floor(output)),
    priceBefore: market.priceYes,
    priceAfter,
    priceImpact,
  };
}

/**
 * Quote JUAL token YES/NO (`amountRaw` = jumlah token mentah).
 * Per spec §4.2: quote dengan estimateSwapOutput lalu potong fee 2% dari output,
 * baru slippage 1% untuk minOutput.
 */
async function quoteSell(client, marketPda, side, amountRaw) {
  const market = await fetchMarket(client, marketPda);
  if (!market) throw new Error("quoteSell: market not found");
  const { output, priceAfter, priceImpact } = estimateSwapOutput(
    market.reserveYes,
    market.reserveNo,
    market.lEff,
    amountRaw,
    side,
  );
  const afterFee = Math.floor((Math.floor(output) * (10000 - SWAP_FEE_BPS)) / 10000);
  return {
    market,
    side,
    amountInRaw: amountRaw,
    estimatedOutputRaw: Math.floor(output),
    feeAdjustedOutputRaw: afterFee,
    minOutputRaw: minOutFrom(afterFee),
    priceBefore: market.priceYes,
    priceAfter,
    priceImpact,
  };
}

// --- Operasi tulis (butuh signing client) ---

/** Buat market YES/NO + seed likuiditas opsional. depositUsdc = HUMAN units. */
async function createMarket(client, { name, durationSecs, initialPriceBps, depositUsdc }) {
  if (!name || Buffer.byteLength(name, "utf8") < 1 || Buffer.byteLength(name, "utf8") > 64) {
    throw new Error("createMarket: name must be 1..64 bytes");
  }
  if (durationSecs < 300) throw new Error("createMarket: minimum duration is 300 seconds");
  if (initialPriceBps < 100 || initialPriceBps > 9900) {
    throw new Error("createMarket: starting price must be 100..9900 bps");
  }
  let res;
  try {
    res = await client.send.createMarket({
      name,
      durationSecs,
      initialPriceBps,
      depositUsdc: depositUsdc || 0,
    });
  } catch (e) {
    // Timeout di devnet TIDAK berarti tx gagal: tx 2zXwNbVM... dan
    // fcr3rWqa... (3 Des 2026) dua-duanya landing padahal SDK melempar
    // "Transaction was not confirmed in 30.00 seconds". Kalau error membawa
    // signature, tunggu dan cek on-chain — kalau landing, kembalikan hasil
    // normal supaya bot mencatat market-nya, bukan melapor gagal.
    const recovered = await recoverTimedOutCreate(e, name);
    if (!recovered) throw e;
    res = recovered;
  }
  const result = {
    marketId: String(res.marketId),
    marketPda: res.marketPda,
    signature: res.signature,
  };
  logReceipt(`createMarket name="${name}" marketId=${result.marketId} pda=${result.marketPda} sig=${result.signature}`);
  return result;
}

/** Ambil signature dari pesan TransactionExpiredTimeoutError web3.js. */
function extractSignatureFromError(e) {
  const msg = String((e && e.message) || "");
  const m = msg.match(/Check signature\s+([1-9A-HJ-NP-Za-km-z]{43,88})\s+using/);
  return m ? m[1] : null;
}

/**
 * Pulihkan createMarket yang timeout: poll getTransaction sampai tx
 * landing (maks 60 detik), lalu decode marketId dari instruksi
 * initializeMarket pertama dan derive PDA-nya. Return null kalau tx
 * tidak landing / tidak bisa di-decode — pemanggil melempar error asli.
 */
async function recoverTimedOutCreate(err, name) {
  const signature = extractSignatureFromError(err);
  if (!signature) return null;
  const conn = makeConnection();
  const deadline = Date.now() + 60_000;
  let tx = null;
  while (Date.now() < deadline) {
    try {
      tx = await conn.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    } catch {
      tx = null;
    }
    if (tx) break;
    await new Promise((r) => setTimeout(r, 5000));
  }
  if (!tx || tx.meta.err) return null;
  const keys = tx.transaction.message.staticAccountKeys || tx.transaction.message.accountKeys;
  const progIdx = keys.findIndex((k) => k.equals(PROGRAM_ID));
  if (progIdx < 0) return null;
  const ixs = tx.transaction.message.compiledInstructions || tx.transaction.message.instructions;
  const ix = ixs.find((i) => i.programIdIndex === progIdx);
  if (!ix) return null;
  // getTransaction (in-memory) mengembalikan data instruksi sebagai Buffer.
  const data = ix.data;
  if (!Buffer.isBuffer(data) || data.length < 16) return null;
  const marketId = data.readBigUInt64LE(8);
  const [pda] = PublicKey.findProgramAddressSync(
    [Buffer.from("market"), Buffer.from(new BigUint64Array([marketId]).buffer)],
    PROGRAM_ID
  );
  if (!keys.some((k) => k.equals(pda))) return null;
  logReceipt(`createMarket RECOVERED after timeout name="${name}" marketId=${marketId} pda=${pda.toBase58()} sig=${signature}`);
  return { marketId: marketId.toString(), marketPda: pda.toBase58(), signature };
}

/** Tambah likuiditas. amountUsdc = HUMAN units. */
async function depositLiquidity(client, marketPda, amountUsdc) {
  const pda = typeof marketPda === "string" ? new PublicKey(marketPda) : marketPda;
  const signature = await client.send.depositLiquidity(pda, amountUsdc);
  logReceipt(`depositLiquidity market=${pda.toBase58()} amount=${amountUsdc} mUSDC sig=${signature}`);
  return { signature };
}

/** Accrue market (standalone tx) — WAJIB sebelum quote+swap bila market sudah
 * lama tidak di-accrue (spec §9 lesson 4): swap on-chain memanggil
 * accrue_first() sebelum menghitung output, jadi quote dari reserve STALE
 * pra-accrual membuat minOutput ketinggian dan swap gagal SlippageExceeded
 * (6007). Accrue dulu, lalu quote fresh, lalu swap. */
async function accrueMarket(client, marketPda) {
  const pda = typeof marketPda === "string" ? new PublicKey(marketPda) : marketPda;
  const signature = await client.send.accrue(pda);
  logReceipt(`accrueMarket market=${pda.toBase58()} sig=${signature}`);
  return { signature };
}

/**
 * Swap beli/jual. direction: usdcToYes | usdcToNo | yesToUsdc | noToUsdc | yesToNo | noToYes.
 * amountInRaw + minOutputRaw = RAW 6-desimal. Pakai quoteBuy/quoteSell untuk menghitungnya.
 */
async function swap(client, marketPda, direction, amountInRaw, minOutputRaw) {
  const pda = typeof marketPda === "string" ? new PublicKey(marketPda) : marketPda;
  const signature = await client.send.swap(pda, direction, amountInRaw, minOutputRaw);
  logReceipt(`swap market=${pda.toBase58()} dir=${direction} in=${amountInRaw} minOut=${minOutputRaw} sig=${signature}`);
  return { signature };
}

/** Resolve market — HANYA bisa oleh keypair pembuat (market.authority == signer). */
async function resolveMarket(client, marketPda, side) {
  const pda = typeof marketPda === "string" ? new PublicKey(marketPda) : marketPda;
  const market = await fetchMarket(client, pda);
  if (!market) throw new Error("resolveMarket: market not found");
  if (market.resolved) throw new Error("resolveMarket: market already resolved");
  if (market.secondsRemaining > 0) throw new Error("resolveMarket: market has not ended yet (endTs not passed)");
  const authority = client.walletPubkey().toBase58();
  if (market.authority !== authority) {
    throw new Error(`resolveMarket: signer ${authority} is not the market authority (${market.authority})`);
  }
  const signature = await client.send.resolveMarket(pda, side);
  logReceipt(`resolveMarket market=${pda.toBase58()} side=${side} sig=${signature}`);
  return { signature };
}

/** Klaim kemenangan (1 mUSDC per token menang) setelah resolve. */
async function claimWinnings(client, marketPda) {
  const pda = typeof marketPda === "string" ? new PublicKey(marketPda) : marketPda;
  const signature = await client.send.claimWinnings(pda);
  logReceipt(`claimWinnings market=${pda.toBase58()} sig=${signature}`);
  return { signature };
}

/** Klaim sisa LP (residual accrual) setelah resolve. */
async function claimLpResiduals(client, marketPda) {
  const pda = typeof marketPda === "string" ? new PublicKey(marketPda) : marketPda;
  const signature = await client.send.claimLpResiduals(pda);
  logReceipt(`claimLpResiduals market=${pda.toBase58()} sig=${signature}`);
  return { signature };
}

// --- Saldo / posisi ---

/** Saldo SOL (lamports -> SOL) + saldo mUSDC (human) sebuah pubkey. */
async function getBalances(connection, ownerPubkey) {
  const owner = typeof ownerPubkey === "string" ? new PublicKey(ownerPubkey) : ownerPubkey;
  const lamports = await connection.getBalance(owner);
  const ata = await getAssociatedTokenAddress(MUSDC_MINT, owner);
  let musdc = 0;
  try {
    const bal = await connection.getTokenAccountBalance(ata);
    musdc = Number(bal.value.amount) / 1e6;
  } catch {
    musdc = 0; // ATA belum ada = saldo 0
  }
  return { sol: lamports / 1e9, lamports, musdc, musdcAta: ata.toBase58() };
}

/** Saldo token YES/NO + posisi LP bot di satu market. */
async function getPosition(client, connection, marketPda, ownerPubkey) {
  const pda = typeof marketPda === "string" ? new PublicKey(marketPda) : marketPda;
  const owner = typeof ownerPubkey === "string" ? new PublicKey(ownerPubkey) : ownerPubkey;
  const market = await fetchMarket(client, pda);
  if (!market) return null;
  const yesMint = client.yesMint(pda);
  const noMint = client.noMint(pda);
  async function tokenBal(mint) {
    try {
      const ata = await getAssociatedTokenAddress(mint, owner);
      const bal = await connection.getTokenAccountBalance(ata);
      return Number(bal.value.amount) / 1e6;
    } catch {
      return 0;
    }
  }
  const [yes, no] = await Promise.all([tokenBal(yesMint), tokenBal(noMint)]);
  const lp = await client.fetchLpPosition(pda, owner);
  return {
    market,
    yes,
    no,
    lp: lp
      ? {
          shares: lp.shares ? lp.shares.toString() : "0",
          collateralDeposited: lp.collateralDeposited ? Number(lp.collateralDeposited.toString()) / 1e6 : 0,
        }
      : null,
  };
}

// --- Verifikasi tanpa kirim tx: build 4 instruksi unsigned ---
async function buildUnsignedInstructions(client, marketPda) {
  const dummySigner = Keypair.generate().publicKey;
  const now = Math.floor(Date.now() / 1000);
  const market = typeof marketPda === "string" ? new PublicKey(marketPda) : marketPda;
  const out = [];
  const ixCreate = await client.ix.initializeMarket({
    authority: dummySigner,
    marketId: 123456789,
    endTs: now + 3600,
    name: "Probe unsigned (TIDAK DIKIRIM)",
    initialPriceBps: 5000,
  });
  out.push({ name: "initializeMarket", programId: ixCreate.programId.toBase58(), keys: ixCreate.keys.length, dataLen: ixCreate.data.length });
  const ixSwap = await client.ix.swap({
    signer: dummySigner,
    market,
    direction: "usdcToYes",
    amountIn: 5_000_000,
    minOutput: 1,
    creatorAuthority: dummySigner,
  });
  out.push({ name: "swap", programId: ixSwap.programId.toBase58(), keys: ixSwap.keys.length, dataLen: ixSwap.data.length });
  const ixResolve = await client.ix.resolveMarket({ signer: dummySigner, market, side: "yes" });
  out.push({ name: "resolveMarket", programId: ixResolve.programId.toBase58(), keys: ixResolve.keys.length, dataLen: ixResolve.data.length });
  const ixDeposit = await client.ix.depositLiquidity({ signer: dummySigner, market, amount: 10_000_000 });
  out.push({ name: "depositLiquidity", programId: ixDeposit.programId.toBase58(), keys: ixDeposit.keys.length, dataLen: ixDeposit.data.length });
  return out;
}

module.exports = {
  RPC_URL,
  PROGRAM_ID,
  MUSDC_MINT,
  SWAP_FEE_BPS,
  SLIPPAGE_BPS,
  MARKET_ACCOUNT_SIZE,
  assertDevnet,
  makeConnection,
  createReadOnlyClient,
  createSigningClient,
  loadKeypair,
  fetchMarket,
  fetchAllMarkets,
  priceOf,
  quoteBuy,
  quoteSell,
  feeAdjustedIn,
  minOutFrom,
  createMarket,
  extractSignatureFromError,
  depositLiquidity,
  accrueMarket,
  swap,
  resolveMarket,
  claimWinnings,
  claimLpResiduals,
  getBalances,
  getPosition,
  buildUnsignedInstructions,
  logReceipt,
};
