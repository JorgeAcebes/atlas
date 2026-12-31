import { describe, it, expect, vi, afterEach } from "vitest";
import {
  EXPERIENCE_DOT_RADIUS_PX,
  EXPERIENCE_ICON_REVEAL_ZOOM,
  getAdaptiveClusterRadiusPx,
  clusterExperienceRecords,
} from "@/lib/experience-clustering";
import { rankMapSearchItems } from "@/lib/map-search-utils";
import { readFile } from "@/tests/utils/source-reader";

describe("UX Clustering, Search, Banners, Toasts, Photo Cap, @ Overlap, PWA & World Zoom", () => {
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock("leaflet");
  });

  describe("1. Experience clustering & dot-only cluster icon", () => {
    it("getAdaptiveClusterRadiusPx returns exact dot-surface radius and exports EXPERIENCE_ICON_REVEAL_ZOOM", () => {
      expect(EXPERIENCE_DOT_RADIUS_PX).toBe(6);
      expect(EXPERIENCE_ICON_REVEAL_ZOOM).toBe(7);
      expect(getAdaptiveClusterRadiusPx(0)).toBe(6);
      expect(getAdaptiveClusterRadiusPx(4)).toBe(6);
      expect(getAdaptiveClusterRadiusPx(12)).toBe(6);
    });

    it("clusterExperienceRecords only clusters experiences contained inside the dot surface and dissolves at zoom >= 13", () => {
      // Simulate 1px per 0.01° so a 0.1° delta = 10px
      const project = (lat: number, lng: number) => ({ x: lng * 100, y: lat * 100 });
      const records = [
        { id: "a", lat: 0, lng: 0 }, // x = 0
        { id: "b", lat: 0, lng: 0.08 }, // x = 8 -> centroid = 4 (both within 6px!)
        { id: "c", lat: 0, lng: 0.16 }, // x = 16 -> would shift centroid to 8, leaving a at 8px > 6px
        { id: "d", lat: 0, lng: 10 }, // far away
      ];

      // Strict dot-surface containment: a and b cluster together (both <= 6px from x=4), c stays separate
      const surfaceClusters = clusterExperienceRecords(records, project, {
        zoom: 2,
        maxClusterZoom: 13,
      });
      expect(surfaceClusters).toHaveLength(3);
      const grouped = surfaceClusters.find((c) => c.count === 2);
      expect(grouped?.records.map((r) => r.id).sort()).toEqual(["a", "b"]);
      expect(surfaceClusters.find((c) => c.records[0].id === "c")?.count).toBe(1);
      expect(surfaceClusters.find((c) => c.records[0].id === "d")?.count).toBe(1);

      // WorldMap shows dot for isolated experiences below EXPERIENCE_ICON_REVEAL_ZOOM
      const worldMap = readFile("components/world-map.tsx");
      expect(worldMap).toContain("EXPERIENCE_ICON_REVEAL_ZOOM");
      expect(worldMap).toContain("const showDotForSingle = viewport.zoom < EXPERIENCE_ICON_REVEAL_ZOOM;");
      expect(worldMap).toContain("showDotForSingle ? getExperienceClusterIcon(1) : getExperienceIcon(r.icon_name)");

      // At zoom >= 13, clusters dissolve unconditionally even for identical coordinates
      const overlapping = [
        { id: "x", lat: 40.4168, lng: -3.7038 },
        { id: "y", lat: 40.4168, lng: -3.7038 },
      ];
      const dissolved = clusterExperienceRecords(overlapping, project, {
        zoom: 13,
        maxClusterZoom: 13,
      });
      expect(dissolved).toHaveLength(2);
      expect(dissolved.every((c) => c.count === 1)).toBe(true);
    });

    it("getExperienceClusterIcon renders no numbers/digits/text and returns a cached singleton icon", async () => {
      const divIconMock = vi.fn((opts) => ({ options: opts }));
      vi.doMock("leaflet", () => ({
        default: { divIcon: divIconMock },
      }));

      const { getExperienceClusterIcon } = await import("@/lib/leaflet-icons");
      const iconA = getExperienceClusterIcon(2);
      const iconB = getExperienceClusterIcon(47);

      expect(iconA).toBe(iconB);
      expect(divIconMock).toHaveBeenCalledTimes(1);

      const html = String(iconA.options.html);
      expect(html).toContain("summit-pin--experience-cluster");
      // Strip HTML tags and verify there is zero text or digit content inside the icon
      const textContent = html.replace(/<[^>]*>/g, "").trim();
      expect(textContent).toBe("");
      expect(textContent).not.toMatch(/\d/);
    });

    it("styles/maps.css styles .summit-pin--experience-cluster as a 10px dot overriding [data-zoom] scaling", () => {
      const mapsCss = readFile("styles/maps.css");
      expect(mapsCss).toMatch(
        /\.summit-pin--experience-cluster\s*\{[^}]*width:\s*10px\s*!important;[^}]*height:\s*10px\s*!important;[^}]*border-radius:\s*50%;/
      );
      expect(mapsCss).toMatch(
        /\.mode-experiences\s+\.map\[data-zoom\]\s+\.summit-pin--experience-cluster\s*\{[^}]*opacity:\s*0\.95\s*!important;[^}]*transform:\s*scale\(1\)\s*!important;/
      );
    });
  });

  describe("2. Search input contrast & Enter selection", () => {
    it("components/map-search.tsx sets #1f2937 color, enterKeyHint='search', and handles Enter via selectItem(results[0].item)", () => {
      const src = readFile("components/map-search.tsx");
      expect(src).toContain('color: "#1f2937"');
      expect(src).toContain('enterKeyHint="search"');
      expect(src).toMatch(
        /if\s*\(e\.key\s*===\s*"Enter"\)\s*\{\s*e\.preventDefault\(\);\s*if\s*\(results\.length\s*>\s*0\)\s*\{\s*const\s+chosen\s*=\s*activeIndex\s*>=\s*0\s*\?\s*results\[activeIndex\]\s*:\s*results\[0\];\s*selectItem\(chosen\.item\);/
      );
      expect(src).toContain("e.stopPropagation();");
      expect(src).toContain("Capital: {item.keywords}");
      expect(src).toContain("const desiredTop = topbarHeight + 12;");
      expect(src).toContain("window.scrollTo({ top: targetScrollY, behavior: \"smooth\" });");
    });

    it("rankMapSearchItems prioritizes country name matches over capital-only matches and flags matchedByKeywordOnly", () => {
      const sample = [
        { id: "TT", name: "Trinidad y Tobago", keywords: "Puerto España", type: "country" as const },
        { id: "ES", name: "España", keywords: "Madrid", type: "country" as const },
      ];
      const ranked = rankMapSearchItems(sample, "esp");
      expect(ranked.map((r) => r.item.id)).toEqual(["ES", "TT"]);
      expect(ranked[0].matchedByKeywordOnly).toBe(false);
      expect(ranked[1].matchedByKeywordOnly).toBe(true);
    });

    it("styles/maps.css enforces #1f2937 input color under .mode-experiences", () => {
      const mapsCss = readFile("styles/maps.css");
      expect(mapsCss).toMatch(
        /\.mode-experiences\s+\.map-search-control\s+input\s*\{[^}]*color:\s*#1f2937\s*!important;/
      );
    });

    it("components/location-search.tsx uses var(--sand), enterKeyHint='search', 450ms debounce, and Enter auto-select", () => {
      const src = readFile("components/location-search.tsx");
      expect(src).toContain("background: 'var(--sand)'");
      expect(src).not.toContain("var(--surface)");
      expect(src).toContain('enterKeyHint="search"');
      expect(src).toContain("}, 450);");
      expect(src).toMatch(
        /if\s*\(e\.key\s*===\s*'Enter'\)\s*\{\s*e\.preventDefault\(\);\s*e\.stopPropagation\(\);\s*if\s*\(results\.length\s*>\s*0\)\s*\{\s*selectResult\(results\[0\]\);/
      );
      expect(src).toContain("pendingEnterSelectRef.current = true");
      expect(src).toContain("void runSearch(trimmed, true);");
    });
  });

  describe("3. Mobile selecting-location banner layout", () => {
    it("components/world-map.tsx renders banner wrappers without .leaflet-control class", () => {
      const src = readFile("components/world-map.tsx");
      expect(src).toContain('className="selecting-location-banner-wrap"');
      expect(src).toContain("selecting-location-banner");
      expect(src).not.toMatch(/className=["'`][^"'`]*leaflet-control[^"'`]*selecting-location-banner/);
      expect(src).not.toMatch(/className=["'`][^"'`]*selecting-location-banner[^"'`]*leaflet-control/);
    });

    it("styles/maps.css defines banner styles and shifts mobile zoom controls down when banner is present", () => {
      const mapsCss = readFile("styles/maps.css");
      expect(mapsCss).toContain(".selecting-location-banner-wrap");
      expect(mapsCss).toContain(".selecting-location-text");
      expect(mapsCss).toMatch(
        /\.map:has\(\.selecting-location-banner-wrap\)\s+\.leaflet-top\.leaflet-left\s*\{[^}]*top:\s*66px;/
      );
    });
  });

  describe("4. Bottom notice wrapping, toast duration & 4-photo cap slicing", () => {
    it("styles/modals.css allows .upload-queue-text to wrap vertically and .upload-queue-toast has height: auto", () => {
      const modalsCss = readFile("styles/modals.css");
      expect(modalsCss).toMatch(
        /\.upload-queue-toast\s*\{[^}]*height:\s*auto;/
      );
      expect(modalsCss).toMatch(
        /\.upload-queue-text\s*\{[^}]*white-space:\s*normal;[^}]*overflow:\s*visible;[^}]*text-overflow:\s*clip;[^}]*overflow-wrap:\s*anywhere;/
      );
    });

    it("components/upload-queue-context.tsx extends default toast duration to 4500ms for messages > 60 chars", () => {
      const src = readFile("components/upload-queue-context.tsx");
      expect(src).toContain("durationMs ?? (trimmed.length > 60 ? 4500 : 3500)");
    });

    it("record-form-modal.tsx slices first remainingSlots valid images and warns instead of discarding all", () => {
      const src = readFile("components/tracker/record-form-modal.tsx");
      expect(src).toContain("const remainingSlots = Math.max(0, 4 - currentTotal);");
      expect(src).toContain("const filesToAdd = validFiles.slice(0, remainingSlots);");
      expect(src).toContain("setFiles((prev) => [...prev, ...filesToAdd]);");
      expect(src).toContain("Máximo 4 fotos por registro.");
    });

    it("use-record-mutations.ts slices first remainingSlots valid images BEFORE sortFilesByCaptureTime", () => {
      const src = readFile("components/tracker/hooks/use-record-mutations.ts");
      const sliceIdx = src.indexOf("const cappedFiles = validNextFiles.slice(0, remainingSlots);");
      const sortIdx = src.indexOf("sortFilesByCaptureTime(cappedFiles, ascent.achieved_on)");
      expect(sliceIdx).toBeGreaterThan(-1);
      expect(sortIdx).toBeGreaterThan(sliceIdx);
      expect(src).toContain("Máximo 4 fotos por registro.");
    });
  });

  describe("5. ProfileSettings @ overlap specificity", () => {
    it("styles/modals.css uses input[type='text'].profile-settings-input with padding-left: 1.85rem", () => {
      const modalsCss = readFile("styles/modals.css");
      expect(modalsCss).toMatch(
        /input\[type="text"\]\.profile-settings-input\s*\{[^}]*padding:\s*0\.45rem\s+0\.65rem\s+0\.45rem\s+1\.85rem;/
      );
      expect(modalsCss).toMatch(
        /\.mode-experiences\s+input\[type="text"\]\.profile-settings-input\s*\{/
      );
      expect(modalsCss).toMatch(/\.profile-settings-at\s*\{[^}]*left:\s*0\.65rem;/);
    });
  });

  describe("6. PWA manifest, icon order & SVG gradientUnits", () => {
    it("app/layout.tsx declares manifest link with use-credentials and orders 1024/512 PNG icons before favicon.ico", () => {
      const layout = readFile("app/layout.tsx");
      expect(layout).toContain('<link rel="manifest" href="/manifest.json" crossOrigin="use-credentials" />');
      const idx1024 = layout.indexOf('url: "/icon-1024.png"');
      const idx512 = layout.indexOf('url: "/icon-512.png"');
      const idxFav = layout.indexOf('url: "/favicon.ico"');
      expect(idx1024).toBeGreaterThan(-1);
      expect(idx512).toBeGreaterThan(idx1024);
      expect(idxFav).toBeGreaterThan(idx512);
    });

    it("scripts/generate-icons.js uses gradientUnits='userSpaceOnUse' and ratio: 0.375", () => {
      const script = readFile("scripts/generate-icons.js");
      expect(script).toContain('gradientUnits="userSpaceOnUse"');
      expect(script).toContain("ratio: 0.375");
    });

    it("public/sw.js is bumped to v18 (atlas-cache-v18)", () => {
      const sw = readFile("public/sw.js");
      expect(sw).toContain('CACHE_VERSION = "v18"');
      expect(sw).toContain('CACHE_NAME = "atlas-cache-v18"');
    });
  });

  describe("7. Full-world zoom-out bounds & mobile height cap", () => {
    it("lib/leaflet-bounds.ts exports mapamundi WORLD_MAX_BOUNDS (-72..83), WORLD_TILE_BOUNDS, computeCoverMinZoom, and computeContainMinZoom", () => {
      const bounds = readFile("lib/leaflet-bounds.ts");
      expect(bounds).toContain("export const WORLD_SOUTH_LAT = -72;");
      expect(bounds).toContain("export const WORLD_NORTH_LAT = 83;");
      expect(bounds).toContain("export const WORLD_MAX_BOUNDS");
      expect(bounds).toContain("export const WORLD_TILE_BOUNDS");
      expect(bounds).toContain("export function computeCoverMinZoom(");
      expect(bounds).toContain("export function computeContainMinZoom(");
      expect(bounds).toContain("export function computeRawFitZoom(");
    });

    it("WorldMap and CollectiveMap enforce worldCopyJump={false}, noWrap, zoomSnap={0}, WORLD_MAX_BOUNDS, and WORLD_TILE_BOUNDS", () => {
      const world = readFile("components/world-map.tsx");
      expect(world).toContain('className="map map-world"');
      expect(world).toContain("worldCopyJump={false}");
      expect(world).toContain("noWrap={true}");
      expect(world).toContain("WORLD_MAX_BOUNDS");
      expect(world).toContain("bounds={WORLD_TILE_BOUNDS}");
      expect(world).toContain("maxBounds={WORLD_MAX_BOUNDS}");
      expect(world).toContain("computeContainMinZoom");
      expect(world).toContain("zoomSnap={0}");
      expect(world).toContain("zoomDelta={0.5}");

      const collective = readFile("components/collective-map.tsx");
      expect(collective).toContain("worldCopyJump={false}");
      expect(collective).toContain("noWrap={!isPeaks}");
      expect(collective).toContain("WORLD_MAX_BOUNDS");
      expect(collective).toContain("WORLD_TILE_BOUNDS");
      expect(collective).toContain("zoomSnap={isPeaks ? 1 : 0}");
      expect(collective).toContain("CollectiveWorldBoundsGuard");
      expect(collective).toContain("computeContainMinZoom");
      expect(collective).toContain("minZoom={isPeaks ? 5 : 0}");
      expect(collective).toContain("minZoom={isPeaks ? 4 : 0}");
    });

    it("styles/maps.css sets mobile .map.map-world height to show Greenland and part of Antarctica (0.80)", () => {
      const mapsCss = readFile("styles/maps.css");
      expect(mapsCss).toMatch(
        /\.map\.map-world\s*\{[^}]*height:\s*min\(400px,\s*calc\(\(100vw\s*-\s*32px\)\s*\*\s*0\.80\)\);/
      );
    });
  });

  describe("8. Google Photos-style photo selection & unified centered batch bar", () => {
    it("SelectablePhotoGrid supports long-press selection and toggles photo-grid--selecting", () => {
      const card = readFile("components/tracker/experience-record-card.tsx");
      expect(card).toContain("photo-grid--selecting");
      expect(card).toContain("onPointerDown");
      expect(card).toContain("onPointerMove");
      expect(card).toContain("longPressTriggeredRef");
      expect(card).toContain("420");
    });

    it("styles/detail-panel.css hides selection circles until selecting mode and centers unified .photo-batch-bar", () => {
      const detailCss = readFile("styles/detail-panel.css");
      expect(detailCss).toMatch(/\.photo-select-circle\s*\{[^}]*opacity:\s*0;[^}]*pointer-events:\s*none;/);
      expect(detailCss).not.toContain(".photo-grid figure:hover .photo-select-circle");
      expect(detailCss).not.toMatch(/@media\s*\(hover:\s*none\),\s*\(pointer:\s*coarse\)\s*\{\s*\.photo-select-circle/);
      expect(detailCss).toContain(".photo-grid--selecting .photo-select-circle");
      expect(detailCss).toContain("@keyframes photoBatchSlideUp");
      expect(detailCss).toMatch(/\.photo-batch-bar\s*\{[^}]*transform:\s*translateX\(-50%\);[^}]*z-index:\s*100050\s*!important;/);
      expect(detailCss).toContain(".mode-experiences .photo-batch-bar");

      const modals = readFile("components/tracker/photo-modals.tsx");
      expect(modals).not.toContain('background: "#18342d"');
      expect(modals).toContain('className="photo-batch-bar"');
    });
  });
});
