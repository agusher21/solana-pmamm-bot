// Devnet SOL airdrop for the bot wallet (programmatic route — faucet.solana.com
// says AI agents should use this instead of the web faucet).
// Usage: node scripts/airdrop-devnet.mjs [lamports] — default 0.5 SOL.
import { Connection, PublicKey, LAMPORTS_PER_SOL } from '@solana/web3.js';

const WALLET = 'AFuPAt7B2RTxQSns4Kaw4VnmjHdrD2EqsJpwkQzUTgkm';
const amount = Number(process.argv[2] ?? 0.5 * LAMPORTS_PER_SOL);

const conn = new Connection('https://api.devnet.solana.com', 'confirmed');
const pubkey = new PublicKey(WALLET);

const before = await conn.getBalance(pubkey);
console.log(JSON.stringify({ step: 'before', wallet: WALLET, sol: before / LAMPORTS_PER_SOL }));

const sig = await conn.requestAirdrop(pubkey, amount);
console.log(JSON.stringify({ step: 'airdrop-requested', signature: sig, sol: amount / LAMPORTS_PER_SOL }));

await conn.confirmTransaction(sig, 'confirmed');
const after = await conn.getBalance(pubkey);
console.log(JSON.stringify({ step: 'after', wallet: WALLET, sol: after / LAMPORTS_PER_SOL, signature: sig }));
