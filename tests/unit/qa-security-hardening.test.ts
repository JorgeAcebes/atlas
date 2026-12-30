import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { isSafePushEndpoint, isValidWebPushKeys } from "@/lib/push-validation";
import {
  MEDIA_AUTH_COOKIE_NAME,
  signMediaAuthCookie,
  verifyMediaAuthCookie,
} from "@/lib/media-auth";
import { purgeLocalAtlasUserStorage } from "@/lib/events";
import { isUnknownDate } from "@/lib/date-utils";
import { buildAllTimelines } from "@/lib/stats-calculations";
import { handleMcpGet, handleMcpPost } from "@/lib/mcp-server";

const r2ViewMocks = vi.hoisted(() => ({
  sendMock: vi.fn(),
}));

const supabaseViewMocks = vi.hoisted(() => ({
  ownerProfile: { is_public: false, share_photos: true } as any,
  connectionRow: null as any,
}));

vi.mock("@/lib/r2-storage", async () => {
  const actual = await vi.importActual<typeof import("@/lib/r2-storage")>("@/lib/r2-storage");
  return {
    ...actual,
    isR2Configured: () => true,
    getSanitizedR2Credentials: () => ({
      accountId: "acc",
      accessKeyId: "key",
      secretAccessKey: "secret",
      bucket: "atlas-photos",
      publicUrl: "/api/photos/view",
    }),
    getR2Client: () => ({ send: r2ViewMocks.sendMock }),
  };
});

vi.mock("@supabase/supabase-js", async () => {
  const actual = await vi.importActual<typeof import("@supabase/supabase-js")>("@supabase/supabase-js");
  return {
    ...actual,
    createClient: () => ({
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: table === "connections" ? supabaseViewMocks.connectionRow : null,
                  error: null,
                }),
              }),
            }),
            maybeSingle: async () => ({
              data: table === "profiles" ? supabaseViewMocks.ownerProfile : null,
              error: null,
            }),
          }),
        }),
      }),
      auth: {
        getUser: async () => ({ data: { user: null }, error: { message: "no token" } }),
      },
    }),
  };
});

