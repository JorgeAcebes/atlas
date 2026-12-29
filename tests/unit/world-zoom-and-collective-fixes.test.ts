import { describe, expect, it, vi } from "vitest";

vi.mock("react-leaflet", () => ({
  useMap: () => ({}),
}));

import {
  WORLD_MERCATOR_DX,
  WORLD_MERCATOR_DY,
  computeContainMinZoom,
} from "@/lib/leaflet-bounds";
import {
  resolveCollectiveExperienceMarkers,
  type CollectiveProfileRow,
} from "@/lib/collective-experiences";
import { readFile } from "@/tests/utils/source-reader";

describe("Full-world zoom-out (computeContainMinZoom)", () => {
  const viewports = [
    { name: "mobile portrait small (360x288)", width: 360, height: 288 },
    { name: "mobile portrait tall (390x844)", width: 390, height: 844 },
    { name: "mobile landscape (844x390)", width: 844, height: 390 },
    { name: "desktop normal (1200x650)", width: 1200, height: 650 },
    { name: "desktop fullscreen (1920x1080)", width: 1920, height: 1080 },
  ];

  for (const vp of viewports) {
    it(`fits the entire world within ${vp.name}`, () => {
      const z = computeContainMinZoom(vp.width, vp.height);
      expect(z).toBeGreaterThanOrEqual(0);
      const renderedW = 256 * WORLD_MERCATOR_DX * Math.pow(2, z);
      const renderedH = 256 * WORLD_MERCATOR_DY * Math.pow(2, z);
      expect(renderedW).toBeLessThanOrEqual(vp.width + 1e-6);
      expect(renderedH).toBeLessThanOrEqual(vp.height + 1e-6);
    });
  }
});

describe("Collective experience marker resolution", () => {
  const userId = "user-1";
  const otherUserId = "user-2";
  const profilesMap = new Map<string, CollectiveProfileRow>([
    [userId, { id: userId, username: "jorge", is_public: true, is_test: false }],
    [otherUserId, { id: otherUserId, username: "ana", is_public: true, is_test: false }],
  ]);

  it("filters out orphaned ghost records (e.g. Nuevo Valle, Boura), hidden items, hidden categories, wishlists, and invalid coords", () => {
    const markers = resolveCollectiveExperienceMarkers({
      profilesMap,
      hiddenItems: [
        { user_id: userId, item_id: "exp-aurora", item_type: "experience" },
        { user_id: userId, item_id: "cat-custom-hidden", item_type: "category" },
        { user_id: otherUserId, item_id: "cat-astro-geo", item_type: "category" },
      ],
      customCategories: [
        { id: "cat-custom-hidden", user_id: userId, icon_name: "mountain" },
        { id: "cat-custom-visible", user_id: userId, icon_name: "compass" },
      ],
      customExperiences: [
        {
          id: "custom-hidden-exp",
          user_id: userId,
          name: "Oculta por categoría",
          category_id: "cat-custom-hidden",
        },
        {
          id: "custom-visible-exp",
          user_id: userId,
          name: "Ruta Custom",
          category_id: "cat-custom-visible",
          sub_items: [{ id: "sub-1", name: "Tramo Norte" }],
        },
        {
          id: "custom-static-cat",
          user_id: userId,
          name: "Astro Custom",
          static_category_id: "cat-astro-geo",
        },
      ],
      records: [
        // Valid predefined experience
        {
          id: "rec-valid-predef",
          user_id: userId,
          experience_id: "exp-eclipse-solar",
          lat: 40.4,
          lng: -3.7,
          location_name: "Madrid",
          is_wishlist: false,
        },
        // Valid custom experience with sub-item
        {
          id: "rec-valid-custom",
          user_id: userId,
          experience_id: "custom-visible-exp",
          sub_item_id: "sub-1",
          lat: 42.5,
          lng: -0.5,
          location_name: "Pirineos",
          is_wishlist: false,
        },
        // Valid custom experience linked to static category
        {
          id: "rec-valid-static-cat",
          user_id: userId,
          experience_id: "custom-static-cat",
          lat: 28.7,
          lng: -17.9,
          location_name: "La Palma",
          is_wishlist: null,
        },
        // Orphaned ghost records (not predefined, not in user's custom_experiences)
        {
          id: "rec-ghost-egypt",
          user_id: userId,
          experience_id: "deleted-custom-uuid-egypt",
          lat: 25.45,
          lng: 30.55,
          location_name: "Nuevo Valle",
          is_wishlist: false,
        },
        {
          id: "rec-ghost-burkina",
          user_id: userId,
          experience_id: "deleted-custom-uuid-burkina",
          lat: 11.05,
          lng: -2.49,
          location_name: "Boura",
          is_wishlist: false,
        },
        // Hidden single predefined experience
        {
          id: "rec-hidden-exp",
          user_id: userId,
          experience_id: "exp-aurora",
          lat: 69.6,
          lng: 18.9,
          location_name: "Tromsø",
          is_wishlist: false,
        },
        // Hidden custom category
        {
          id: "rec-hidden-cat",
          user_id: userId,
          experience_id: "custom-hidden-exp",
          lat: 37.1,
          lng: -3.6,
          location_name: "Granada",
          is_wishlist: false,
        },
        // Hidden predefined category (for otherUserId)
        {
          id: "rec-hidden-predef-cat",
          user_id: otherUserId,
          experience_id: "exp-eclipse-solar",
          lat: 41.3,
          lng: 2.1,
          location_name: "Barcelona",
          is_wishlist: false,
        },
        // Wishlist record
        {
          id: "rec-wishlist",
          user_id: userId,
          experience_id: "exp-volcano",
          lat: 19.4,
          lng: -155.3,
          location_name: "Hawái",
          is_wishlist: true,
        },
        // Non-finite coords
        {
          id: "rec-bad-coords",
          user_id: userId,
          experience_id: "exp-volcano",
          lat: Number.NaN,
          lng: -155.3,
          location_name: "Bad",
          is_wishlist: false,
        },
        // Profile not in map
        {
          id: "rec-unknown-user",
          user_id: "user-999",
          experience_id: "exp-volcano",
          lat: 19.4,
          lng: -155.3,
          location_name: "Unknown",
          is_wishlist: false,
        },
      ],
    });

    expect(markers.map((m) => m.id)).toEqual([
      "rec-valid-predef",
      "rec-valid-custom",
      "rec-valid-static-cat",
    ]);

    expect(markers[0].resolvedIconName).toBe("telescope");
    expect(markers[0].resolvedName).toBe("Observar un eclipse solar total");

    expect(markers[1].resolvedIconName).toBe("compass");
    expect(markers[1].resolvedName).toBe("Tramo Norte");

    expect(markers[2].resolvedIconName).toBe("telescope");
    expect(markers[2].resolvedName).toBe("Astro Custom");
  });
});

