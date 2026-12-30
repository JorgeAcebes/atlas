import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { buildAllTimelines } from "@/lib/stats-calculations";
import { readFile, readAllStyles } from "@/tests/utils/source-reader";

describe("UX, Stats Timeline, Papelera & Dark-Mode Map Fixes", () => {
  it("1. hooks/use-social-connections.ts fetches full experience_records and custom_experiences (preserving achieved_on & category_id)", () => {
    const src = readFile("hooks/use-social-connections.ts");
    expect(src).toContain('.from("experience_records").select("*").eq("user_id", uid)');
    expect(src).toContain('.from("custom_experiences").select("*").eq("user_id", uid)');
    expect(src).toContain('.from("custom_experience_categories").select("*").eq("user_id", uid)');
    expect(src).toContain('.from("hidden_items").select("*").eq("user_id", uid)');
  });

  it("2. components/stats-modal.tsx detects missing experience dates and heals localStorage", () => {
    const src = readFile("components/stats-modal.tsx");
    expect(src).toContain("isMissingExpDates");
    expect(src).toContain("app_tracker_exp_records_");
    expect(src).toContain("buildAllTimelines(ascents, experienceRecords, {");
  });

  it("3. buildAllTimelines resolves custom experience names, keeps dated records out of undated, and filters deleted/orphaned categories", () => {
    const { experiencesTimeline } = buildAllTimelines(
      [],
      [
        {
          id: "rec-1",
          experience_id: "custom-exp-1",
          achieved_on: "2025-05-10",
          created_at: "2025-05-11T10:00:00Z",
          is_wishlist: false,
        },
        {
          id: "rec-orphan",
          experience_id: "ed5ad66a-cc84-48ad-af36-2090a7d8d293",
          achieved_on: "2025-06-01",
          created_at: "2025-06-01T10:00:00Z",
          is_wishlist: false,
        },
      ],
      {
        customCategories: [{ id: "cat-1", name: "Prueba", icon_name: "user" }],
        customExperiences: [{ id: "custom-exp-1", name: "Prueba 1", category_id: "cat-1" }],
        hiddenItems: [],
      }
    );

    expect(experiencesTimeline.totalCount).toBe(1);
    expect(experiencesTimeline.totalUndated).toBe(0);
    expect(experiencesTimeline.years[0].year).toBe(2025);
    expect(experiencesTimeline.years[0].months[0].items[0].item.name).toBe("Prueba 1");
  });

  it("4. Dark-mode experiences map uses #aad3df loading/zoom-out background matching OSM tiles", () => {
    const mapsCss = readFile("styles/maps.css");
    expect(mapsCss).toMatch(/\.mode-experiences \.leaflet-container\s*\{[^}]*background-color:\s*#aad3df;/);
    expect(mapsCss).toContain(".mode-experiences .map");
    expect(mapsCss).toContain(".mode-experiences .map-loading");
  });

  it("5. Category filter pills have top padding >= 10px so edit/delete badges are never clipped", () => {
    const listCss = readFile("styles/item-list.css");
    expect(listCss).toContain("padding-top: 10px !important;");
  });

  it("6. Custom category/experience deletion routes through Papelera and filters orphaned markers from WorldMap", () => {
    const customHook = readFile("components/tracker/hooks/use-custom-experiences.ts");
    expect(customHook).toContain('handleHideItem(targetId, "category")');
    expect(customHook).toContain('handleHideItem(expId, "experience")');
    expect(customHook).toContain("setExperienceRecords((prev) =>");

    const mapSection = readFile("components/tracker/tracker-map-section.tsx");
    expect(mapSection).toContain(".filter((r) => iconNameByExpId.has(r.experience_id))");
  });

  it("7. Social image preloader tracks decoded URLs and ProgressiveFeedImg paints preloaded images immediately", () => {
    const preloader = readFile("lib/image-preloader.ts");
    expect(preloader).toContain("export function isImagePreloaded");
    expect(preloader).toContain("decodedImageUrls");

    const feedCard = readFile("components/feed/feed-item-card.tsx");
    expect(feedCard).toContain("isImagePreloaded(src)");

    const feedTab = readFile("components/feed-tab.tsx");
    expect(feedTab).toContain("collectPriorityFeedMediaUrls");
  });

  it("8. Mobile install-prompt logo container has no visible border or background box", () => {
    const styles = readAllStyles();
    expect(styles).toMatch(/\.install-prompt-icon\s*\{[^}]*background:\s*transparent;\s*border:\s*none;/);
  });

  it("9. Mobile launch splash animation is removed from components, styles, shell, and layout", () => {
    const rootDir = process.cwd();
    expect(fs.existsSync(path.join(rootDir, "components/mobile-splash-overlay.tsx"))).toBe(false);
    expect(fs.existsSync(path.join(rootDir, "styles/mobile-splash.css"))).toBe(false);
    expect(readFile("components/app-tabs-shell.tsx")).not.toContain("MobileSplashOverlay");
    expect(readFile("app/layout.tsx")).not.toContain("atlas-splash-pending");
  });

  it("10. WorldMap supports full-world zoom-out with dynamic containMinZoom, WORLD_MAX_BOUNDS, and locked _offsetLimit", () => {
    const world = readFile("components/world-map.tsx");
    const boundsGuard = readFile("components/maps/world-bounds-guard.tsx");
    const bounds = readFile("lib/leaflet-bounds.ts");
    expect(world).toContain('className="map map-world"');
    expect(world).toContain("computeContainMinZoom");
    expect(bounds).toContain("const WORLD_SOUTH_LAT = -72;");
    expect(bounds).toContain("-85.05112878");
    expect(world).toContain("WORLD_MAX_BOUNDS");
    expect(world).toContain("bounds={WORLD_TILE_BOUNDS}");
    expect(world).toContain("WorldVerticalBoundsGuard");
    expect(world).toContain("worldCopyJump={false}");
    expect(world).toContain("zoomSnap={0}");
    expect(world).toContain("zoomDelta={0.5}");
    expect(boundsGuard).toContain("_offsetLimit");
    expect(world).toContain("minZoom={0}");
    expect(world).toContain("minNativeZoom={1}");
    expect(world).toContain("noWrap={true}");
  });

  it("11. StatsModal isolates scroll position independently per modality (peaks / countries / experiences)", () => {
    const modal = readFile("components/stats-modal.tsx");
    expect(modal).toContain("scrollPositionsRef");
    expect(modal).toContain("el.scrollTop = scrollPositionsRef.current[activeMode] ?? 0");
    expect(modal).toContain("scrollPositionsRef.current[activeModeRef.current] = el.scrollTop");
  });
});
