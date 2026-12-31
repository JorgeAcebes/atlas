import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  authRateLimiter,
  checkDistributedRateLimit,
  getClientIp,
} from "@/lib/rate-limit";

export async function POST(request: Request) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const anonKey =
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

    const supabaseAdmin =
      supabaseUrl && serviceRoleKey
        ? createClient(supabaseUrl, serviceRoleKey, {
            auth: { autoRefreshToken: false, persistSession: false },
          })
        : null;

    const ip = getClientIp(request);
    const rateCheck = await checkDistributedRateLimit(
      authRateLimiter,
      `login-ip:${ip}`,
      60,
      10,
      supabaseAdmin
    );
    if (!rateCheck.success) {
      return NextResponse.json(
        { error: "Demasiados intentos de inicio de sesión. Por favor, inténtalo de nuevo más tarde." },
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

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Cuerpo JSON inválido." }, { status: 400 });
    }
    const { username, password } = body || {};

    if (!username || !password || typeof username !== "string" || typeof password !== "string") {
      return NextResponse.json(
        { error: "Usuario y contraseña requeridos." },
        { status: 400 }
      );
    }

    const cleanUsername = username.replace(/^@/, "").trim().toLowerCase();
    if (!cleanUsername.match(/^[a-zA-Z0-9_]{3,20}$/)) {
      return NextResponse.json(
        { error: "Correo o contraseña incorrectos." },
        { status: 401 }
      );
    }

    // Secondary per-username throttle to block distributed credential stuffing
    const userRateCheck = await checkDistributedRateLimit(
      authRateLimiter,
      `login-user:${cleanUsername}`,
      60,
      10,
      supabaseAdmin
    );
    if (!userRateCheck.success) {
      return NextResponse.json(
        { error: "Demasiados intentos de inicio de sesión. Por favor, inténtalo de nuevo más tarde." },
        {
          status: 429,
          headers: {
            "Retry-After": Math.max(1, Math.ceil(userRateCheck.resetMs / 1000)).toString(),
            "X-RateLimit-Limit": userRateCheck.limit.toString(),
            "X-RateLimit-Remaining": "0",
          },
        }
      );
    }

    if (!supabaseUrl || !serviceRoleKey || !anonKey || !supabaseAdmin) {
      return NextResponse.json(
        { error: "Configuración del servidor incompleta." },
        { status: 500 }
      );
    }

    const { data: profile, error: profileErr } = await supabaseAdmin
      .from("profiles")
      .select("id")
      .eq("username", cleanUsername)
      .single();

    if (profileErr || !profile) {
      return NextResponse.json(
        { error: "Correo o contraseña incorrectos." },
        { status: 401 }
      );
    }

    const { data: userData, error: userErr } = await supabaseAdmin.auth.admin.getUserById(profile.id);
    if (userErr || !userData?.user?.email) {
      return NextResponse.json(
        { error: "Correo o contraseña incorrectos." },
        { status: 401 }
      );
    }

    const anonClient = createClient(supabaseUrl, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: authData, error: authError } = await anonClient.auth.signInWithPassword({
      email: userData.user.email,
      password,
    });

    if (authError || !authData.session) {
      return NextResponse.json(
        { error: "Correo o contraseña incorrectos." },
        { status: 401 }
      );
    }

    return NextResponse.json(
      {
        session: authData.session,
      },
      {
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (err) {
    console.error("Error in username-login API:", err);
    return NextResponse.json(
      { error: "Error interno del servidor." },
      { status: 500 }
    );
  }
}
