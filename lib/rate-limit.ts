/**
 * Rate limiting & client IP extraction utilities for API endpoints.
 */
import { createClient } from "@supabase/supabase-js";

export interface RateLimitResult {
  success: boolean;
  limit: number;
  remaining: number;
  resetMs: number;
}

export interface RateLimiterOptions {
  windowMs: number;
  max: number;
}

export class RateLimiter {
  private windowMs: number;
  private max: number;
  private maxEntries: number;
  private lastPruneAt = 0;
  private hits: Map<string, number[]> = new Map();

  constructor(options: RateLimiterOptions & { maxEntries?: number }) {
    this.windowMs = options.windowMs;
    this.max = options.max;
    this.maxEntries = options.maxEntries ?? 5000;
  }

  private pruneExpired(now: number): void {
    this.lastPruneAt = now;
    const windowStart = now - this.windowMs;
    for (const [k, ts] of this.hits.entries()) {
      const active = ts.filter((t) => t > windowStart);
      if (active.length === 0) {
        this.hits.delete(k);
      } else if (active.length !== ts.length) {
        this.hits.set(k, active);
      }
    }
    if (this.hits.size > this.maxEntries) {
      const toEvict = this.hits.size - this.maxEntries;
      let evicted = 0;
      for (const oldestKey of this.hits.keys()) {
        this.hits.delete(oldestKey);
        evicted += 1;
        if (evicted >= toEvict) break;
      }
    }
  }

  public check(key: string): RateLimitResult {
    const now = Date.now();
    if (this.hits.size > 1000 && now - this.lastPruneAt > 5000) {
      this.pruneExpired(now);
    }

    const timestamps = this.hits.get(key) || [];
    const windowStart = now - this.windowMs;
    const validTimestamps = timestamps.filter((t) => t > windowStart);

    if (validTimestamps.length >= this.max) {
      const oldest = validTimestamps[0];
      const resetMs = Math.max(0, oldest + this.windowMs - now);
      this.hits.set(key, validTimestamps);
      return {
        success: false,
        limit: this.max,
        remaining: 0,
        resetMs,
      };
    }

    validTimestamps.push(now);
    this.hits.set(key, validTimestamps);

    return {
      success: true,
      limit: this.max,
      remaining: this.max - validTimestamps.length,
      resetMs: this.windowMs,
    };
  }

  public reset(key?: string): void {
    if (key) {
      this.hits.delete(key);
    } else {
      this.hits.clear();
    }
  }
}

export function getClientIp(request: Request): string {
  const vercelForwardedFor = request.headers.get("x-vercel-forwarded-for");
  if (vercelForwardedFor) {
    const firstVercelIp = vercelForwardedFor.split(",")[0].trim();
    if (firstVercelIp) return firstVercelIp;
  }

  const cfConnectingIp = request.headers.get("cf-connecting-ip");
  if (cfConnectingIp && cfConnectingIp.trim()) {
    return cfConnectingIp.trim();
  }

  const xRealIp = request.headers.get("x-real-ip");
  if (xRealIp && xRealIp.trim()) {
    return xRealIp.trim();
  }

  const xForwardedFor = request.headers.get("x-forwarded-for");
  if (xForwardedFor) {
    const firstIp = xForwardedFor.split(",")[0].trim();
    if (firstIp) return firstIp;
  }

  return "127.0.0.1";
}

/**
 * Distributed rate limit backed by Supabase `check_rate_limit` RPC,
 * gracefully falling back to the bounded in-memory limiter if RPC is unavailable.
 */
export async function checkDistributedRateLimit(
  fallbackLimiter: RateLimiter,
  key: string,
  windowSeconds: number,
  max: number,
  supabaseAdmin?: any
): Promise<RateLimitResult> {
  if (supabaseAdmin && typeof supabaseAdmin.rpc === "function") {
    try {
      const { data, error } = await supabaseAdmin.rpc("check_rate_limit", {
        p_key: key,
        p_window_seconds: windowSeconds,
        p_max: max,
      });
      const row = Array.isArray(data) ? data[0] : data;
      if (!error && row && typeof row.allowed === "boolean") {
        return {
          success: row.allowed,
          limit: max,
          remaining: typeof row.remaining === "number" ? row.remaining : 0,
          resetMs: typeof row.reset_ms === "number" ? row.reset_ms : windowSeconds * 1000,
        };
      }
    } catch {
      /* fallback to in-memory limiter */
    }
  }
  return fallbackLimiter.check(key);
}

export const authRateLimiter = new RateLimiter({
  windowMs: 60 * 1000,
  max: 10,
});

export const uploadRateLimiter = new RateLimiter({
  windowMs: 60 * 1000,
  max: 30,
});

export const apiRateLimiter = new RateLimiter({
  windowMs: 60 * 1000,
  max: 120,
});

export const mcpRateLimiter = new RateLimiter({
  windowMs: 60 * 1000,
  max: 120,
});

export const photoResizeRateLimiter = new RateLimiter({
  windowMs: 60 * 1000,
  max: 120,
});

let cachedRateLimitAdmin: any = null;
let cachedRateLimitSig = "";

/**
 * Returns a lazy singleton service-role Supabase client for distributed RPC rate limiting,
 * or null when env vars are missing (e.g. unit tests / local builds without secrets).
 */
export function getRateLimitAdminClient(): any {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;
  const sig = `${url}:${key.length}`;
  if (cachedRateLimitAdmin && cachedRateLimitSig === sig) return cachedRateLimitAdmin;
  cachedRateLimitAdmin = createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  cachedRateLimitSig = sig;
  return cachedRateLimitAdmin;
}

export const geocodingClientRateLimiter = new RateLimiter({
  windowMs: 1000,
  max: 1,
});

export const mediaSessionRateLimiter = new RateLimiter({
  windowMs: 60 * 1000,
  max: 60,
});

export const photoDeleteRateLimiter = new RateLimiter({
  windowMs: 60 * 1000,
  max: 60,
});

let lastNominatimTimestamp = 0;
let nominatimChain: Promise<void> = Promise.resolve();

export async function throttleNominatim(minIntervalMs = 1000): Promise<void> {
  const prevChain = nominatimChain;
  let release: () => void;
  nominatimChain = new Promise<void>((resolve) => {
    release = resolve;
  });

  await prevChain;

  const now = Date.now();
  const elapsed = now - lastNominatimTimestamp;
  const waitMs = Math.max(0, minIntervalMs - elapsed);

  if (waitMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }

  lastNominatimTimestamp = Date.now();
  release!();
}

export function resetNominatimThrottle(): void {
  lastNominatimTimestamp = 0;
  nominatimChain = Promise.resolve();
}
