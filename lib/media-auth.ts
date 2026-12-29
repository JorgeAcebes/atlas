import crypto from "node:crypto";

export const MEDIA_AUTH_COOKIE_NAME = "atlas_media_auth";
const DEFAULT_TTL_SECONDS = 2 * 60 * 60; // 2 hours

function getMediaAuthKey(): Buffer | null {
  const rawSecret =
    process.env.ATLAS_UPLOAD_TOKEN_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!rawSecret) return null;
  return Buffer.from(
    crypto.hkdfSync("sha256", rawSecret, "", "atlas-media-session-v1", 32)
  );
}

/**
 * Signs an HttpOnly media-session cookie (`v1.<payload>.<sig>`) used by
 * `/api/photos/view/*` to authorize private summit photos rendered in `<img>` tags.
 */
export function signMediaAuthCookie(
  userId: string,
  ttlSeconds: number = DEFAULT_TTL_SECONDS
): string | null {
  if (!userId) return null;
  const key = getMediaAuthKey();
  if (!key) return null;

  const payload = {
    uid: userId,
    exp: Math.floor(Date.now() / 1000) + Math.max(60, ttlSeconds),
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", key).update(encoded).digest("base64url");
  return `v1.${encoded}.${sig}`;
}

/**
 * Verifies the signed `atlas_media_auth` cookie using constant-time comparison.
 */
export function verifyMediaAuthCookie(
  cookieValue: string | null | undefined
): { userId: string } | null {
  if (!cookieValue || typeof cookieValue !== "string") return null;
  const parts = cookieValue.split(".");
  if (parts.length !== 3 || parts[0] !== "v1" || !parts[1] || !parts[2]) return null;

  const key = getMediaAuthKey();
  if (!key) return null;

  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(parts[2], "base64url");
  } catch {
    return null;
  }

  const expectedSig = crypto.createHmac("sha256", key).update(parts[1]).digest();
  if (
    providedSig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(providedSig, expectedSig)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (
      !parsed ||
      typeof parsed.uid !== "string" ||
      !parsed.uid ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return { userId: parsed.uid };
  } catch {
    return null;
  }
}

export function extractCookieValue(
  cookieHeader: string | null,
  name: string
): string | null {
  if (!cookieHeader) return null;
  const prefix = `${name}=`;
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      try {
        return decodeURIComponent(trimmed.slice(prefix.length));
      } catch {
        return trimmed.slice(prefix.length);
      }
    }
  }
  return null;
}
