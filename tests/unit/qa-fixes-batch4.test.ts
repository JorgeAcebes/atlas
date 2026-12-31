import { describe, it, expect } from "vitest";
import { readFile } from "@/tests/utils/source-reader";
import { computeRecordsFingerprint } from "@/lib/tracker-cache";
import { clusterExperienceRecords } from "@/lib/experience-clustering";

describe("QA Fixes Batch 4 Regressions", () => {
  it("migration 044 drops legacy 022 policies, fixes mutual companion insert, removes share_notes row gate, enforces 4-photo cap on UPDATE, and enforces lower(username) uniqueness", () => {
    const sql = readFile("supabase/migrations/044_qa_batch4_fixes.sql");
    expect(sql).toContain('DROP POLICY IF EXISTS "Users can insert own custom experiences" ON public.custom_experiences;');
    expect(sql).toContain('DROP POLICY IF EXISTS "Users can update own custom experiences" ON public.custom_experiences;');
    expect(sql).toContain('DROP POLICY IF EXISTS "Users can delete own custom experiences" ON public.custom_experiences;');
    expect(sql).toContain('DROP POLICY IF EXISTS "Users can insert own experience records" ON public.experience_records;');
    expect(sql).toContain('DROP POLICY IF EXISTS "Users can update own experience records" ON public.experience_records;');
    expect(sql).toContain('DROP POLICY IF EXISTS "Users can delete own experience records" ON public.experience_records;');

    // BUG-03: mutual accepted insert
    expect(sql).toContain("rev.trip_group_id = record_companions.trip_group_id");
    expect(sql).toContain("rev.status = 'accepted'");

    // BUG-05: share_notes = true must NOT appear inside active policy SQL bodies
    const ascPolicyBlock = sql.match(/CREATE POLICY "Public and connections can read ascents"[\s\S]*?\);/)?.[0] || "";
    const expPolicyBlock = sql.match(/CREATE POLICY "Public and connections can read experience records"[\s\S]*?\);/)?.[0] || "";
    expect(ascPolicyBlock).not.toContain("share_notes");
    expect(expPolicyBlock).not.toContain("share_notes");

    // BUG-24: BEFORE INSERT OR UPDATE
    expect(sql).toContain("BEFORE INSERT OR UPDATE ON public.summit_photos");
    expect(sql).toContain("id IS DISTINCT FROM OLD.id");

    // BUG-38: case-insensitive username uniqueness
    expect(sql).toContain("idx_profiles_username_lower_unique");
    expect(sql).toContain("lower(username)");
  });

  it("computeRecordsFingerprint detects edits to notes, links, end_date, and middle rows", () => {
    const base = [
      { id: "1", summit_id: "country-es", achieved_on: "2025-01-01", notes: "a" },
      { id: "2", summit_id: "country-fr", achieved_on: "2025-02-01", notes: "mid" },
      { id: "3", summit_id: "country-it", achieved_on: "2025-03-01", notes: "z" },
    ];
    const baseFp = computeRecordsFingerprint(base);
    expect(computeRecordsFingerprint([...base])).toBe(baseFp);

    const editedMiddle = base.map((r, i) => (i === 1 ? { ...r, notes: "mid-edited" } : r));
    expect(computeRecordsFingerprint(editedMiddle)).not.toBe(baseFp);

    const editedLink = base.map((r, i) => (i === 0 ? { ...r, link: "https://example.com" } : r));
    expect(computeRecordsFingerprint(editedLink)).not.toBe(baseFp);

    const editedEndDate = base.map((r, i) => (i === 2 ? { ...r, end_date: "2025-03-05" } : r));
    expect(computeRecordsFingerprint(editedEndDate)).not.toBe(baseFp);
  });

  it("useTrackerData uses state-backed loadedTargetId guard and selects updated_at", () => {
    const src = readFile("components/tracker/hooks/use-tracker-data.ts");
    expect(src).toContain("const [loadedTargetId, setLoadedTargetId] = useState");
    expect(src).toContain("if (targetId && loadedTargetId === targetId)");
    expect(src).not.toContain("prevTargetIdRef");
    expect(src).toContain("updated_at");
    expect(src).toContain("targetProfile?.share_notes === false");
  });

  it("preloadSocialConnections checks Supabase errors before overwriting cache", () => {
    const src = readFile("lib/social-cache.ts");
    expect(src).toContain("if (followingConnsRes.error || followerConnsRes.error)");
    expect(src).toContain("if (profilesError)");
  });

  it("PhotoLightbox uses getTopmostActiveDialog, useScrollLock(true), and zero-distance pinch guard", () => {
    const src = readFile("components/photo-lightbox.tsx");
    expect(src).toContain("getTopmostActiveDialog(document)");
    expect(src).toContain("useScrollLock(true)");
    expect(src).toContain("pinchDistRef.current = Math.max(1, dist)");
    expect(src).toContain("if (pinchDistRef.current < 1) return;");
  });

  it("AppTabsShell defers resetScrollLock() in handlePopState until no active overlay remains", () => {
    const src = readFile("components/app-tabs-shell.tsx");
    expect(src).toMatch(/handlePopState[\s\S]*?const hasActiveOverlay = document\.querySelector[\s\S]*?if \(!hasActiveOverlay\) \{\s*resetScrollLock\(\);/);
  });

  it("MapSearchControl and CollectiveMap provide proper ARIA roles and keyboard semantics", () => {
    const search = readFile("components/map-search.tsx");
    expect(search).toContain('role="combobox"');
    expect(search).toContain('role="listbox"');
    expect(search).toContain('role="option"');
    expect(search).toContain('aria-label={expanded ? "Cerrar búsqueda" : "Buscar en el mapa"}');
    expect(search).toContain('e.key === "ArrowDown"');
    expect(search).toContain('e.key === "ArrowUp"');

    const collective = readFile("components/collective-map.tsx");
    expect(collective).toContain('role="dialog"');
    expect(collective).toContain('aria-modal="true"');
  });

  it("account/delete fails closed, photos/delete enforces max batch & checks R2 result, upload-intent avoids Number() coercion, and photos/upload validates calendar dates & cleans partial batch uploads", () => {
    const accDelete = readFile("app/api/account/delete/route.ts");
    expect(accDelete).toContain("error: profileErr");
    expect(accDelete).toContain("if (!anonKey)");
    expect(accDelete).toContain("status: 503");

    const photoDelete = readFile("app/api/photos/delete/route.ts");
    expect(photoDelete).toContain("MAX_DELETE_PATHS = 100");
    expect(photoDelete).toContain("const r2Ok = await deleteR2Objects(safePaths);");
    expect(photoDelete).toContain("status: 502");

    const uploadIntent = readFile("app/api/v1/photos/upload-intent/route.ts");
    expect(uploadIntent).not.toContain("Number(body.lat)");
    expect(uploadIntent).not.toContain("Number(body.lng)");

    const uploadRoute = readFile("app/api/photos/upload/route.ts");
    expect(uploadRoute).toContain("isValidCalendarDate");
    expect(uploadRoute).toContain("isDisallowedRecordFolder");
    expect(uploadRoute).toContain("Promise.allSettled");

    const keepalive = readFile("app/api/keepalive/route.ts");
    expect(keepalive).toContain("deleteExpiredStagingObjects");
    expect(keepalive).toContain('from("rate_limit_hits")');
    expect(keepalive).toContain("rateLimitCleaned");

    const sw = readFile("public/sw.js");
    expect(sw).toContain("stale-while-revalidate");
    expect(sw).toContain("cache.delete(req)");
  });

  it("atlas-service enforces per-user pending intent cap, validates lengths before upload, and rolls back photo on auto_create_record error", () => {
    const src = readFile("lib/atlas-service.ts");
    expect(src).toContain("MAX_PENDING_UPLOAD_INTENTS_PER_USER = 5");
    expect(src).toContain("too_many_pending_uploads");
    expect(src).toContain("validatePhotoRecordFields");
    expect(src).toContain("profile_stats_failed");
    expect(src).toContain("photos_query_failed");
  });

  it("resolves BUG-07 (rate_limit_hits index), BUG-16 (handle_new_user literal underscore), and BUG-09 Option B (maxZoom 12, maxClusterZoom 11, co-located picker)", () => {
    const mig044 = readFile("supabase/migrations/044_qa_batch4_fixes.sql");
    expect(mig044).toContain("idx_rate_limit_hits_hit_at");
    expect(mig044).toContain("handle_new_user()");
    expect(mig044).toContain("v_base_username ~* '^(test|qa)_'");
    expect(mig044).not.toContain("ILIKE 'test_%'");
    expect(mig044).not.toContain("ILIKE 'qa_%'");

    const worldMap = readFile("components/world-map.tsx");
    expect(worldMap).toContain("maxZoom={12}");
    expect(worldMap).toContain("maxClusterZoom: 11, keepCoLocatedAtMaxZoom: true");
    expect(worldMap).toContain("cluster-picker-list");

    const collectiveMap = readFile("components/collective-map.tsx");
    expect(collectiveMap).toContain("maxZoom={isPeaks ? 10 : 12}");
    expect(collectiveMap).toContain("maxClusterZoom: 11, keepCoLocatedAtMaxZoom: true");
    expect(collectiveMap).toContain("cluster-picker-list");

    const project = (lat: number, lng: number) => ({ x: lng * 100, y: lat * 100 });
    const records = [
      { id: "a", lat: 40.4168, lng: -3.7038 },
      { id: "b", lat: 40.4169, lng: -3.7039 },
      { id: "c", lat: 40.45, lng: -3.75 },
    ];
    const clustered = clusterExperienceRecords(records, project, {
      zoom: 12,
      maxClusterZoom: 11,
      keepCoLocatedAtMaxZoom: true,
    });
    expect(clustered).toHaveLength(2);
    expect(clustered.find((c) => c.count === 2)?.records.map((r) => r.id).sort()).toEqual(["a", "b"]);
    expect(clustered.find((c) => c.count === 1)?.records[0].id).toBe("c");
  });
});
