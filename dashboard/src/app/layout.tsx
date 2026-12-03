import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "pm-AMM Markets — Solana Devnet",
  description:
    "Live YES/NO prediction markets on pm-AMM (Solana devnet). Read-only dashboard — mock USDC, no real funds.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="topbar">
          <a className="brand" href="/">
            <span className="brand-mark">◐</span> pm-AMM <span className="brand-sub">Markets</span>
          </a>
          <span className="net-badge">Solana Devnet</span>
        </header>
        <main className="container">{children}</main>
        <footer className="footer">
          <span>Devnet only — mock USDC, no real funds.</span>
          <span>
            Read-only dashboard · pm-AMM program{" "}
            <code>GV1FMG…TwN16y</code> ·{" "}
            <a href="#" title="Repository link — placeholder until the repo is public">
              GitHub repo (link TBD)
            </a>
          </span>
        </footer>
      </body>
    </html>
  );
}
