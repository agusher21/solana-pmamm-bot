// Regression test — 3 Des 2026: dua tx createMarket Toni landing di devnet
// padahal SDK melempar "Transaction was not confirmed in 30.00 seconds".
// Penyebab 1: regex pengekstrak signature salah (signature Solana 88
// karakter, bukan 32-44). createMarket kini memulihkan tx yang timeout;
// test ini mengunci ekstraksi signature-nya (pure, offline).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { extractSignatureFromError, makeConnection } = require("../src/amm/pmamm.cjs");

const REAL_SIG =
  "fcr3rWqa4Kmi2BQF2bGAUJ74nv564fU6pqJkMQ2zKiJGUxaH4dr4Nogc5mqf2J7wdk9FVQX6DKRtp2GbSDbMyzy";

describe("timeout recovery (3 Des 2026)", () => {
  it("extracts the 88-char signature from the web3.js timeout message", () => {
    const err = new Error(
      `Transaction was not confirmed in 30.00 seconds. It is unknown if it succeeded or failed. Check signature ${REAL_SIG} using the Solana Explorer or CLI tools.`
    );
    assert.equal(extractSignatureFromError(err), REAL_SIG);
  });

  it("returns null when the error carries no signature", () => {
    assert.equal(extractSignatureFromError(new Error("createMarket: name must be 1..64 bytes")), null);
    assert.equal(extractSignatureFromError(new Error("boom")), null);
    assert.equal(extractSignatureFromError(null), null);
  });

  it("connection carries a 90s confirmation timeout (devnet is slow)", () => {
    const conn = makeConnection();
    assert.equal(conn._confirmTransactionInitialTimeout, 90_000);
  });
});
