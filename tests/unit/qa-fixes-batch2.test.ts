import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  closeAllStatsHistory,
  closeSingleHashModal,
  pushStatsHistory,
} from "@/lib/modal-history";
import { AtlasServiceError, upsertUserRecord } from "@/lib/atlas-service";
import { GET as getPhotoView } from "@/app/api/photos/view/[...path]/route";
import { fetchCombinedFeed } from "@/lib/feed-fetcher";

const supabaseViewMocks = vi.hoisted(() => ({
  profileResult: { data: { is_public: false, share_photos: true }, error: null as any },
  connectionRow: null as any,
}));

const feedMockState = vi.hoisted(() => ({
  ascents: [] as any[],
  experiences: [] as any[],
}));

vi.mock("@/lib/r2-storage", async () => {
  const actual = await vi.importActual<typeof import("@/lib/r2-storage")>("@/lib/r2-storage");
  return {
    ...actual,
    isR2Configured: () => false,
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
            maybeSingle: async () =>
              table === "profiles"
                ? supabaseViewMocks.profileResult
                : { data: null, error: null },
          }),
        }),
      }),
      auth: {
        getUser: async () => ({ data: { user: null }, error: { message: "no token" } }),
      },
    }),
  };
});

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (table: string) => {
      const builder: any = {
        select: () => builder,
        eq: () => builder,
        or: () => builder,
        in: () => builder,
        order: () => builder,
        limit: async () => ({
          data:
            table === "ascents"
              ? feedMockState.ascents
              : table === "experience_records"
                ? feedMockState.experiences
                : [],
          error: null,
        }),
      };
      return builder;
    },
    rpc: async () => ({ data: [], error: null }),
  },
}));

