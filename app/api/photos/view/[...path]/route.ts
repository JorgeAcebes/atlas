import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  isR2Configured,
  getSanitizedR2Credentials,
  getR2Client,
} from "@/lib/r2-storage";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import {
  hasUnsafePathTraversal,
  resolveSafeImageContentType,
} from "@/lib/photo-security";
import {
  API_KEY_PREFIX,
  authenticateApiRequest,
} from "@/lib/api-auth";
import {
  MEDIA_AUTH_COOKIE_NAME,
  extractCookieValue,
  verifyMediaAuthCookie,
} from "@/lib/media-auth";
import {
  checkDistributedRateLimit,
  getClientIp,
  getRateLimitAdminClient,
  photoResizeRateLimiter,
} from "@/lib/rate-limit";

const ALLOWED_THUMB_WIDTHS = new Set([160, 400, 800]);
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const OWNER_PRIVACY_CACHE_TTL_MS = 30_000;
const ownerPrivacyCache = new Map<
  string,
  { isPublic: boolean; sharePhotos: boolean; isTest: boolean; fetchedAt: number }
>();

function parseRequestedWidth(urlStr: string): {
  width: number | null;
  hasExtraParams: boolean;
} {
  try {
    const { searchParams } = new URL(urlStr);
    let hasExtraParams = false;
    for (const k of searchParams.keys()) {
      if (k !== "w") {
        hasExtraParams = true;
        break;
      }
    }
    const raw = searchParams.get("w");
    if (!raw || !/^\d+$/.test(raw)) return { width: null, hasExtraParams };
    const n = Number(raw);
    return { width: ALLOWED_THUMB_WIDTHS.has(n) ? n : null, hasExtraParams };
  } catch {
    return { width: null, hasExtraParams: false };
  }
}

function isAvatarKey(storageKey: string): boolean {
  const parts = storageKey.split("/");
  if (parts.length < 2) return false;
  const second = parts[1].toLowerCase();
  return second === "avatar" || second.startsWith("avatar.") || second.startsWith("avatar-");
}

function normalizeEtagToken(tag: string): string {
  return tag.trim().replace(/^W\//i, "");
}

function buildEffectiveEtag(
  upstreamEtag: string | undefined,
  width: number | null
): string | null {
  if (!upstreamEtag) return null;
  const base = upstreamEtag.trim().replace(/^"|"$/g, "");
  if (!base) return null;
  return width ? `"${base}-w${width}"` : `"${base}"`;
}

function matchesIfNoneMatch(
  ifNoneMatch: string | null,
  effectiveEtag: string | null
): boolean {
  if (!ifNoneMatch || !effectiveEtag) return false;
  const trimmed = ifNoneMatch.trim();
  if (trimmed === "*") return true;
  const targetNorm = normalizeEtagToken(effectiveEtag);
  return trimmed.split(",").some((part) => normalizeEtagToken(part) === targetNorm);
}

async function authorizePhotoAccess(
  request: Request,
  storageKey: string
): Promise<
  | { allowed: true; cacheMode: "avatar" | "public" | "private" }
  | { allowed: false; status: 403 | 503 }
> {
  if (isAvatarKey(storageKey)) {
    return { allowed: true, cacheMode: "avatar" };
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!supabaseUrl || !serviceRoleKey) {
    return { allowed: false, status: 503 };
  }

  const ownerId = storageKey.split("/")[0] || "";
  if (!UUID_REGEX.test(ownerId)) {
    return { allowed: false, status: 403 };
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const now = Date.now();
  let privacy = ownerPrivacyCache.get(ownerId);
  if (!privacy || now - privacy.fetchedAt > OWNER_PRIVACY_CACHE_TTL_MS) {
    const { data: ownerProfile, error } = await supabaseAdmin
      .from("profiles")
      .select("is_public, share_photos, is_test")
      .eq("id", ownerId)
      .maybeSingle();

    if (error) {
      return { allowed: false, status: 503 };
    }
    if (!ownerProfile) {
      return { allowed: false, status: 403 };
    }

    privacy = {
      isPublic: Boolean(ownerProfile.is_public),
      sharePhotos: ownerProfile.share_photos !== false,
      isTest: Boolean(ownerProfile.is_test),
      fetchedAt: now,
    };
    if (ownerPrivacyCache.size > 1000) ownerPrivacyCache.clear();
    ownerPrivacyCache.set(ownerId, privacy);
  }

  if (privacy.isPublic && privacy.sharePhotos && !privacy.isTest) {
    return { allowed: true, cacheMode: "public" };
  }

  // Private profile, is_test profile, or share_photos disabled -> require authenticated owner or accepted follower
  let viewerId: string | null = null;
  const mediaCookie = extractCookieValue(
    request.headers.get("cookie"),
    MEDIA_AUTH_COOKIE_NAME
  );
  const verifiedCookie = verifyMediaAuthCookie(mediaCookie);
  if (verifiedCookie) {
    viewerId = verifiedCookie.userId;
  } else {
    const authHeader = request.headers.get("Authorization")?.trim();
    const bearerMatch = authHeader?.match(/^Bearer\s+(.+)$/i);
    const bearerToken = bearerMatch?.[1]?.trim() || request.headers.get("X-API-Key")?.trim();
    if (bearerToken) {
      if (bearerToken.startsWith(API_KEY_PREFIX)) {
        const apiAuth = await authenticateApiRequest(request, {
          requiredScope: "read",
          supabaseAdminOverride: supabaseAdmin,
        });
        if (apiAuth.ok && apiAuth.auth) {
          viewerId = apiAuth.auth.userId;
        }
      } else {
        const { data: userData } = await supabaseAdmin.auth.getUser(bearerToken);
        viewerId = userData?.user?.id || null;
      }
    }
  }

  if (!viewerId) {
    return { allowed: false, status: 403 };
  }
  if (viewerId === ownerId) {
    return { allowed: true, cacheMode: "private" };
  }
  if (privacy.isTest || !privacy.sharePhotos) {
    return { allowed: false, status: 403 };
  }

  const { data: conn } = await supabaseAdmin
    .from("connections")
    .select("status")
    .eq("follower_id", viewerId)
    .eq("following_id", ownerId)
    .eq("status", "accepted")
    .maybeSingle();

  if (!conn) {
    return { allowed: false, status: 403 };
  }

  return { allowed: true, cacheMode: "private" };
}

function buildCacheHeaders(
  cacheMode: "avatar" | "public" | "private"
): Record<string, string> {
  if (cacheMode === "avatar") {
    return {
      "Cache-Control": "public, max-age=31536000, immutable",
      "CDN-Cache-Control": "public, max-age=31536000, immutable",
    };
  }
  if (cacheMode === "public") {
    return {
      "Cache-Control": "public, max-age=300, stale-while-revalidate=600",
      "CDN-Cache-Control": "public, max-age=300, stale-while-revalidate=600",
    };
  }
  return {
    "Cache-Control": "private, no-store",
    "CDN-Cache-Control": "private, no-store",
    Vary: "Cookie, Authorization",
  };
}

async function resizeBufferToWebp(input: Buffer, width: number): Promise<Buffer | null> {
  try {
    const sharp = (await import("sharp")).default;
    return await sharp(input, { failOn: "none", limitInputPixels: 50_000_000 })
      .rotate()
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: 78 })
      .toBuffer();
  } catch {
    return null;
  }
}

