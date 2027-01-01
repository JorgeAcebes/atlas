import { createServiceRoleClient } from "@/lib/api-auth";
import {
  corsPreflightResponse,
  jsonResponse,
  problemResponse,
} from "@/lib/api-http";
import { guardAuthenticatedApi } from "@/lib/api-route-utils";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function OPTIONS() {
  return corsPreflightResponse();
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const guard = await guardAuthenticatedApi(request, { allowApiKey: false });
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  if (!UUID_REGEX.test(id)) {
    return problemResponse({
      status: 400,
      code: "invalid_id",
      title: "ID de API Key inválido",
      detail: "El identificador de la clave debe ser un UUID válido.",
      headers: guard.headers,
      baseUrl: guard.baseUrl,
    });
  }

  const adminClient = createServiceRoleClient();
  if (!adminClient) {
    return problemResponse({
      status: 503,
      code: "server_misconfigured",
      title: "Configuración del servidor incompleta",
      detail: "No se pudo revocar la API Key en este momento.",
      headers: guard.headers,
      baseUrl: guard.baseUrl,
    });
  }

  const url = new URL(request.url);
  const permanent = url.searchParams.get("permanent") === "true";

  if (permanent) {
    const { data, error } = await adminClient
      .from("api_keys")
      .delete()
      .eq("id", id)
      .eq("user_id", guard.auth.userId)
      .not("revoked_at", "is", null)
      .select("id, name, key_prefix, revoked_at")
      .maybeSingle();

    if (error) {
      console.error("[API Keys DELETE permanent] Database error:", error.message);
      return problemResponse({
        status: 500,
        code: "database_error",
        title: "Error al eliminar API Key",
        detail: "Error interno de base de datos.",
        headers: guard.headers,
        baseUrl: guard.baseUrl,
      });
    }

    if (!data) {
      return problemResponse({
        status: 404,
        code: "api_key_not_found",
        title: "API Key revocada no encontrada",
        detail: "No existe ninguna API Key revocada con ese ID para este usuario.",
        headers: guard.headers,
        baseUrl: guard.baseUrl,
      });
    }

    return jsonResponse({ deleted: true, key: data }, 200, guard.headers);
  }

  const revokedAt = new Date().toISOString();

  const { data, error } = await adminClient
    .from("api_keys")
    .update({ revoked_at: revokedAt })
    .eq("id", id)
    .eq("user_id", guard.auth.userId)
    .is("revoked_at", null)
    .select("id, name, key_prefix, revoked_at")
    .maybeSingle();

  if (error) {
    console.error("[API Keys DELETE] Database error:", error.message);
    return problemResponse({
      status: 500,
      code: "database_error",
      title: "Error al revocar API Key",
      detail: "Error interno de base de datos.",
      headers: guard.headers,
      baseUrl: guard.baseUrl,
    });
  }

  if (!data) {
    return problemResponse({
      status: 404,
      code: "api_key_not_found",
      title: "API Key no encontrada",
      detail: "No existe ninguna API Key activa con ese ID para este usuario.",
      headers: guard.headers,
      baseUrl: guard.baseUrl,
    });
  }

  return jsonResponse({ revoked: true, key: data }, 200, guard.headers);
}
