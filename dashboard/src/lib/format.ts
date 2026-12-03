export function pct(p: number): string {
  return `${(p * 100).toFixed(1)}%`;
}

export function fmtUsdc(n: number): string {
  if (n >= 1000) return `${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

export function shortAddr(addr: string): string {
  return addr.length > 11 ? `${addr.slice(0, 4)}…${addr.slice(-4)}` : addr;
}

export function timeAgo(ts: number): string {
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - ts);
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export function timeLeft(endTs: number): string {
  const diff = endTs - Math.floor(Date.now() / 1000);
  if (diff <= 0) return "ended";
  if (diff < 3600) return `${Math.floor(diff / 60)}m left`;
  if (diff < 86400) {
    const h = Math.floor(diff / 3600);
    const m = Math.floor((diff % 3600) / 60);
    return `${h}h ${m}m left`;
  }
  const d = Math.floor(diff / 86400);
  const h = Math.floor((diff % 86400) / 3600);
  return `${d}d ${h}h left`;
}

export function fmtDateTime(ts: number): string {
  return new Date(ts * 1000).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
