/**
 * Strict validation for Web Push subscription endpoints and encryption keys.
 * Blocks SSRF, DNS rebinding to arbitrary hosts, non-443 ports, and malformed keys.
 */

const ALLOWED_PUSH_EXACT_HOSTS = new Set([
  "fcm.googleapis.com",
  "android.googleapis.com",
  "updates.push.services.mozilla.com",
]);

const ALLOWED_PUSH_HOST_SUFFIXES = [
  ".push.services.mozilla.com",
  ".push.apple.com",
  ".notify.windows.com",
  ".wns.windows.com",
  ".push.samsungosp.com",
  ".push.opera.com",
];

export function isSafePushEndpoint(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== "string" || rawUrl.length > 2048) return false;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port !== "" && parsed.port !== "443") return false;

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host.includes(":") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    return false;
  }

  if (ALLOWED_PUSH_EXACT_HOSTS.has(host)) return true;
  return ALLOWED_PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
}

const BASE64URL_RE = /^[A-Za-z0-9_-]+={0,2}$/;

export function isValidWebPushKeys(p256dh: string, auth: string): boolean {
  if (
    !p256dh ||
    !auth ||
    typeof p256dh !== "string" ||
    typeof auth !== "string" ||
    !BASE64URL_RE.test(p256dh) ||
    !BASE64URL_RE.test(auth)
  ) {
    return false;
  }
  try {
    const p256dhBytes = Buffer.from(p256dh, "base64url");
    const authBytes = Buffer.from(auth, "base64url");
    // P-256 uncompressed public key is 65 bytes; auth secret is 16 bytes
    return p256dhBytes.length === 65 && authBytes.length === 16;
  } catch {
    return false;
  }
}
