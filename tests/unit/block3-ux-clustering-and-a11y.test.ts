import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { clusterExperienceRecords } from "@/lib/experience-clustering";

const rootDir = process.cwd();

describe("Bloque 3 — Clustering de experiencias, accesibilidad, atajos y SEO", () => {
  it("clusterExperienceRecords merges nearby points, computes bounds/centroid, and dissolves clusters at zoom >= 13", () => {
    expect(
      clusterExperienceRecords([], (lat, lng) => ({ x: lng, y: lat }), { zoom: 4 })
    ).toEqual([]);

    const sample = [
      { id: "e1", lat: 40.4168, lng: -3.7038, icon_name: "mountain" },
      { id: "e2", lat: 40.42, lng: -3.7, icon_name: "sun" }, // very close to e1 in pixel space at low zoom
      { id: "e3", lat: 35.6762, lng: 139.6503, icon_name: "plane" }, // Tokyo (far)
    ];

    const simpleProject = (lat: number, lng: number) => ({
      x: lng * 2,
      y: -lat * 2,
    });

    const lowZoom = clusterExperienceRecords(sample, simpleProject, {
      zoom: 3,
      radiusPx: 44,
      maxClusterZoom: 13,
    });
    expect(lowZoom).toHaveLength(2);

    const grouped = lowZoom.find((c) => c.count === 2)!;
    const isolated = lowZoom.find((c) => c.count === 1)!;
    expect(grouped).toBeDefined();
    expect(isolated).toBeDefined();
    expect(grouped.lat).toBeCloseTo((40.4168 + 40.42) / 2, 5);
    expect(grouped.lng).toBeCloseTo((-3.7038 + -3.7) / 2, 5);
    expect(grouped.bounds).toEqual([
      [40.4168, -3.7038],
      [40.42, -3.7],
    ]);
    expect(isolated.records[0].id).toBe("e3");

    const highZoom = clusterExperienceRecords(sample, simpleProject, {
      zoom: 13,
      radiusPx: 44,
      maxClusterZoom: 13,
    });
    expect(highZoom).toHaveLength(3);
    expect(highZoom.every((c) => c.count === 1)).toBe(true);
  });

  it("accessible switches and focus-visible rings are wired cleanly across CSS and dialogs", () => {
    const baseCss = fs.readFileSync(path.join(rootDir, "styles/base.css"), "utf8");
    expect(baseCss).toContain("button:focus-visible");
    expect(baseCss).toContain(".leaflet-interactive:focus-visible");

    const modalsCss = fs.readFileSync(path.join(rootDir, "styles/modals.css"), "utf8");
    expect(modalsCss).not.toMatch(/\.custom-toggle\s+input\s*\{[^}]*display:\s*none/);
    expect(modalsCss).toContain(".custom-toggle input:focus-visible + .toggle-switch");
    expect(modalsCss).toContain(".mode-experiences .profile-settings-group");

    const profileSettings = fs.readFileSync(
      path.join(rootDir, "components/profile-settings.tsx"),
      "utf8"
    );
    const switchMatches = profileSettings.match(/role="switch"/g) || [];
    expect(switchMatches.length).toBe(7);
    expect(profileSettings).toContain('aria-labelledby="profile-settings-title"');
    expect(profileSettings).toContain("profile-settings-group");
    expect(profileSettings).not.toContain("#f5f5f5");

    const authDialog = fs.readFileSync(path.join(rootDir, "components/auth-dialog.tsx"), "utf8");
    expect(authDialog).toContain('aria-live="polite"');
  });

  it("layout supports safe-area viewportFit cover and navigation adapts notch safe-area insets", () => {
    const layout = fs.readFileSync(path.join(rootDir, "app/layout.tsx"), "utf8");
    expect(layout).toContain('viewportFit: "cover"');
    expect(layout).toContain("maximumScale: 1");
    expect(layout).toContain("userScalable: false");

    const navCss = fs.readFileSync(path.join(rootDir, "styles/navigation.css"), "utf8");
    expect(navCss).toContain("env(safe-area-inset-top, 0px)");
    expect(navCss).toContain("env(safe-area-inset-left, 0px)");
    expect(navCss).toContain("env(safe-area-inset-right, 0px)");
  });

  it("RecordFormModal includes 1-tap quick date presets, nested Escape handling, and Ctrl/Cmd+Enter quick save", () => {
    const modal = fs.readFileSync(
      path.join(rootDir, "components/tracker/record-form-modal.tsx"),
      "utf8"
    );
    expect(modal).toContain("toLocalIsoDate");
    expect(modal).toContain("record-date-presets");
    expect(modal).toContain("Hoy");
    expect(modal).toContain("Ayer");
    expect(modal).toContain("Sin fecha");
    expect(modal).toContain('e.key === "Enter"');
    expect(modal).toContain("setPendingPhotoRemoval(null)");
    expect(modal).toContain("setPendingLinkRemoval(null)");
    expect(modal).toContain('aria-labelledby="record-dialog-title"');
  });

  it("main tab route pages export distinct route metadata and canonical URLs", () => {
    const home = fs.readFileSync(path.join(rootDir, "app/page.tsx"), "utf8");
    const picos = fs.readFileSync(path.join(rootDir, "app/picos/page.tsx"), "utf8");
    const social = fs.readFileSync(path.join(rootDir, "app/social/page.tsx"), "utf8");
    const ranking = fs.readFileSync(path.join(rootDir, "app/ranking/page.tsx"), "utf8");

    expect(home).toContain('canonical: "/"');
    expect(picos).toContain("47 Picos de España · Atlas");
    expect(picos).toContain('canonical: "/picos"');
    expect(social).toContain("Social y Actividad · Atlas");
    expect(social).toContain('canonical: "/social"');
    expect(ranking).toContain("Ranking de Exploradores · Atlas");
    expect(ranking).toContain('canonical: "/ranking"');
  });
});
