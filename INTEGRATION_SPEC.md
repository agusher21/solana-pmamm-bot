# INTEGRATION SPEC — Telegram bot × pm-AMM (Solana devnet)

> Riset + smoke test, 3 Des 2026. **Research only — belum ada bot, belum ada deploy.**
> Repo pm-AMM di-clone ke `research/pm-amm` (commit `d5b407b`, PR #9 merge).
> Semua klaim "LIVE" di bawah diverifikasi langsung via RPC devnet / faucet pada 3 Des 2026 ~03:45–04:03 WIB.
> Hackathon: Solana "Perps and Prediction Markets", main track $50.000, deadline submit **9 Des 2026 04:00 WIB**.

## 0. Ringkasan eksekutif

- Integrasi **layak dan sederhana**: SDK `@pm-amm/sdk@0.2.0` (npm, CJS) membungkus semua
  34 instruksi; 4 operasi bot (`/market`, `/trade`, `/positions`, `/resolve`) semuanya
  tercakup oleh `client.send.*` + `client.fetch*` + `@pm-amm/sdk/math`.
- **Update 3 Des 2026 ~12:28 WIB: blocker SOL SELESAI — Toni klaim 1 SOL devnet di
  faucet.solana.com dan transfer ke wallet bot. Siklus live lengkap
  create → swap → resolve → claim BERHASIL dieksekusi di devnet** (lihat §7).
  Bot Telegram-nya bernama **BanzaiOdds** (@BanzaiOddsBot) — token masih dibuat Toni
  via @BotFather, jadi bot belum konek Telegram. Yang sudah terbukti: baca program,
  baca mint, klaim faucet mUSDC, list 4.341 market, quote math, build instruksi
  unsigned, DAN siklus live penuh dengan signature on-chain.
- Resolusi **admin-only**: hanya keypair pembuat market yang bisa resolve (on-chain
  `market.authority == signer`). Bot harus memegang keypair pembuat market — atau
  design "market dibuat oleh bot, resolve oleh bot".

## 1. Konstanta terverifikasi LIVE (devnet)

| Item | Nilai | Status |
|---|---|---|
| RPC | `https://api.devnet.solana.com` | LIVE (slot 528.893.005 saat cek) |
| Program ID | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` | LIVE — `executable=true`, owner `BPFLoaderUpgradeab1e11111111111111111111111`, 1.141.440 lamports |
| mUSDC mint | `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` | LIVE — 6 decimals, `mintAuthority=EftrgEw3B744jSihxjrWcX7pW7Y6WTxBJw7RhrGbU2vi`, supply 3.374.455.000.000 (3.374.455 mUSDC) |
| Protocol DAO (50% fee) | `4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph` | dari `packages/sdk/src/constants.ts` + CLAUDE.md (belum dicek on-chain) |
| Faucet API | `POST https://pm-amm-devnet.vercel.app/api/faucet` | LIVE — klaim berhasil (lihat §2) |
| Reference app | `https://pm-amm-devnet.vercel.app` | LIVE (HTTP 200) |
| SDK npm | `@pm-amm/sdk@0.2.0` (`latest`) | LIVE — `npm view` + `npm install` berhasil |
| IDL | `idl/pm_amm.json` / `packages/sdk/src/idl/pm_amm.json` | 34 instruksi, cocok dengan `doc/api-reference.md` |

> ⚠️ Program ID yang sama juga live di **mainnet dengan USDC asli**. Selalu pakai
> mint mUSDC devnet + RPC devnet. Jangan pernah pakai keypair mainnet di bot ini.

## 2. Faucet mUSDC + masalah SOL (BLOKER)

### Cara klaim (terverifikasi)

```bash
curl -X POST https://pm-amm-devnet.vercel.app/api/faucet \
  -H 'content-type: application/json' \
  -d '{"wallet":"<PUBKEY_DEVNET>"}'
# 200 {"ok":true,"signature":"…","amount":1000,"sol":0,"solSkipped":"reserve"}
```

- 1.000 mUSDC per klaim, 1 klaim/wallet/jam, 5 klaim/IP/hari. Faucet membuat ATA
  penerima bila belum ada (biaya ditanggung mint authority).
- **Terbukti:** wallet smoke test `GxmNQ6rThfFJNz8W8wxNRqDQQXme7m4ZQKKfxJrXoY9H`
  menerima 1.000 mUSDC (ATA `H7Ja2XBqsh4Z9UEDwD65sFBVrorsQbMuAu6mSo31o5jp`,
  saldo on-chain terverifikasi). Klaim kedua dari wallet fresh
  `AQVP4ufwTBnNrE53EjXX3istQ5VXNMz7nVHcjByzCJZP` juga sukses, signature
  `tYs1ww57RrmBxurSEhpHiJMj6uwJDrs6v8gDjLzDe1qdASpVtu2JeHkw2CoPvpvkJJEaBmvSQoyYNVVaLZNAvCe`.
- **Response HTTP bisa hang** dari VM ini: klaim pertama me-mint on-chain tapi
  responsenya tidak pernah kembali (±4 menit). Workaround yang dipakai smoke test:
  `AbortController` timeout 60 detik, lalu **cek ulang saldo on-chain** — kalau saldo
  naik, anggap sukses. Jangan retry buta (bisa kena 429 1/jam).

### BLOKER: tidak ada devnet SOL

| Sumber SOL | Hasil 3 Des 2026 |
|---|---|
| Faucet pm-AMM SOL drip (`role: "builder"` → 0,2 SOL / `"player"` → 0,02 SOL) | **MATI** — `"solSkipped":"reserve"`. Mint authority `EftrgEw3…` cuma pegang **0,1309 SOL** (dicek on-chain), di bawah reserve 2 SOL. Berlaku untuk kedua role (guard di `app/src/app/api/faucet/route.ts:140`). |
| `solana airdrop` / `requestAirdrop` via `api.devnet.solana.com` | **410 Gone**: `"The RPC faucet is closed on this cluster. Request test SOL at https://faucet.solana.com"` |
| `https://rpc.ankr.com/solana_devnet` | Butuh API key (`-32000 Unauthorized`) |
| `https://devnet.genesysgo.net` | Tidak merespons (mati) |
| `https://faucet.solana.com` | Butuh captcha Cloudflare Turnstile (`cloudflareCallback`) — tidak bisa via curl; butuh browser/task browser atau Toni |

**Dampak:** semua transaksi butuh SOL untuk fee + rent (~0,05 SOL per market baru
menurut HACKATHON.md). Smoke test gagal di `createMarket` dengan
`Transaction simulation failed: This account may not be used to pay transaction fees`
(saldo SOL 0). **Cara unblock (pilih satu):** (a) Toni/browser claim di
faucet.solana.com lalu transfer ~0,5 SOL devnet ke wallet bot; (b) tunggu operator
pm-AMM top-up mint authority ≥2 SOL sehingga drip hidup lagi; (c) minta SOL ke
organisator hackathon (sesuai saran HACKATHON.md §2).

**RESOLVED 3 Des 2026 ~12:28 WIB:** Toni klaim 1 SOL devnet di faucet.solana.com
(manual, captcha) dan transfer ke wallet bot
`AFuPAt7B2RTxQSns4Kaw4VnmjHdrD2EqsJpwkQzUTgkm` — saldo terverifikasi on-chain
1.000.000.000 lamports. Jalur lain yang dicoba dan GAGAL: RPC airdrop (410 Gone,
sudah dicatat), PoW faucet `devnet-pow` (23/24 faucet kering, satu-satunya yang
terisi bayar 0,0000001 SOL/claim; mining butuh payer terdanai; reward tidak bisa
diarahkan ke alamat bot — lihat `devnet-pow-funding.log`). Siklus live selesai
3 Des 2026 12:41 WIB, lihat §7.

## 3. Setup SDK (Node)

```bash
npm i @pm-amm/sdk @solana/web3.js @anchor-lang/core @solana/spl-token
# SDK 0.2.0; peer deps: @solana/web3.js ^1.98, @anchor-lang/core ^1.0, @solana/spl-token ^0.4
```

**Wajib CommonJS (`.cjs` + `require`)** di Node mentah: `@anchor-lang/core` itu CJS,
import ESM SDK di Node mentah gagal di named import `BN`. Alternatif: bundler
(Next/Vite) atau build CJS SDK (`dist/index.cjs`). Jangan ada dua copy
`@solana/web3.js` (merusak `instanceof PublicKey`).

**Wallet / signer:** SDK butuh `AnchorProvider` + `Wallet(keypair)`:

```js
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");

const conn = new Connection("https://api.devnet.solana.com", "confirmed");
const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(require("fs").readFileSync("./devnet-wallet.json", "utf8"))));
const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
const client = PmAmmClient.fromProvider(provider,
  new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"),
  new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"));
```

- Untuk **baca saja** (list market, harga, posisi): `PmAmmClient.readOnly(conn, PROGRAM_ID, USDC_MINT)` — tanpa keypair.
- Keypair bot = **file JSON array 64-byte** (format Solana CLI) atau `Keypair.generate()`.
  Untuk Telegram bot: satu keypair "bot treasury" disarankan — dialah authority
  semua market yang dibuat via `/market`, jadi dialah yang bisa `/resolve`.
  (Alternatif burner-per-user seperti `examples/burner-wallet/` — tiap user punya
  keypair sendiri di browser; tidak cocok untuk bot Telegram server-side kecuali
  bot menyimpan keypair user, yang berisiko.)
- `send.*` otomatis: prepend compute-budget (CU HEAVY 1.400.000 untuk create/swap/
  deposit; DEFAULT 400.000 untuk resolve/accrue), buat ATA yang belum ada,
  kirim + confirm. `ix.*` TIDAK melakukan itu — hanya build instruksi mentah.

## 4. API untuk 4 operasi bot

### 4.1 `/market` — Create market (sekaligus seed likuiditas)

```js
const { marketId, marketPda, signature } =
  await client.send.createMarket({
    name: "Apakah SOL > $300 akhir Des?", // 1..64 byte
    durationSecs: 3600,                   // >= 300 detik (on-chain)
    initialPriceBps: 5000,                // 100..9900 (= 1%..99% YES); 0/absen = 50%
    depositUsdc: 50,                      // HUMAN units (50 = 50 mUSDC); opsional, 0 = tanpa seed
  });
// marketId: number random 48-bit (dipakai di URL app: /market/<marketId>)
// marketPda: string (PDA market). Pembuat = authority = satu-satunya resolver.
```

- Satu tx: `initialize_market` + (bila `depositUsdc > 0`) `deposit_liquidity`.
  Deposit pertama mengkalibrasi `L_0` sehingga `max(x, y) = deposit` (solvency fix).
- Nama 1..64 byte; durasi min 300 dtk; harga awal 100..9900 bps.
- Biaya kasar: ~0,04–0,05 SOL (rent akun market + YES/NO mint + vault + fee tx).
- **Catatan:** `marketId` random — bot harus menyimpan mapping
  `marketId ↔ marketPda ↔ nama ↔ endTs` sendiri (tidak ada registry on-chain
  selain scan `fetchAllMarkets`).

### 4.2 `/trade` — Swap / buy YES/NO

Harga saat ini (cara reference app; tidak ada endpoint "harga" on-chain):

```js
const { i80f48ToNumber, priceFromReserves, estimateSwapOutput } = require("@pm-amm/sdk/math");
const m = await client.fetchMarket(marketPda);
const now = Math.floor(Date.now() / 1000);
const lEff = i80f48ToNumber(m.lZero) * Math.sqrt(Math.max(m.endTs.toNumber() - now, 1));
const x = i80f48ToNumber(m.reserveYes), y = i80f48ToNumber(m.reserveNo);
const priceYes = priceFromReserves(x, y, lEff); // 0..1
```

Beli YES 5 mUSDC dengan slippage 1% (pola kanonik dari `examples/quickstart-devnet/index.cjs`):

```js
const amountIn = 5_000_000;                       // RAW 6-dp: 5 mUSDC
// Fee 2% dipotong dari input beli -> quote di 98% input. estimateSwapOutput TIDAK tahu fee.
const { output } = estimateSwapOutput(x, y, lEff, amountIn * 0.98, "yes");
const minOut = Math.floor(output * 0.99);         // slippage 1%
const sig = await client.send.swap(marketPda, "usdcToYes", amountIn, minOut);
```

- `direction`: `"usdcToYes" | "usdcToNo" | "yesToUsdc" | "noToUsdc" | "yesToNo" | "noToYes"`.
- **Unit:** `send.swap` memakai **RAW micro-unit** (5.000.000 = 5 mUSDC) — beda dari
  `send.*` lain yang memakai human units. `ix.swap` juga raw.
- **Fee 2%** (`SWAP_FEE_BPS = 200`) pada leg USDC setiap buy/sell: dipotong dari
  input saat beli, dari output kurva saat jual. Murni YES↔NO gratis. Split 50%
  DAO (`4qXyczAr…`) / 50% creator (`market.authority`). SDK membuat ATA fee
  otomatis; bila swapper = creator, `creatorUsdc` dilewati (creator menyimpan
  bagiannya). Fee TIDAK masuk ke LP.
- Jual: `send.swap(market, "yesToUsdc", amountYesRaw, minOutUsdc)` — quote dengan
  `estimateSwapOutput(..., "yes")` lalu potong 2% dari output untuk `minOut`.
- Saldo YES/NO user: ATA dari `client.yesMint(market)` / `client.noMint(market)`.

### 4.3 `/positions` — Baca posisi & klaim

```js
// Daftar market (filter sendiri by endTs / resolved; devnet punya ribuan market lama)
const all = await client.fetchAllMarkets(443); // 443 = ukuran akun Market saat ini
const live = all.filter(m => !m.account.resolved && m.account.endTs.toNumber() > now);

// Satu market + posisi LP user
const m = await client.fetchMarket(marketPda);
const lp = await client.fetchLpPosition(marketPda, userPubkey); // { shares, collateralDeposited, ... } | null
// Saldo token YES/NO user:
const yesBal = await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(client.yesMint(marketPda), userPubkey));
```

Klaim setelah resolve (pemenang dapat 1 mUSDC per token menang):

```js
await client.send.claimWinnings(marketPda);     // amount diabaikan on-chain: klaim semua
await client.send.claimLpResiduals(marketPda);   // klaim sisa LP (dC_t accrual)
await client.send.redeemPair(marketPda, amountMicro); // bakar YES+NO berpasangan -> USDC kembali (pre-resolve)
await client.send.withdrawLiquidity(marketPda, sharesToBurn); // tarik LP (shares = Q64.64)
await client.send.depositLiquidity(marketPda, 25); // tambah likuiditas, human units
```

### 4.4 `/resolve` — Resolve market (authority-only)

```js
// Hanya boleh SETELAH endTs, hanya oleh market.authority (pembuat market).
// On-chain (instructions/resolve_market.rs): signer harus == authority (else Unauthorized),
// belum resolved (else MarketAlreadyResolved), now >= end_ts (else MarketNotExpired).
const sig = await client.send.resolveMarket(marketPda, "yes"); // atau "no"
```

- **Tidak ada oracle.** Bot (pemegang keypair authority) yang memutuskan hasil.
  Untuk hackathon ini justru peluang: oracle manual/LLM/dispute bisa jadi nilai jual,
  tapi versi dasar = resolver bot memutuskan (mis. berdasarkan input admin di Telegram).
- Setelah resolve, pemenang klaim via `claimWinnings`; LP klaim residual via
  `claimLpResiduals`. Tidak ada batas waktu klaim yang tercatat.
- Bila market dibuat dari **commitment vault**, authority = vault creator
  (fix Sprint 25 / PR #9), bukan pembayar launch.

### Operasi pendukung (vault — seeding likuiditas crowd)

```js
// Crowd mendanai likuiditas dulu; market hanya launch bila target tercapai.
const { vaultId, vaultPda, signature } = await client.send.createVault({
  name: "…", commitDurationSecs: 3600, marketDurationSecs: 86400, minTotalUsdc: 50 });
await client.send.vaultCommit(vaultPda, "yes", 25);   // human units; min commit 1 USDC
await client.send.vaultCommit(vaultPda, "no", 25);
const { marketId, marketPda } = await client.send.launchVaultMarket(vaultPda); // permissionless, setelah commit_end_ts
await client.send.claimCommitter(vaultPda, marketPda); // committer jadi LP
await client.send.refundCommit(vaultPda);               // bila target tidak tercapai
```

- Ada juga multi-outcome group (`client.flows.createGroup`, 2..32 legs) dan
  bet vault (`createBetVault` → `betCommit` → `launchBetVault` → `resolveBetVault`
  → `settleBetVault` → `claimBet`; void/refund bila tidak pernah resolve) —
  bagus untuk `/market` multi-pilihan atau taruhan 1v1, tapi di luar scope
  minimum bot YES/NO.

## 5. Batasan & hal yang TIDAK bisa dilakukan

- **Tidak ada oracle / resolusi otomatis.** Resolve selalu manual oleh authority.
  Bot harus punya alur keputusan hasil (admin, LLM + sumber data, atau voting).
- **Tidak ada cancel market biasa.** Market yang sudah dibuat berjalan sampai
  `endTs`; hanya group market yang bisa `cancelGroupMarket` (authority), dan
  bet vault yang bisa `voidBetVault` setelah `endTs + void_grace_secs`.
- **Tidak ada edit market.** Nama, durasi, harga awal final saat create.
- **Tidak ada query "market saya" on-chain.** `fetchAllMarkets` mengembalikan
  semua (4.341 akun saat cek) — bot harus menyimpan daftar marketnya sendiri
  di DB/file, atau filter by `authority` dari hasil scan.
- **Tidak ada notifikasi on-chain.** Bot harus polling `fetchMarket` / WebSocket
  `accountSubscribe` sendiri untuk perubahan harga/ekspirasi.
- **Harga bergerak seiring waktu** (`L_eff = L_0·√(T−t)` menyusut) — harga di
  ujung waktu menjadi sangat sensitif; quote harus dihitung fresh tiap trade.
- **Fee 2% + slippage** membuat trade kecil tidak efisien; minimal praktis
  beberapa mUSDC per trade.
- **Mainnet = uang asli.** Program ID sama; satu-satunya pembeda adalah mint
  + RPC. Guard di kode: hardcode mint devnet + RPC devnet, tolak keypair/mainnet.
- Devnet **bisa di-reset** oleh Solana Labs (per DEVNET.md) — bila terjadi,
  program + mint harus di-deploy ulang dan konstanta berubah.

## 6. Risiko / rough edge SDK

1. **Unit campur aduk** — `send.*` human units, KECUALI `send.swap` &
   `send.redeemPair` (raw 6-dp). `ix.*` selalu raw. Ini sumber bug paling mungkin.
2. **Quote fee-unaware** — `estimateSwapOutput` tidak memotong fee 2%; selalu
   quote di `amountIn × 0,98` (beli) atau potong 2% dari output (jual), lalu
   slippage di atasnya. Lupa langkah ini → `minOutput` terlalu tinggi → tx gagal.
3. **Node ESM vs CJS** — pakai `.cjs`/`require`; ESM mentah gagal di `BN`.
4. **Satu copy web3.js** — dua copy merusak `instanceof PublicKey`.
5. **Faucet response bisa hang** (terbukti) — selalu timeout + verifikasi saldo
   on-chain, jangan retry buta.
6. **SOL drip faucet mati saat ini** (reserve 0,13 SOL) + airdrop RPC tutup —
   budgeting SOL devnet harus direncanakan di luar faucet (lihat §2).
7. **Akun lama menumpuk** — `fetchAllMarkets` tanpa filter ukuran (443) ikut
   mengembalikan akun layout lama; selalu pakai `fetchAllMarkets(443)` dan
   filter `resolved`/`endTs`.
8. **`createMarket` marketId random** — tidak ada cara memilih ID; simpan mapping sendiri.
9. **Compute budget** — `send.*` sudah mengatur (HEAVY 1,4M CU untuk create/swap/
   deposit); bila merakit tx sendiri dari `ix.*`, tambahkan
   `ComputeBudgetProgram.setComputeUnitLimit` sendiri.
10. **Tidak ada retry/idempotensi di SDK** — bila tx terkirim tapi konfirmasi
    timeout, bot harus cek status signature sendiri sebelum retry (hindari double trade).

## 7. Hasil smoke test (3 Des 2026)

Lokasi: `research/smoke/` — `package.json`, `smoke.cjs` (full cycle),
`smoke-readonly.cjs` (tanpa SOL), `try-faucet.cjs` (probe faucet),
`receipts.log` (log lengkap). Keypair devnet:
`research/smoke/.devnet-keypair.json` (mode 600, git-ignored) —
pubkey `GxmNQ6rThfFJNz8W8wxNRqDQQXme7m4ZQKKfxJrXoY9H`.

| Langkah | Hasil |
|---|---|
| Program account executable | ✅ `executable=true`, owner BPFLoaderUpgradeable |
| mUSDC mint | ✅ 6 decimals, mintAuthority `EftrgEw3…`, supply 3.374.455 mUSDC |
| Faucet mUSDC (2 wallet) | ✅ 1.000 mUSDC masuk (ATA terverifikasi on-chain); respons HTTP pertama hang (lihat §2) |
| Faucet SOL drip | ❌ `solSkipped: "reserve"` (authority 0,1309 SOL) |
| RPC airdrop | ❌ 410 Gone — faucet RPC tutup |
| Ankr / GenesysGo RPC | ❌ butuh API key / mati |
| faucet.solana.com | ❌ butuh captcha Turnstile — perlu browser/Toni |
| `createMarket` + swap + resolve + claim (live) | ✅ **SELESAI 3 Des 2026 12:41 WIB** — siklus penuh dengan wallet bot (script `research/live-cycle/live-cycle.cjs`, receipts `research/live-cycle/receipts.log`): market 77053915030393 `GPWG4n9aEA13cYgnBsqe9VJFm3dedmXAM8nCrM7G5FGo` ("Live cycle 2026-12-03T05:31", 10 mUSDC seed, 600s) — create sig `3cRdxdVz…` slot 528919868; swap beli YES 2 mUSDC sig `3yVkZasA…` slot 528921779 (YES 3,515534, harga 50% → 61,63%); resolve YES sig `4naDqfVK…` slot 528922384; claimWinnings sig `4smbj6yr…` slot 528922404 (YES 3,515534 → 3,515534 mUSDC); claimLpResiduals sig `4jutUTw7…` slot 528922425. Saldo akhir: SOL 0,9707, mUSDC 991,54 (awal 1,0 SOL / 1.000 mUSDC). Market terverifikasi on-chain resolved=true, winningSide=YES; halaman dashboard `/market/GPWG4n9aEA13cYgnBsqe9VJFm3dedmXAM8nCrM7G5FGo` HTTP 200. |
| Read-only: `fetchAllMarkets(443)` | ✅ 4.341 market, 778 live (contoh: `1cV3Bw…` "MSFTx above $500…" YES 82,4%) |
| Read-only: quote math | ✅ beli YES 5 mUSDC → output ≈ 8.794.849 unit, priceAfter 85,34% |
| Read-only: build ix unsigned | ✅ `initializeMarket` (12 keys, 55 byte), `swap` (12 keys, 25 byte), `resolveMarket` (2 keys, 9 byte), `depositLiquidity` (8 keys, 16 byte) — semua ke program `GV1F…` |

## 8. Rencana integrasi bot (rekomendasi, belum dibangun)

1. ✅ DONE 3 Des 2026 12:41 WIB — devnet SOL didapat (Toni klaim 1 SOL) → siklus live
   `createMarket → swap → resolve → claim` lengkap, signature di
   `research/live-cycle/receipts.log` + §7. Script: `research/live-cycle/live-cycle.cjs`.
2. Bot Telegram (grammY/Telegraf, Node CJS): satu keypair treasury bot
   (file 600, env `BOT_KEYPAIR_PATH`); simpan market di SQLite/JSON
   (`marketId, marketPda, name, endTs, authority`).
3. Command: `/market <pertanyaan> | <durasi jam> | <harga%> | <seed>` →
   `createMarket`; `/trade <id> <yes|no> <jumlah>` → quote + `swap`;
   `/positions` → `fetchLpPosition` + saldo YES/NO; `/resolve <id> <yes|no>`
   (admin-only) → `resolveMarket`; `/claim <id>` → `claimWinnings`.
4. Job polling tiap 30–60 dtk: cek market mendekati `endTs` → ingatkan resolver;
   setelah resolve → umumkan + ingatkan klaim.
5. Opsional (nilai tambah hackathon): oracle harga (Pyth) untuk resolve otomatis
   market harga, multi-outcome group, atau bet vault 1v1.

## 9. Pelajaran dari live cycle test (3 Des 2026)

Semua diverifikasi dari kegagalan nyata + source program di `research/pm-amm`
(siklus penuh: `research/live-cycle/live-cycle.cjs`, receipts
`research/live-cycle/receipts.log`).

1. **Durasi market harus > 300 detik (STRICT).** On-chain
   `require!(end_ts > now + MIN_DURATION_SECS)` (`initialize_market.rs`,
   `MIN_DURATION_SECS = 300`) — durasi 300 detik persis gagal `InvalidDuration`
   (6012) karena SDK menghitung `end_ts = now + duration`. Pakai 600 detik
   untuk margin vs clock skew. (Spec lama "min 300 dtk" salah dalam praktik.)
2. **WebSocket RPC mati lewat egress proxy → `sendAndConfirm` timeout palsu.**
   `wss://api.devnet.solana.com` gagal TLS (`ws error: EPROTO … wrong version
   number`), sehingga `AnchorProvider.sendAndConfirm` jatuh ke polling legacy
   dan melempar `TransactionExpiredTimeoutError` setelah 30 dtk — padahal tx
   SUDAH final di chain (createMarket `3cRdxdVz…`, slot 528919868, err null).
   Aturan: bila tx terkirim tapi konfirmasi timeout, SELALU cek
   `getSignatureStatus` / `getTransaction` sebelum retry (hindari double trade).
   Untuk test dari VM ini: kirim raw + polling `getSignatureStatus` sampai 120 dtk,
   tanpa WebSocket.
3. **`client.ix.*` TIDAK membuat ATA — `client.send.*` iya.** Swap/claim mentah
   gagal `AccountNotInitialized` (3012) untuk `user_yes`/`user_no` bila ATA
   belum ada. Buat kedua ATA (YES + NO) dulu — boleh dalam tx yang sama,
   sebelum instruksi swap/claim.
4. **Accrue dulu sebelum quote.** Swap on-chain memanggil `accrue_first()`
   sebelum menghitung output, jadi harganya memakai reserve PASCA-accrual —
   sementara quote off-chain memakai reserve STALE pra-accrual. Market yang
   belum di-accrue sejak dibuat (~3 menit) membuat quote meleset jauh
   (6,61M → 3,66M unit) dan swap gagal `SlippageExceeded` (6007) walau
   slippage 1%. Kirim instruksi `accrue` dulu, lalu quote fresh.
5. **Quote melayang cepat dekat expiry.** `L_eff = L_0·√(T−t)` menyusut saat
   `t → T`, sehingga output quote naik ~0,5%/detik di menit-menit akhir
   (3,66M → 4,68M dalam 60 detik). Slippage 1% tidak selamat dari latensi
   quote → kirim multi-detik lewat proxy VM. Test ini memakai 5% (parameter
   test saja); default produksi di `src/amm/pmamm.cjs` tetap 1%. Bot harus
   re-quote sesaat sebelum kirim dan/atau melonggarkan slippage dekat expiry.
6. **`getLatestBlockhash` devnet mengembalikan `lastValidBlockHeight` basi.**
   Terverifikasi: slot 528921007 vs lastValid 515984801 (selisih konstan
   ~12,9 jt slot) — tapi tx yang dikirim dengan blockhash itu TETAP final
   (accrue `4HcNFRPp…`, slot 528920929). Jangan pakai `lastValidBlockHeight`
   untuk cek expiry blockhash di devnet; andalkan timeout polling.
7. **Timeout konfirmasi 30 detik itu default web3.js, BISA dinaikkan — dan
   timeout TIDAK berarti tx gagal.** `Connection.confirmTransaction`
   (legacy strategy) memakai `this._confirmTransactionInitialTimeout ||
   30_000` untuk commitment "confirmed". Dua tx createMarket Toni
   (3 Des 2026, `2zXwNbVM…` slot 528934013 dan `fcr3rWqa…` slot 528934157)
   dua-duanya landing (err null) padahal SDK melempar
   `TransactionExpiredTimeoutError` dan bot melapor "Failed to create
   market" — double-tap Toni bikin DUA market duplikat ("will trump price
   gonna up", 50 mUSDC seed masing-masing). Perbaikan (commit `0d85167`):
   `makeConnection` memakai `confirmTransactionInitialTimeout: 90_000`,
   dan `createMarket` memulihkan timeout — ekstrak signature dari pesan
   error, poll `getTransaction` sampai 60 detik, decode marketId dari
   instruksi `initializeMarket` pertama, derive PDA, kembalikan hasil
   normal supaya market tercatat di store. Terverifikasi live dengan
   tx `fcr3rWqa…` → market `177389478065909`. (Pelajaran 2 di atas
   adalah gejalanya; ini perbaikan permanennya.)
8. **Telegram hanya mengizinkan SATU consumer `getUpdates` — instance bot
   kedua = 409 Conflict dan bot mati.** Terjadi 3 Des 2026 ~13:29 WIB:
   bot Inggris (pid 8390, start 06:23:30Z) mati `GrammyError: Call to
   'getUpdates' failed! (409: Conflict: terminated by other getUpdates
   request)` di tengah alur /market Toni — tersangka utama
   `record-telegram.mjs` yang men-spawn bot kedua selagi satu sudah
   polling. Perbaikan (commit `0d85167`, tooling lokal di `research/demo`,
   gitignored): `run-bot-demo.ts` memakai PID lockfile (`bot.pid`) dan
   menolak start kedua; `record-telegram.mjs` mengecek lockfile/pgrep dan
   TIDAK spawn bila bot sudah jalan. Jangan pernah `pkill` dengan pola
   yang juga muncul di perintah launch sendiri (pernah mematikan shell
   sendiri). Restart bot harus `setsid nohup … &` supaya selamat dari
   cleanup process-group exec session (bot yang di-start biasa mati diam
   diam ~1 jam kemudian tanpa jejak di log, lockfile terhapus bersih
   lewat handler SIGTERM).
9. **Callback `trade:` off-by-one — confirm TIDAK PERNAH jalan.** Terjadi
   3 Des 2026 19:38 WIB: Toni kirim `/trade yes 2` → quote OK → tap ✅
   confirm → bot jawab "❌ Market not found." Penyebab
   (`src/bot/bot.ts:253`): `const [, marketId, side, amountStr] =
   payload.split(":")`, padahal `ctx.match[1]` dari `/^trade:(.+)$/`
   sudah `"marketId:side:amount"` (prefix `trade:` sudah dimakan regex)
   — koma depan melewati market ID, lookup jalan di marketId=`"yes"`.
   Confirm button belum pernah dites end-to-end sebelumnya (live cycle
   test swap langsung via script). Perbaikan (commit `5e260f2`): hapus
   koma depan; regression test `test/trade-confirm.test.ts` (fake
   callback_query ke handler asli, 22/22 pass; mutation check: test FAIL
   di baris lama). Aturan: setiap callback handler baru WAJIB punya test
   dengan payload persis seperti yang dikirim tombolnya.

## 10. Referensi di repo clone

- `research/pm-amm/HACKATHON.md` — kit hackathon (konstanta, faucet, quickstart)
- `research/pm-amm/DEVNET.md` — faucet internals, rate limit, operator keys
- `research/pm-amm/CLAUDE.md` — state kanonik, histori sprint, invarian math
- `research/pm-amm/llms.txt` — peta repo
- `research/pm-amm/packages/sdk/llms.txt` — referensi API SDK lengkap (mesin)
- `research/pm-amm/packages/sdk/src/send.ts` — implementasi `send.*`
- `research/pm-amm/examples/quickstart-devnet/index.cjs` — pola kanonik Node CJS
- `research/pm-amm/doc/api-reference.md` — referensi instruksi on-chain
- `research/pm-amm/idl/pm_amm.json` — IDL (34 instruksi)
