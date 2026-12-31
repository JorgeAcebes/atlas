import { NextResponse } from "next/server";
import {
  checkDistributedRateLimit,
  geocodingClientRateLimiter,
  getClientIp,
  getRateLimitAdminClient,
  throttleNominatim,
} from "@/lib/rate-limit";

const NOMINATIM_USER_AGENT = "Atlas-App/1.0 (+https://atlas-log.vercel.app)";
const CACHE_TTL_MS = 3_600_000; // 1 hour
const MAX_CACHE_ENTRIES = 500;
const geocodingCache = new Map<string, { data: unknown; expiresAt: number }>();

function getCachedGeocode(key: string): unknown | null {
  const entry = geocodingCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    geocodingCache.delete(key);
    return null;
  }
  return entry.data;
}

function setCachedGeocode(key: string, data: unknown): void {
  if (geocodingCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = geocodingCache.keys().next().value;
    if (oldestKey) geocodingCache.delete(oldestKey);
  }
  geocodingCache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
}

export async function GET(request: Request) {
  let isReverse = false;
  try {
    const { searchParams } = new URL(request.url);
    const type = searchParams.get("type") || "search";
    isReverse = type === "reverse";

    const ip = getClientIp(request);
    const rateCheck = await checkDistributedRateLimit(
      geocodingClientRateLimiter,
      `geo:${ip}`,
      1,
      1,
      getRateLimitAdminClient()
    );
    if (!rateCheck.success) {
      return NextResponse.json(
        { error: "Demasiadas peticiones de búsqueda. Por favor, espera un momento." },
        {
          status: 429,
          headers: {
            "Retry-After": Math.max(1, Math.ceil(rateCheck.resetMs / 1000)).toString(),
            "X-RateLimit-Limit": rateCheck.limit.toString(),
            "X-RateLimit-Remaining": "0",
          },
        }
      );
    }

    if (type === "reverse") {
      const latRaw = searchParams.get("lat");
      const lngRaw = searchParams.get("lng");
      const lat = latRaw !== null && latRaw !== "" ? Number(latRaw) : NaN;
      const lng = lngRaw !== null && lngRaw !== "" ? Number(lngRaw) : NaN;
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180
      ) {
        return NextResponse.json({ error: "Coordenadas inválidas" }, { status: 400 });
      }

      const revKey = `rev:${lat.toFixed(3)},${lng.toFixed(3)}`;
      const cachedRev = getCachedGeocode(revKey);
      if (cachedRev) {
        return NextResponse.json(cachedRev, {
          headers: {
            "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
          },
        });
      }

      await throttleNominatim(1000);

      const revUrl = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}&zoom=10&accept-language=es`;
      const revRes = await fetch(revUrl, {
        headers: {
          "User-Agent": NOMINATIM_USER_AGENT,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(5000),
        next: { revalidate: 3600 },
      });

      if (!revRes.ok) {
        return NextResponse.json({ error: "Reverse geocoding failed" }, { status: 502 });
      }

      const revData = await revRes.json();
      setCachedGeocode(revKey, revData);
      return NextResponse.json(revData, {
        headers: {
          "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
        },
      });
    }

    const query = searchParams.get("q");
    const trimmed = query ? query.trim() : "";

    if (!trimmed || trimmed.length < 2 || trimmed.length > 200) {
      return NextResponse.json([]);
    }

    const searchKey = `q:${trimmed.toLowerCase()}`;
    const cachedSearch = getCachedGeocode(searchKey);
    if (cachedSearch) {
      return NextResponse.json(cachedSearch, {
        headers: {
          "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
        },
      });
    }

    await throttleNominatim(1000);

    const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(trimmed)}&limit=5&accept-language=es`;

    const res = await fetch(url, {
      headers: {
        "User-Agent": NOMINATIM_USER_AGENT,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(5000),
      next: { revalidate: 3600 },
    });

    if (!res.ok) {
      console.warn(`Nominatim geocoding responded with status ${res.status}`);
      return NextResponse.json([]);
    }

    const data = await res.json();
    if (!Array.isArray(data)) {
      return NextResponse.json([]);
    }

    setCachedGeocode(searchKey, data);

    return NextResponse.json(data, {
      headers: {
        "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
      },
    });
  } catch (err: any) {
    console.error("Geocoding proxy error:", err);
    if (isReverse) {
      const isTimeout = err?.name === "TimeoutError" || err?.name === "AbortError";
      return NextResponse.json(
        { error: "Geocoding upstream unavailable" },
        { status: isTimeout ? 504 : 502 }
      );
    }
    return NextResponse.json([]);
  }
}
