import type { NextConfig } from "next";

// The pm-AMM SDK + Anchor are CJS. Keep them external on the server so the
// API routes can load the CJS builds via createRequire (see src/lib/solana.ts).
const nextConfig: NextConfig = {
  serverExternalPackages: ["@anchor-lang/core", "@pm-amm/sdk"],
  // Silence the "multiple lockfiles" workspace-root warning: this dashboard
  // is a standalone app with its own package-lock.json.
  outputFileTracingRoot: __dirname,
};

export default nextConfig;
