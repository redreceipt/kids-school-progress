/**
 * In-process fixed-window rate limits for sign-in. Enough for a single
 * server; a multi-instance deployment would need a shared store.
 */
const store = globalThis as { __kspRateLimits?: Map<string, { count: number; resetAt: number }> };
const windows = (store.__kspRateLimits ??= new Map());

/** Count one hit for `key`; false once it exceeds `limit` within `windowMs`. */
export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  const entry = windows.get(key);
  if (!entry || entry.resetAt <= now) {
    if (windows.size > 10_000) {
      for (const [k, v] of windows) if (v.resetAt <= now) windows.delete(k);
    }
    windows.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  entry.count += 1;
  return entry.count <= limit;
}

/** The client IP: the last X-Forwarded-For entry, which our proxy appends. */
export function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",").pop()?.trim() || "unknown";
}
