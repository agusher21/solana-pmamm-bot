import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assertDevnet,
  DEVNET_CONFIG,
  PROGRAM_ID,
  MUSDC_MINT,
  MAINNET_USDC_MINT,
} from "../src/amm/constants.ts";

test("guard devnet: konfigurasi devnet yang benar lolos", () => {
  assertDevnet(DEVNET_CONFIG);
  assertDevnet({ rpcUrl: "https://api.devnet.solana.com", programId: PROGRAM_ID, mint: MUSDC_MINT });
});

test("guard devnet: tolak mint USDC mainnet", () => {
  assert.throws(
    () => assertDevnet({ ...DEVNET_CONFIG, mint: MAINNET_USDC_MINT }),
    /bukan mUSDC devnet|mainnet/,
  );
});

test("guard devnet: tolak RPC mainnet", () => {
  assert.throws(
    () => assertDevnet({ ...DEVNET_CONFIG, rpcUrl: "https://api.mainnet-beta.solana.com" }),
    /mainnet/,
  );
});

test("guard devnet: tolak RPC bukan devnet (mis. testnet/localhost)", () => {
  assert.throws(
    () => assertDevnet({ ...DEVNET_CONFIG, rpcUrl: "https://api.testnet.solana.com" }),
    /bukan devnet/,
  );
  assert.throws(
    () => assertDevnet({ ...DEVNET_CONFIG, rpcUrl: "http://127.0.0.1:8899" }),
    /bukan devnet/,
  );
});

test("guard devnet: tolak program ID lain", () => {
  assert.throws(
    () => assertDevnet({ ...DEVNET_CONFIG, programId: "11111111111111111111111111111111" }),
    /program ID/,
  );
});

test("guard devnet: tolak RPC kosong", () => {
  assert.throws(() => assertDevnet({ ...DEVNET_CONFIG, rpcUrl: "" }), /RPC URL kosong/);
});
