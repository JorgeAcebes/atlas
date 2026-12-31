import { createServiceRoleClient } from "@/lib/api-auth";
import {
  corsPreflightResponse,
  jsonResponse,
  problemResponse,
} from "@/lib/api-http";
import { guardAuthenticatedApi } from "@/lib/api-route-utils";
import { isSafePushEndpoint, isValidWebPushKeys } from "@/lib/push-validation";

const MAX_SUBSCRIPTIONS_PER_USER = 10;

export function OPTIONS() {
  return corsPreflightResponse();
}

export async function POST(request: Request) {
  const guard = await guardAuthenticatedApi(request, { allowApiKey: false });
  if (!guard.ok) return guard.response;

  let body: any;
  try {
    body = await request.json();
  } catch {
    return problemResponse({
      status: 400,
      code: "invalid_json",
      title: "JSON inválido",
      detail: "El cuerpo de la petición debe ser JSON válido.",
      headers: guard.headers,
      baseUrl: guard.baseUrl,
    });
  }

  const endpoint = typeof body?.endpoint === "string" ? body.endpoint.trim() : "";
  const p256dh = typeof body?.keys?.p256dh === "string" ? body.keys.p256dh.trim() : "";
  const authSecret = typeof body?.keys?.auth === "string" ? body.keys.auth.trim() : "";

  if (!isSafePushEndpoint(endpoint) || !isValidWebPushKeys(p256dh, authSecret)) {
    return problemResponse({
      status: 400,
      code: "invalid_push_subscription",
      title: "Suscripción push inválida",
      detail:
        "Se requiere un endpoint HTTPS de un servicio Web Push oficial junto con claves p256dh y auth válidas.",
      headers: guard.headers,
      baseUrl: guard.baseUrl,
    });
  }

  const adminClient = createServiceRoleClient();
  if (!adminClient) {
    return problemResponse({
      status: 503,
      code: "server_misconfigured",
      title: "Configuración incompleta",
      detail: "No se pudo guardar la suscripción push en este momento.",
      headers: guard.headers,
      baseUrl: guard.baseUrl,
    });
  }

  // Prevent cross-user hijacking of an existing push endpoint
  const { data: existingSub, error: existingErr } = await adminClient
    .from("push_subscriptions")
    .select("id, user_id, p256dh, auth")
    .eq("endpoint", endpoint)
    .maybeSingle();

  if (existingErr) {
    console.error("[Push Subscribe] Error checking existing endpoint:", existingErr.message);
    return problemResponse({
      status: 500,
      code: "database_error",
      title: "Error al guardar suscripción push",
      detail: "Error interno de base de datos.",
      headers: guard.headers,
      baseUrl: guard.baseUrl,
    });
  }

  if (existingSub && existingSub.user_id !== guard.auth.userId) {
    const sameDeviceKeys =
      existingSub.p256dh === p256dh && existingSub.auth === authSecret;
    if (!sameDeviceKeys) {
      return problemResponse({
        status: 409,
        code: "subscription_conflict",
        title: "Suscripción ya registrada",
        detail: "Este endpoint ya está asociado a otra cuenta.",
        headers: guard.headers,
        baseUrl: guard.baseUrl,
      });
    }
  }

  if (!existingSub || existingSub.user_id !== guard.auth.userId) {
    const { count } = await adminClient
      .from("push_subscriptions")
      .select("id", { count: "exact", head: true })
      .eq("user_id", guard.auth.userId);
    if ((count ?? 0) >= MAX_SUBSCRIPTIONS_PER_USER) {
      return problemResponse({
        status: 409,
        code: "subscription_limit_exceeded",
        title: "Límite de dispositivos alcanzado",
        detail: `Puedes tener como máximo ${MAX_SUBSCRIPTIONS_PER_USER} dispositivos suscritos a notificaciones.`,
        headers: guard.headers,
        baseUrl: guard.baseUrl,
      });
    }
  }

  const userAgent = request.headers.get("user-agent")?.slice(0, 300) || null;
  const { error } = await adminClient
    .from("push_subscriptions")
    .upsert(
      {
        user_id: guard.auth.userId,
        endpoint,
        p256dh,
        auth: authSecret,
        user_agent: userAgent,
        notify_following_posts:
          body?.notify_following_posts === undefined
            ? true
            : Boolean(body.notify_following_posts),
        notify_shared_records:
          body?.notify_shared_records === undefined
            ? true
            : Boolean(body.notify_shared_records),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "endpoint" }
    );

  if (error) {
    console.error("[Push Subscribe] Error saving subscription:", error.message);
    return problemResponse({
      status: 500,
      code: "database_error",
      title: "Error al guardar suscripción push",
      detail: "Error interno de base de datos.",
      headers: guard.headers,
      baseUrl: guard.baseUrl,
    });
  }

  return jsonResponse({ subscribed: true }, 200, guard.headers);
}

export async function DELETE(request: Request) {
  const guard = await guardAuthenticatedApi(request, { allowApiKey: false });
  if (!guard.ok) return guard.response;

  let body: any = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const endpoint = typeof body?.endpoint === "string" ? body.endpoint.trim() : "";
  const removeAll = Boolean(body?.all);

  if (!endpoint && !removeAll) {
    return problemResponse({
      status: 400,
      code: "missing_endpoint",
      title: "Endpoint requerido",
      detail: "Proporciona el endpoint a eliminar o { \"all\": true }.",
      headers: guard.headers,
      baseUrl: guard.baseUrl,
    });
  }

  let query = guard.auth.supabase
    .from("push_subscriptions")
    .delete()
    .eq("user_id", guard.auth.userId);

  if (!removeAll && endpoint) {
    query = query.eq("endpoint", endpoint);
  }

  const { error } = await query;
  if (error) {
    console.error("[Push Unsubscribe] Error deleting subscription:", error.message);
    return problemResponse({
      status: 500,
      code: "database_error",
      title: "Error al eliminar suscripción push",
      detail: "Error interno de base de datos.",
      headers: guard.headers,
      baseUrl: guard.baseUrl,
    });
  }

  return jsonResponse({ unsubscribed: true }, 200, guard.headers);
}
