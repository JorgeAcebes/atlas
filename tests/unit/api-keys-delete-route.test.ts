import { describe, it, expect, beforeEach, vi } from "vitest";

interface ApiKeyRow {
  id: string;
  user_id: string;
  name: string;
  key_prefix: string;
  revoked_at: string | null;
}

const mocks = vi.hoisted(() => ({
  rows: [] as ApiKeyRow[],
  userId: "user-123",
}));

function createFakeAdminClient() {
  return {
    from: (table: string) => {
      if (table !== "api_keys") throw new Error(`Unexpected table: ${table}`);
      const filters: Array<(row: ApiKeyRow) => boolean> = [];
      let mode: "update" | "delete" | null = null;
      let patch: Partial<ApiKeyRow> | null = null;

      const builder: any = {
        update: (p: Partial<ApiKeyRow>) => {
          mode = "update";
          patch = p;
          return builder;
        },
        delete: () => {
          mode = "delete";
          return builder;
        },
        eq: (col: keyof ApiKeyRow, val: any) => {
          filters.push((r) => r[col] === val);
          return builder;
        },
        is: (col: keyof ApiKeyRow, val: any) => {
          filters.push((r) => r[col] === val);
          return builder;
        },
        not: (col: keyof ApiKeyRow, op: string, val: any) => {
          if (op === "is") {
            filters.push((r) => r[col] !== val);
          }
          return builder;
        },
        select: () => builder,
        maybeSingle: async () => {
          const idx = mocks.rows.findIndex((r) => filters.every((f) => f(r)));
          if (idx === -1) return { data: null, error: null };

          if (mode === "update" && patch) {
            Object.assign(mocks.rows[idx], patch);
            return { data: { ...mocks.rows[idx] }, error: null };
          }
          if (mode === "delete") {
            const [removed] = mocks.rows.splice(idx, 1);
            return { data: removed, error: null };
          }
          return { data: null, error: null };
        },
      };
      return builder;
    },
  };
}

vi.mock("@/lib/api-auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-auth")>("@/lib/api-auth");
  return {
    ...actual,
    createServiceRoleClient: () => createFakeAdminClient(),
  };
});

vi.mock("@/lib/api-route-utils", () => ({
  guardAuthenticatedApi: async () => ({
    ok: true,
    auth: { userId: mocks.userId, authType: "supabase_jwt" },
    headers: {},
    baseUrl: "https://atlas-log.vercel.app",
  }),
}));

import { DELETE } from "@/app/api/v1/keys/[id]/route";

describe("DELETE /api/v1/keys/[id]", () => {
  const keyId = "11111111-2222-4333-8444-555555555555";

  beforeEach(() => {
    mocks.rows = [
      {
        id: keyId,
        user_id: "user-123",
        name: "Claude Desktop",
        key_prefix: "atlas_live_abc123",
        revoked_at: null,
      },
    ];
  });

  it("soft-revokes an active key and rejects permanent deletion while still active", async () => {
    const rejectActivePermanent = await DELETE(
      new Request(`https://atlas-log.vercel.app/api/v1/keys/${keyId}?permanent=true`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: keyId }) }
    );
    expect(rejectActivePermanent.status).toBe(404);
    expect(mocks.rows).toHaveLength(1);

    const revokeRes = await DELETE(
      new Request(`https://atlas-log.vercel.app/api/v1/keys/${keyId}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: keyId }) }
    );
    expect(revokeRes.status).toBe(200);
    const revokeBody = await revokeRes.json();
    expect(revokeBody.revoked).toBe(true);
    expect(revokeBody.key.revoked_at).toBeTruthy();
    expect(mocks.rows[0].revoked_at).toBeTruthy();
  });

  it("permanently deletes a revoked key when ?permanent=true is passed", async () => {
    mocks.rows[0].revoked_at = "2026-04-01T00:00:00.000Z";

    const deleteRes = await DELETE(
      new Request(`https://atlas-log.vercel.app/api/v1/keys/${keyId}?permanent=true`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: keyId }) }
    );
    expect(deleteRes.status).toBe(200);
    const deleteBody = await deleteRes.json();
    expect(deleteBody.deleted).toBe(true);
    expect(deleteBody.key.id).toBe(keyId);
    expect(mocks.rows).toHaveLength(0);

    // Deleting again returns 404
    const secondRes = await DELETE(
      new Request(`https://atlas-log.vercel.app/api/v1/keys/${keyId}?permanent=true`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: keyId }) }
    );
    expect(secondRes.status).toBe(404);
  });
});