describe("CollectiveMap horizontal fullscreen mode & resolver wiring", () => {
  it("wires CollectiveFullscreenControl, landscape orientation lock, fullscreen CSS, and resolveCollectiveExperienceMarkers", () => {
    const collective = readFile("components/collective-map.tsx");
    const collectiveCss = readFile("components/maps/collective-map.css");

    expect(collective).toContain("CollectiveFullscreenControl");
    expect(collective).toContain("computeCollectiveMinZoom");
    expect(collective).toContain("computeCoverMinZoom");
    expect(collective).toContain("isFullscreen && width > height");
    expect(collective).toContain("useCoverMinZoom");
    expect(collective).toContain("screen.orientation");
    expect(collective).toContain('lock("landscape")');
    expect(collective).toContain("collective-map-overlay--fullscreen");
    expect(collective).toContain("resolveCollectiveExperienceMarkers");
    expect(collective).toContain('.from("hidden_items")');
    expect(collective).toContain('.from("custom_experiences")');
    expect(collective).toContain('.from("custom_experience_categories")');

    expect(collectiveCss).toContain(".collective-map-overlay--fullscreen .collective-map-header");
    expect(collectiveCss).toContain(".collective-map-overlay:fullscreen .collective-map-header");
    expect(collectiveCss).toContain("@media (max-height: 540px)");
  });

  it("renders Option B stacked-avatar CollectiveFullscreenCard in fullscreen before expanding visitors panel", () => {
    const collective = readFile("components/collective-map.tsx");
    const panel = readFile("components/maps/collective-visitors-panel.tsx");
    const collectiveCss = readFile("components/maps/collective-map.css");

    expect(collective).toContain("CollectiveFullscreenCard");
    expect(collective).toContain("expandedVisitors");
    expect(panel).toContain("collective-fullscreen-card__avatars");
    expect(panel).toContain("visitors.slice(0, 3)");
    expect(collectiveCss).toContain(".collective-fullscreen-card--experience");
    expect(collectiveCss).toContain(".collective-fullscreen-card__avatar");
  });

  it("prevents sub-pixel white seams between Leaflet raster tiles at fractional zoom", () => {
    const mapsCss = readFile("styles/maps.css");
    expect(mapsCss).toContain("outline: 1px solid transparent;");
    expect(mapsCss).toContain("mix-blend-mode: normal !important;");
    expect(mapsCss).toContain("257px");
  });

  it("clusters collective experiences into compact dots below EXPERIENCE_ICON_REVEAL_ZOOM with collective CSS specificity", () => {
    const collective = readFile("components/collective-map.tsx");
    const mapsCss = readFile("styles/maps.css");

    expect(collective).toContain("clusterExperienceRecords");
    expect(collective).toContain("EXPERIENCE_ICON_REVEAL_ZOOM");
    expect(collective).toContain("getExperienceClusterIcon");
    expect(collective).toContain("showDotForSingle");
    expect(mapsCss).toContain(".collective-map-overlay.mode-countries .summit-pin--experience-cluster");
    expect(mapsCss).toContain(".collective-map-overlay .experience-cluster-hitbox:hover .summit-pin--experience-cluster");
  });
});
