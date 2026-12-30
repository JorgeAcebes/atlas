import { NextResponse } from "next/server";
import { createServiceRoleClient, extractBearerToken } from "@/lib/api-auth";
import {
  MEDIA_AUTH_COOKIE_NAME,
  signMediaAuthCookie,
} from "@/lib/media-auth";
import {
  checkDistributedRateLimit,
  getClientIp,
  getRateLimitAdminClient,
  mediaSessionRateLimiter,
} from "@/lib/rate-limit";

const MEDIA_COOKIE_TTL_SECONDS = 2 * 60 * 60; // 2 hours

function isSecureRequest(request: Request): boolean {
  const proto = request.headers.get("x-forwarded-proto");
  if (proto) return proto.split(",")[0].trim() === "https";
  return request.url.startsWith("https://") || process.env.NODE_ENV === "production";
}

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const rateCheck = await checkDistributedRateLimit(
    mediaSessionRateLimiter,
    `media-session:${ip}`,
    60,
    60,
    getRateLimitAdminClient()
  );
  if (!rateCheck.success) {
    return NextResponse.json(
      { error: "Demasiadas peticiones. Espera unos segundos." },
      {
        status: 429,
        headers: {
          "Retry-After": Math.max(1, Math.ceil(rateCheck.resetMs / 1000)).toString(),
        },
      }
    );
  }

  const token = extractBearerToken(request);
  if (!token) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const supabaseAdmin = createServiceRoleClient();
  if (!supabaseAdmin) {
    return NextResponse.json({ error: "Configuración incompleta" }, { status: 503 });
  }

  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data?.user?.id) {
    return NextResponse.json({ error: "Token inválido o expirado" }, { status: 401 });
  }

  const signed = signMediaAuthCookie(data.user.id, MEDIA_COOKIE_TTL_SECONDS);
  if (!signed) {
    return NextResponse.json({ error: "Configuración de firma incompleta" }, { status: 503 });
  }

  const response = NextResponse.json(
    { ok: true },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
  response.cookies.set(MEDIA_AUTH_COOKIE_NAME, signed, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureRequest(request),
    path: "/api/photos/view",
    maxAge: MEDIA_COOKIE_TTL_SECONDS,
  });
  return response;
}

export async function DELETE(request: Request) {
  const response = NextResponse.json(
    { ok: true },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
  response.cookies.set(MEDIA_AUTH_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureRequest(request),
    path: "/api/photos/view",
    maxAge: 0,
  });
  return response;
}