export async function GET(
  request: Request,
  context: { params: Promise<{ path: string[] }> }
) {
  try {
    const { path } = await context.params;
    if (!path || path.length === 0) {
      return new NextResponse("Not Found", { status: 404 });
    }

    const { width: requestedWidth, hasExtraParams } = parseRequestedWidth(request.url);
    const ifNoneMatch = request.headers.get("if-none-match")?.trim() || null;

    // Reject path traversal before decoding or joining segments
    for (const seg of path) {
      if (hasUnsafePathTraversal(seg)) {
        return new NextResponse("Invalid path", { status: 400 });
      }
    }

    const keysToTry: string[] = [];
    try {
      const decodedKey = path.map((seg) => decodeURIComponent(seg)).join("/");
      if (decodedKey && !hasUnsafePathTraversal(decodedKey)) {
        keysToTry.push(decodedKey);
      }
    } catch {
      return new NextResponse("Invalid path", { status: 400 });
    }

    const directKey = path.join("/");
    if (directKey && !hasUnsafePathTraversal(directKey) && !keysToTry.includes(directKey)) {
      keysToTry.push(directKey);
    }

    if (keysToTry.length === 0) {
      return new NextResponse("Invalid path", { status: 400 });
    }

    // Block unconfirmed staging objects from ever being served publicly
    if (keysToTry.some((k) => k.startsWith("staging/") || k === "staging")) {
      return new NextResponse("Forbidden", {
        status: 403,
        headers: { "Cache-Control": "private, no-store" },
      });
    }

    // Prevent cache-busting CPU DoS on on-demand Sharp resizes
    if (requestedWidth) {
      if (hasExtraParams) {
        return new NextResponse("Invalid query parameters", { status: 400 });
      }
      const ip = getClientIp(request);
      const rate = await checkDistributedRateLimit(
        photoResizeRateLimiter,
        `resize:${ip}`,
        60,
        120,
        getRateLimitAdminClient()
      );
      if (!rate.success) {
        return new NextResponse("Too Many Requests", {
          status: 429,
          headers: {
            "Retry-After": Math.max(1, Math.ceil(rate.resetMs / 1000)).toString(),
          },
        });
      }
    }

    // Enforce profile/follower access control before serving any object
    const access = await authorizePhotoAccess(request, keysToTry[0]);
    if (!access.allowed) {
      return new NextResponse(access.status === 503 ? "Service Unavailable" : "Forbidden", {
        status: access.status,
        headers: { "Cache-Control": "private, no-store", Vary: "Cookie, Authorization" },
      });
    }

    const cacheHeaders = buildCacheHeaders(access.cacheMode);

    // 1. Serve primarily from Cloudflare R2 (streamed without full-buffer RAM allocation unless resizing)
    if (isR2Configured()) {
      let s3Res: any = null;
      let finalKey = keysToTry[0];

      try {
        const { bucket } = getSanitizedR2Credentials();
        const client = getR2Client();

        for (const testKey of keysToTry) {
          try {
            const res = await client.send(
              new GetObjectCommand({
                Bucket: bucket,
                Key: testKey,
              })
            );
            if (res.Body) {
              s3Res = res;
              finalKey = testKey;
              break;
            }
          } catch (keyErr: any) {
            if (keyErr?.name !== "NoSuchKey" && keyErr?.$metadata?.httpStatusCode !== 404) {
              console.warn(`[Photos Proxy] Error fetching '${testKey}' from R2:`, keyErr?.message || keyErr);
            }
          }
        }

        if (s3Res && s3Res.Body) {
          const contentType = resolveSafeImageContentType(s3Res.ContentType, finalKey);
          const effectiveEtag = buildEffectiveEtag(s3Res.ETag, requestedWidth);
          const headers: Record<string, string> = {
            "Content-Type": contentType,
            ...cacheHeaders,
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
          };
          if (effectiveEtag) {
            headers["ETag"] = effectiveEtag;
          }

          if (matchesIfNoneMatch(ifNoneMatch, effectiveEtag)) {
            if (typeof s3Res.Body.destroy === "function") {
              s3Res.Body.destroy();
            } else if (typeof s3Res.Body.cancel === "function") {
              await s3Res.Body.cancel().catch(() => {});
            }
            return new NextResponse(null, { status: 304, headers });
          }

          if (requestedWidth && contentType !== "image/gif") {
            const bytes = await s3Res.Body.transformToByteArray();
            const origBuf = Buffer.from(bytes);
            const resized = await resizeBufferToWebp(origBuf, requestedWidth);
            if (resized) {
              headers["Content-Type"] = "image/webp";
              headers["Content-Length"] = String(resized.byteLength);
              return new NextResponse(resized as unknown as BodyInit, { status: 200, headers });
            }
            headers["Content-Length"] = String(origBuf.byteLength);
            return new NextResponse(origBuf as unknown as BodyInit, { status: 200, headers });
          }

          if (typeof s3Res.ContentLength === "number" && s3Res.ContentLength >= 0) {
            headers["Content-Length"] = String(s3Res.ContentLength);
          }

          if (typeof s3Res.Body.transformToWebStream === "function") {
            return new NextResponse(s3Res.Body.transformToWebStream(), {
              status: 200,
              headers,
            });
          }

          const bytes = await s3Res.Body.transformToByteArray();
          headers["Content-Length"] = String(bytes.byteLength);
          return new NextResponse(Buffer.from(bytes), {
            status: 200,
            headers,
          });
        }
      } catch (r2Err) {
        console.warn("[Photos Proxy] Cloudflare R2 error, falling back to Supabase Storage:", r2Err);
      }
    }

    // 2. Defensive fallback to Supabase Storage (legacy photos)
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseKey =
      process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (supabaseUrl && supabaseKey) {
      try {
        const supabase = createClient(supabaseUrl, supabaseKey, {
          auth: { autoRefreshToken: false, persistSession: false },
        });

        for (const testKey of keysToTry) {
          const { data: blob, error: sbError } = await supabase.storage
            .from("summit-photos")
            .download(testKey);

          if (!sbError && blob) {
            const contentType = resolveSafeImageContentType(blob.type, testKey);
            const baseHeaders: Record<string, string> = {
              "Content-Type": contentType,
              ...cacheHeaders,
              "X-Content-Type-Options": "nosniff",
              "Content-Security-Policy": "default-src 'none'; sandbox",
            };

            if (requestedWidth && contentType !== "image/gif") {
              const origBuf = Buffer.from(await blob.arrayBuffer());
              const resized = await resizeBufferToWebp(origBuf, requestedWidth);
              if (resized) {
                baseHeaders["Content-Type"] = "image/webp";
                baseHeaders["Content-Length"] = String(resized.byteLength);
                return new NextResponse(resized as unknown as BodyInit, {
                  status: 200,
                  headers: baseHeaders,
                });
              }
              baseHeaders["Content-Length"] = String(origBuf.byteLength);
              return new NextResponse(origBuf as unknown as BodyInit, {
                status: 200,
                headers: baseHeaders,
              });
            }

            baseHeaders["Content-Length"] = String(blob.size);
            return new NextResponse(blob.stream(), {
              status: 200,
              headers: baseHeaders,
            });
          }
        }
      } catch (sbErr) {
        console.warn("[Photos Proxy] Supabase Storage fallback unavailable:", sbErr);
      }
    }

    return new NextResponse("Foto no encontrada", { status: 404 });
  } catch (err: any) {
    if (err?.name === "NoSuchKey" || err?.$metadata?.httpStatusCode === 404) {
      return new NextResponse("Foto no encontrada", { status: 404 });
    }
    console.error("Error al servir foto:", err);
    return new NextResponse("Error al servir la foto", { status: 500 });
  }
}