describe("QA Fixes Batch 2 Regressions", () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    supabaseViewMocks.profileResult = {
      data: { is_public: false, share_photos: true },
      error: null,
    };
    supabaseViewMocks.connectionRow = null;
    feedMockState.ascents = [];
    feedMockState.experiences = [];
  });

  afterEach(() => {
    process.env = { ...origEnv };
    delete (globalThis as any).window;
  });

  it("migration 041 enforces is_test IS NOT TRUE on ascents and summit_photos SELECT policies", () => {
    const sql = fs.readFileSync(
      path.join(process.cwd(), "supabase/migrations/041_qa_fixes_rls_is_test.sql"),
      "utf8"
    );
    expect(sql).toContain('CREATE POLICY "Public and connections can read ascents" ON public.ascents');
    expect(sql).toContain('CREATE POLICY "Public and connections can read summit photos" ON public.summit_photos');
    const matches = sql.match(/profiles\.is_test IS NOT TRUE/g) || [];
    expect(matches.length).toBeGreaterThanOrEqual(2);
    expect(sql).toContain("(select auth.uid())");
  });

  it("/api/photos/view fails closed when SUPABASE_SERVICE_ROLE_KEY is missing or profile query errors/returns null", async () => {
    const ownerIdMissing = "11111111-1111-4111-8111-111111111111";
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock.supabase.co";

    const missingKeyRes = await getPhotoView(
      new Request(`https://atlas-log.vercel.app/api/photos/view/${ownerIdMissing}/country-jp/a.webp`),
      { params: Promise.resolve({ path: [ownerIdMissing, "country-jp", "a.webp"] }) }
    );
    expect(missingKeyRes.status).toBe(503);
    expect(missingKeyRes.headers.get("Cache-Control")).toContain("no-store");

    process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role";
    const ownerIdErr = "22222222-2222-4222-8222-222222222222";
    supabaseViewMocks.profileResult = { data: null as any, error: { message: "DB outage" } };

    const errRes = await getPhotoView(
      new Request(`https://atlas-log.vercel.app/api/photos/view/${ownerIdErr}/country-jp/a.webp`),
      { params: Promise.resolve({ path: [ownerIdErr, "country-jp", "a.webp"] }) }
    );
    expect(errRes.status).toBe(503);

    const ownerIdNull = "33333333-3333-4333-8333-333333333333";
    supabaseViewMocks.profileResult = { data: null as any, error: null };

    const nullRes = await getPhotoView(
      new Request(`https://atlas-log.vercel.app/api/photos/view/${ownerIdNull}/country-jp/a.webp`),
      { params: Promise.resolve({ path: [ownerIdNull, "country-jp", "a.webp"] }) }
    );
    expect(nullRes.status).toBe(403);

    // Non-UUID owner prefix also fails closed with 403
    const badOwnerRes = await getPhotoView(
      new Request("https://atlas-log.vercel.app/api/photos/view/not-a-uuid/country-jp/a.webp"),
      { params: Promise.resolve({ path: ["not-a-uuid", "country-jp", "a.webp"] }) }
    );
    expect(badOwnerRes.status).toBe(403);
  });

  it("fetchCombinedFeed rejects rows where embedded profiles is null or is_test is true", async () => {
    feedMockState.ascents = [
      {
        id: "asc-null",
        user_id: "u-hidden",
        summit_id: "granada",
        achieved_on: "2025-05-01",
        created_at: "2025-05-01T10:00:00Z",
        profiles: null,
      },
      {
        id: "asc-test",
        user_id: "u-test",
        summit_id: "madrid",
        achieved_on: "2025-05-02",
        created_at: "2025-05-02T10:00:00Z",
        profiles: { username: "tester", is_public: true, is_test: true },
      },
      {
        id: "asc-real",
        user_id: "u-real",
        summit_id: "asturias",
        achieved_on: "2025-05-03",
        created_at: "2025-05-03T10:00:00Z",
        profiles: { username: "realuser", is_public: true, is_test: false },
      },
    ];
    feedMockState.experiences = [
      {
        id: "exp-null",
        user_id: "u-hidden",
        experience_id: "exp-1",
        achieved_on: "2025-05-04",
        created_at: "2025-05-04T10:00:00Z",
        profiles: null,
      },
    ];

    const res = await fetchCombinedFeed(50);
    expect(res.error).toBeNull();
    expect(res.items.map((item) => item.id)).toEqual(["asc-real"]);
  });

  it("modal-history helpers avoid calling history.back()/go() on deep-linked entries", () => {
    const pushState = vi.fn();
    const replaceState = vi.fn();
    const back = vi.fn();
    const go = vi.fn();
    const dispatchEvent = vi.fn();

    (globalThis as any).window = {
      location: { pathname: "/social", search: "?challenge=peaks", hash: "#estadisticas" },
      history: { state: null, pushState, replaceState, back, go },
      dispatchEvent,
    };

    // Deep-linked entry (no Atlas history state) -> replaceState, never back/go
    expect(closeAllStatsHistory()).toBe(false);
    expect(back).not.toHaveBeenCalled();
    expect(go).not.toHaveBeenCalled();
    expect(replaceState).toHaveBeenCalledWith(null, "", "/social?challenge=peaks");

    expect(closeSingleHashModal("trackerLightbox")).toBe(false);
    expect(back).not.toHaveBeenCalled();
    expect(dispatchEvent).toHaveBeenCalledTimes(1);

    // Entries pushed by Atlas -> track depth and walk back safely
    pushStatsHistory("stats");
    expect(pushState).toHaveBeenLastCalledWith(
      expect.objectContaining({ atlasStatsModal: true, atlasStatsKind: "stats", atlasStatsDepth: 1 }),
      "",
      "#estadisticas"
    );

    (globalThis as any).window.history.state = pushState.mock.calls[0][0];
    pushStatsHistory("gallery");
    (globalThis as any).window.history.state = pushState.mock.calls[1][0];
    expect(closeAllStatsHistory()).toBe(true);
    expect(go).toHaveBeenCalledWith(-2);
  });

  it("migration 042 enforces max 4 photos per record atomically with advisory lock", () => {
    const sql = fs.readFileSync(
      path.join(process.cwd(), "supabase/migrations/042_limit_photos_per_record_trigger.sql"),
      "utf8"
    );
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.enforce_max_photos_per_record()");
    expect(sql).toContain("pg_advisory_xact_lock");
    expect(sql).toContain("SET search_path = public");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.enforce_max_photos_per_record() FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("BEFORE INSERT ON public.summit_photos");
  });

  it("upsertUserRecord throws 409 already_completed instead of overwriting a completed ascent with wishlist", async () => {
    const upsertSpy = vi.fn();
    const authCtx: any = {
      userId: "u1",
      authType: "api_key",
      scopes: ["read", "records:write"],
      supabase: {
        from: () => ({
          select: () => ({
            eq: function () { return this; },
            maybeSingle: async () => ({ data: { id: "existing-completed-id" }, error: null }),
          }),
          upsert: upsertSpy,
        }),
      },
    };

    await expect(
      upsertUserRecord(authCtx, {
        summit_id: "granada",
        achieved_on: "2025-06-12",
        is_wishlist: true,
      })
    ).rejects.toMatchObject<Partial<AtlasServiceError>>({
      status: 409,
      code: "already_completed",
    });
    expect(upsertSpy).not.toHaveBeenCalled();
  });

  it("PhotoModals hides .photo-batch-bar while RecordFormModal is open and app/global-error.tsx exists", () => {
    const photoModals = fs.readFileSync(
      path.join(process.cwd(), "components/tracker/photo-modals.tsx"),
      "utf8"
    );
    expect(photoModals).toContain("selectedPhotosForEdit.length > 0 && !recordOpen");

    const tracker = fs.readFileSync(
      path.join(process.cwd(), "components/summit-tracker.tsx"),
      "utf8"
    );
    expect(tracker).toContain("recordOpen={recordOpen}");

    const globalError = fs.readFileSync(
      path.join(process.cwd(), "app/global-error.tsx"),
      "utf8"
    );
    expect(globalError).toContain("<html");
    expect(globalError).toContain("<body");
    expect(globalError).toContain("reset()");
  });

  it("public/offline.html uses origami map with exact heading and public/sw.js precaches it with ignoreSearch fallback", () => {
    const offline = fs.readFileSync(
      path.join(process.cwd(), "public/offline.html"),
      "utf8"
    );
    expect(offline).toContain("El mapa se ha doblado");
    expect(offline).not.toContain("El mapa se ha doblado solo");
    expect(offline).toContain("origami-wrap");
    expect(offline).toContain("Reintentar");

    const sw = fs.readFileSync(
      path.join(process.cwd(), "public/sw.js"),
      "utf8"
    );
    expect(sw).toContain("'/offline.html'");
    expect(sw).toContain("ignoreSearch: true");
  });

  it("dark-mode .mode-experiences styles .auth-dialog and removes undefined CSS vars from CompanionSelector and InboxModal", () => {
    const modalsCss = fs.readFileSync(
      path.join(process.cwd(), "styles/modals.css"),
      "utf8"
    );
    expect(modalsCss).toContain(".mode-experiences .auth-dialog");

    const companion = fs.readFileSync(
      path.join(process.cwd(), "components/companion-selector.tsx"),
      "utf8"
    );
    expect(companion).not.toContain("--card-bg");
    expect(companion).not.toContain("--border");
    expect(companion).not.toContain("--font-heading");

    const inbox = fs.readFileSync(
      path.join(process.cwd(), "components/inbox-modal.tsx"),
      "utf8"
    );
    expect(inbox).not.toContain("--card-bg");
    expect(inbox).not.toContain("--border");
    expect(inbox).not.toContain("--font-heading");
  });
});
