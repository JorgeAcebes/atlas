import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { deleteR2Prefix } from "@/lib/r2-storage";
import {
  authRateLimiter,
  checkDistributedRateLimit,
  getClientIp,
} from "@/lib/rate-limit";
import { extractBearerToken } from "@/lib/api-auth";

async function listAllUserStoragePaths(
  supabaseAdmin: any,
  bucket: string,
  prefix: string
): Promise<string[]> {
  const collected: string[] = [];
  const queue: string[] = [prefix];

  while (queue.length > 0) {
    const currentPrefix = queue.shift()!;
    let offset = 0;
    const PAGE_SIZE = 100;

    while (true) {
      const { data: items, error } = await supabaseAdmin.storage
        .from(bucket)
        .list(currentPrefix, { limit: PAGE_SIZE, offset });

      if (error) {
        throw new Error(`Storage list failed: ${error.message}`);
      }
      if (!items || items.length === 0) break;

      for (const item of items) {
        if (!item?.name) continue;
        const fullPath = `${currentPrefix}/${item.name}`;
        if (item.id === null) {
          queue.push(fullPath);
        } else {
          collected.push(fullPath);
        }
      }

      if (items.length < PAGE_SIZE) break;
      offset += PAGE_SIZE;
    }
  }

  return collected;
}

export async function POST(request: Request) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const anonKey =
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json(
        { error: "Configuración del servidor incompleta" },
        { status: 500 }
      );
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    const ip = getClientIp(request);
    const rateCheck = await checkDistributedRateLimit(
      authRateLimiter,
      `delete-ip:${ip}`,
      60,
      10,
      supabaseAdmin
    );
    if (!rateCheck.success) {
      return NextResponse.json(
        { error: "Demasiadas peticiones en poco tiempo. Espera unos minutos." },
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

    const {
      data: { user },
      error: userError,
    } = await supabaseAdmin.auth.getUser(token);

    if (userError || !user) {
      return NextResponse.json(
        { error: "Token inválido o expirado" },
        { status: 401 }
      );
    }

    // Parse confirmation phrase and optional/required password for step-up re-authentication
    const body = await request.json().catch(() => ({}));
    const confirmation =
      typeof body?.confirmation === "string" ? body.confirmation.trim().toLowerCase() : "";
    const password = typeof body?.password === "string" ? body.password : "";

    const { data: profile, error: profileErr } = await supabaseAdmin
      .from("profiles")
      .select("username")
      .eq("id", user.id)
      .maybeSingle();

    if (profileErr) {
      console.error("Error verifying profile before account deletion:", profileErr.message);
      return NextResponse.json(
        { error: "No se pudo verificar el perfil para confirmar el borrado." },
        { status: 500 }
      );
    }

    if (profile?.username) {
      const expected = `atlas-${profile.username.toLowerCase().trim()}`;
      if (confirmation !== expected) {
        return NextResponse.json(
          { error: `Debes confirmar escribiendo exactamente '${expected}'.` },
          { status: 400 }
        );
      }
    }

    const providers: string[] = Array.isArray(user.app_metadata?.providers)
      ? user.app_metadata.providers
      : user.app_metadata?.provider
        ? [user.app_metadata.provider]
        : [];
    const hasEmailProvider = providers.length === 0 || providers.includes("email");

    if (hasEmailProvider && user.email) {
      if (!anonKey) {
        return NextResponse.json(
          { error: "Servicio de verificación temporalmente no disponible." },
          { status: 503 }
        );
      }
      if (!password) {
        return NextResponse.json(
          { error: "Por seguridad, introduce tu contraseña actual para confirmar la eliminación." },
          { status: 400 }
        );
      }
      const anonClient = createClient(supabaseUrl, anonKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const { error: reauthErr } = await anonClient.auth.signInWithPassword({
        email: user.email,
        password,
      });
      if (reauthErr) {
        return NextResponse.json(
          { error: "La contraseña introducida es incorrecta." },
          { status: 401 }
        );
      }
    }

    // Delete the auth user FIRST so a failed deletion never destroys the user's media prematurely
    const { error: deleteError } = await supabaseAdmin.auth.admin.deleteUser(user.id);

    if (deleteError) {
      console.error("Error deleting auth user:", deleteError);
      return NextResponse.json(
        { error: "Error al borrar la cuenta." },
        { status: 500 }
      );
    }

    // Recursively clean up legacy photos in Supabase Storage (including nested summitId subfolders)
    try {
      const pathsToDelete = await listAllUserStoragePaths(
        supabaseAdmin,
        "summit-photos",
        user.id
      );
      for (let i = 0; i < pathsToDelete.length; i += 100) {
        const { error: removeErr } = await supabaseAdmin.storage.from("summit-photos").remove(pathsToDelete.slice(i, i + 100));
        if (removeErr) {
          console.error(
            "Error removing legacy Supabase photos during account deletion:",
            removeErr.message
          );
        }
      }
    } catch (storageErr) {
      console.error("Error cleaning up user photos during account deletion:", storageErr);
    }

    // Clean up all Cloudflare R2 objects (photos & avatars) and staging uploads
    const r2Ok = await deleteR2Prefix(`${user.id}/`).catch(() => false);
    if (!r2Ok) {
      console.error("R2 prefix deletion failed after deleting user:", user.id);
    }
    await deleteR2Prefix(`staging/${user.id}/`).catch(() => {});

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Unexpected error in account deletion:", err);
    return NextResponse.json(
      { error: "Error interno del servidor" },
      { status: 500 }
    );
  }
}
