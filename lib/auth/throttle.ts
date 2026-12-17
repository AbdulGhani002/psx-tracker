import type { NextRequest } from "next/server";

// A count of tries in memory, per address or per user (one server, one
// process). After `max` in a quarter of an hour the next quarter is closed.
const WINDOW_MS = 15 * 60 * 1000;
type Bucket = { n: number; first: number; blockedUntil: number };

export class Throttle {
  private seen = new Map<string, Bucket>();
  constructor(private max: number) {}

  // Seconds still to wait, or 0.
  blocked(key: string, now = Date.now()): number {
    const b = this.seen.get(key);
    if (!b) return 0;
    if (b.blockedUntil > now) return Math.ceil((b.blockedUntil - now) / 1000);
    if (now - b.first > WINDOW_MS) this.seen.delete(key);
    return 0;
  }

  count(key: string, now = Date.now()): void {
    if (this.seen.size > 5000) this.seen.clear();
    const b = this.seen.get(key) ?? { n: 0, first: now, blockedUntil: 0 };
    b.n += 1;
    if (b.n >= this.max) b.blockedUntil = now + WINDOW_MS;
    this.seen.set(key, b);
  }

  clear(key: string): void {
    this.seen.delete(key);
  }
}

// Trust X-Real-IP: nginx sets it from $remote_addr, so a client can't forge it.
// X-Forwarded-For is APPENDED to by nginx ($proxy_add_x_forwarded_for), so its
// FIRST entry is whatever the caller sent; if it is needed, the LAST hop is
// the one nginx added.
export function clientIp(req: NextRequest): string {
  const real = req.headers.get("x-real-ip");
  if (real) return real.trim();
  const hops = (req.headers.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return hops[hops.length - 1] ?? "unknown";
}
