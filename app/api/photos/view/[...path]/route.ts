import { NextResponse } from "next/server";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { createClient } from "@supabase/supabase-js";
import { getR2Client, getSanitizedR2Credentials, isR2Configured } from "@/lib/r2-storage";
import { hasUnsafePathTraversal, resolveSafeImageContentType } from "@/lib/photo-security";

const ALLOWED_THUMB_WIDTHS = new Set([160, 400, 800]);

function parseRequestedWidth(requestUrl: string): number | null {
  try {
    const rawW = new URL(requestUrl).searchParams.get("w");
    if (!rawW) return null;
    const parsed = Number(rawW);
    if (Number.isInteger(parsed) && ALLOWED_THUMB_WIDTHS.has(parsed)) {
      return parsed;
    }
  } catch {
    /* ignore malformed URL in synthetic unit requests */
  }
  return null;
}

function buildEffectiveEtag(rawEtag: string | undefined, width: number | null): string | null {
  if (!rawEtag) return null;
  if (!width) return rawEtag;
  const clean = rawEtag.replace(/^W\//i, "").replace(/^"|"$/g, "");
  if (!clean) return null;
  return `"${clean}-w${width}"`;
}

function normalizeEtagToken(token: string): string {
  return token.trim().replace(/^W\//i, "");
}

function matchesIfNoneMatch(header: string | null, etag: string | null): boolean {
  if (!header || !etag) return false;
  const trimmed = header.trim();
  if (trimmed === "*") return true;
  const targetNorm = normalizeEtagToken(etag);
  return trimmed.split(",").some((part) => normalizeEtagToken(part) === targetNorm);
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

    const requestedWidth = parseRequestedWidth(request.url);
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
            "Cache-Control": "public, max-age=31536000, immutable",
            "CDN-Cache-Control": "public, max-age=31536000, immutable",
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
              "Cache-Control": "public, max-age=31536000, immutable",
              "CDN-Cache-Control": "public, max-age=31536000, immutable",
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