describe("QA Security Hardening Regressions", () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    process.env.ATLAS_UPLOAD_TOKEN_SECRET = "qa-test-hkdf-secret-value-123456";
    r2ViewMocks.sendMock.mockReset();
  });

  afterEach(() => {
    process.env = { ...origEnv };
    delete (globalThis as any).window;
    delete (globalThis as any).localStorage;
    delete (globalThis as any).sessionStorage;
    delete (globalThis as any).document;
  });

  it("isSafePushEndpoint allows official Web Push hosts and blocks SSRF/unallowlisted domains/ports", () => {
    expect(isSafePushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isSafePushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc")).toBe(true);
    expect(isSafePushEndpoint("https://web.push.apple.com/QAbc")).toBe(true);
    expect(isSafePushEndpoint("https://wns2-db5p.notify.windows.com/w/?token=abc")).toBe(true);

    // Blocked SSRF / arbitrary domains / non-443 ports / credentials
    expect(isSafePushEndpoint("http://fcm.googleapis.com/fcm/send/abc")).toBe(false);
    expect(isSafePushEndpoint("https://169.254.169.254.nip.io/latest/meta-data")).toBe(false);
    expect(isSafePushEndpoint("https://evil.example.com/push")).toBe(false);
    expect(isSafePushEndpoint("https://fcm.googleapis.com:8443/fcm/send/abc")).toBe(false);
    expect(isSafePushEndpoint("https://user:pass@fcm.googleapis.com/fcm/send/abc")).toBe(false);
    expect(isSafePushEndpoint("https://127.0.0.1/test")).toBe(false);
    expect(isSafePushEndpoint("https://localhost/test")).toBe(false);

    // Valid P-256 (65 bytes) & auth (16 bytes) keys vs invalid
    const validP256dh = Buffer.alloc(65, 1).toString("base64url");
    const validAuth = Buffer.alloc(16, 2).toString("base64url");
    expect(isValidWebPushKeys(validP256dh, validAuth)).toBe(true);
    expect(isValidWebPushKeys("short", "key")).toBe(false);
  });

  it("media-auth cookie signs and verifies with constant-time HMAC", () => {
    const token = signMediaAuthCookie("11111111-1111-4111-8111-111111111111", 300);
    expect(token).toBeTruthy();
    expect(verifyMediaAuthCookie(token)).toEqual({
      userId: "11111111-1111-4111-8111-111111111111",
    });
    expect(verifyMediaAuthCookie(`${token}tampered`)).toBeNull();
    expect(verifyMediaAuthCookie("v1.bad.sig")).toBeNull();
  });

  it("/api/photos/view blocks staging/ objects and enforces access control on private photos", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role";

    const { GET } = await import("@/app/api/photos/view/[...path]/route");

    // 1. staging/ prefix must always return 403
    const stagingRes = await GET(
      new Request("https://atlas-log.vercel.app/api/photos/view/staging/u1/country/x.png"),
      { params: Promise.resolve({ path: ["staging", "u1", "country", "x.png"] }) }
    );
    expect(stagingRes.status).toBe(403);

    // 2. Private photo without auth cookie must return 403
    const ownerId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    supabaseViewMocks.ownerProfile = { is_public: false, share_photos: true };
    supabaseViewMocks.connectionRow = null;

    const unauthRes = await GET(
      new Request(`https://atlas-log.vercel.app/api/photos/view/${ownerId}/country-jp/photo.webp`),
      { params: Promise.resolve({ path: [ownerId, "country-jp", "photo.webp"] }) }
    );
    expect(unauthRes.status).toBe(403);
    expect(unauthRes.headers.get("Cache-Control")).toContain("no-store");

    // 3. Private photo WITH valid owner cookie returns 200 and private, no-store
    r2ViewMocks.sendMock.mockResolvedValueOnce({
      ContentType: "image/webp",
      ContentLength: 4,
      Body: {
        transformToByteArray: async () => new Uint8Array([1, 2, 3, 4]),
      },
    });
    const ownerCookie = signMediaAuthCookie(ownerId, 300)!;
    const ownerRes = await GET(
      new Request(`https://atlas-log.vercel.app/api/photos/view/${ownerId}/country-jp/photo.webp`, {
        headers: { cookie: `${MEDIA_AUTH_COOKIE_NAME}=${ownerCookie}` },
      }),
      { params: Promise.resolve({ path: [ownerId, "country-jp", "photo.webp"] }) }
    );
    expect(ownerRes.status).toBe(200);
    expect(ownerRes.headers.get("Cache-Control")).toBe("private, no-store");
    expect(ownerRes.headers.get("CDN-Cache-Control")).toBe("private, no-store");

    // 4. Extra query param with ?w= is blocked to prevent CDN cache-busting DoS
    const cbRes = await GET(
      new Request(`https://atlas-log.vercel.app/api/photos/view/${ownerId}/country-jp/photo.webp?w=160&cb=123`),
      { params: Promise.resolve({ path: [ownerId, "country-jp", "photo.webp"] }) }
    );
    expect(cbRes.status).toBe(400);

    // 5. Public is_test profile photo MUST still return 403 to anonymous callers
    const testOwnerId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    supabaseViewMocks.ownerProfile = { is_public: true, share_photos: true, is_test: true };
    supabaseViewMocks.connectionRow = null;
    const testRes = await GET(
      new Request(`https://atlas-log.vercel.app/api/photos/view/${testOwnerId}/country-jp/photo.webp`),
      { params: Promise.resolve({ path: [testOwnerId, "country-jp", "photo.webp"] }) }
    );
    expect(testRes.status).toBe(403);
  });

  it("MCP server rejects untrusted Origin headers with 403 and allows same-origin or missing Origin", async () => {
    const evilPost = await handleMcpPost(
      new Request("https://atlas-log.vercel.app/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example.com",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
      })
    );
    expect(evilPost.status).toBe(403);

    const evilGet = await handleMcpGet(
      new Request("https://atlas-log.vercel.app/mcp", {
        headers: { Origin: "https://evil.example.com" },
      })
    );
    expect(evilGet.status).toBe(403);

    const sameOriginGet = await handleMcpGet(
      new Request("https://atlas-log.vercel.app/mcp", {
        headers: { Origin: "https://atlas-log.vercel.app" },
      })
    );
    expect(sameOriginGet.status).toBe(200);
  });

  it("purgeLocalAtlasUserStorage clears app_cached_feed_items from sessionStorage", () => {
    const sessionStore: Record<string, string> = {
      app_cached_feed_items: JSON.stringify([{ id: "secret-post" }]),
      auto_open_panel: "x",
    };
    const localStore: Record<string, string> = {
      app_tracker_ascents_u1: "[]",
    };
    (globalThis as any).window = {};
    (globalThis as any).document = { cookie: "" };
    (globalThis as any).sessionStorage = {
      removeItem: (k: string) => delete sessionStore[k],
    };
    (globalThis as any).localStorage = {
      length: Object.keys(localStore).length,
      key: (i: number) => Object.keys(localStore)[i] ?? null,
      removeItem: (k: string) => delete localStore[k],
    };

    purgeLocalAtlasUserStorage();
    expect(sessionStore.app_cached_feed_items).toBeUndefined();
    expect(sessionStore.auto_open_panel).toBeUndefined();
    expect(localStore.app_tracker_ascents_u1).toBeUndefined();
  });

  it("migration 040 enforces RLS, pending companion inserts, upload_intents, and check_rate_limit", () => {
    const sql = fs.readFileSync(
      path.join(process.cwd(), "supabase/migrations/040_security_hardening_qa.sql"),
      "utf8"
    );
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.upload_intents");
    expect(sql).toContain("ALTER TABLE public.upload_intents ENABLE ROW LEVEL SECURITY;");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.rate_limit_hits");
    expect(sql).toContain("ALTER TABLE public.rate_limit_hits ENABLE ROW LEVEL SECURITY;");
    expect(sql).toContain("AND status = 'pending'");
    expect(sql).toContain("AND companion_record_id IS NULL");
    expect(sql).toContain("protect_summit_photos_insert");
    expect(sql).toContain("check_rate_limit");
    expect(sql).toContain("DROP TABLE IF EXISTS public.feed_comments");
    expect(sql).toContain("DROP TABLE IF EXISTS public.feed_likes");
  });

  it("isUnknownDate handles 1901-01-01 locally and buildAllTimelines includes UUID custom experiences", () => {
    expect(isUnknownDate("1900-01-01")).toBe(true);
    expect(isUnknownDate("1901-01-01")).toBe(false);

    const uuidExpId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const { experiencesTimeline } = buildAllTimelines(
      [
        {
          id: "asc-uuid-exp",
          user_id: "u1",
          summit_id: uuidExpId,
          achieved_on: "2025-05-10",
          is_wishlist: false,
        },
      ],
      [],
      {
        customExperiences: [{ id: uuidExpId, name: "Ruta UUID" }],
        customCategories: [],
        hiddenItems: [],
      }
    );
    expect(experiencesTimeline.totalCount).toBe(1);
    const flatItems = experiencesTimeline.years.flatMap((y) =>
      y.months.flatMap((m) => m.items.map((g) => g.item.name))
    );
    expect(flatItems).toContain("Ruta UUID");
  });
});
