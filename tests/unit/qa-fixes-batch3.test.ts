import { describe, it, expect } from "vitest";
import { readFile } from "@/tests/utils/source-reader";

describe("QA Fixes Batch 3 Regressions", () => {
  it("dark mode (.mode-experiences) defines --danger, readable buttons, eyebrow, date picker, details-chevron and @keyframes spin", () => {
    const tokens = readFile("styles/tokens.css");
    expect(tokens).toMatch(/\.mode-experiences\s*\{[\s\S]*?--danger:\s*#f38ba8;/);

    const base = readFile("styles/base.css");
    expect(base).toContain("@keyframes spin");
    expect(base).toContain(".mode-experiences .button {");
    expect(base).toContain(".mode-experiences .button--green {");
    expect(base).toContain(".mode-experiences .eyebrow {");

    const modals = readFile("styles/modals.css");
    expect(modals).toContain(
      ".mode-experiences input[type=\"date\"]::-webkit-calendar-picker-indicator"
    );
    expect(modals).toContain("details.subitem-details[open] > summary .details-chevron");
  });

  it("removes undefined CSS variables (--background, --foreground, --surface) from tracker UI", () => {
    for (const file of [
      "components/tracker/experience-modals.tsx",
      "components/tracker/tracker-info-panel.tsx",
      "components/tracker/record-form-modal.tsx",
    ]) {
      const content = readFile(file);
      expect(content).not.toContain("var(--background)");
      expect(content).not.toContain("var(--foreground)");
      expect(content).not.toContain("var(--surface)");
    }
  });

  it("ExperienceModals uses button--green for Save, disables Cancel while saving, and uses h2 titles", () => {
    const content = readFile("components/tracker/experience-modals.tsx");
    expect(content).toContain('className="button button--green"');
    expect(content).not.toContain("<h3 style={{ margin: 0");
    expect(content).toMatch(/disabled=\{saving\}[\s\S]*?Cancelar/);
  });

  it("DeleteAccountModal listens for Escape in capture phase while keeping stopPropagation isolation", () => {
    const content = readFile("components/delete-account-modal.tsx");
    expect(content).toContain('window.addEventListener("keydown", handleKeyDown, true)');
    expect(content).toContain('window.removeEventListener("keydown", handleKeyDown, true)');
    expect(content).toContain("onKeyDown={(e) => e.stopPropagation()}");
  });

  it("PhotoModals handles Escape in capture phase for caption and assign modals", () => {
    const content = readFile("components/tracker/photo-modals.tsx");
    expect(content).toContain('window.addEventListener("keydown", handleKeyDown, true)');
    expect(content).toContain('className="button button--green confirm-dialog-btn"');
  });

  it("reset-password page uses auth-form, valid color tokens, and deduplicated exchange promise", () => {
    const content = readFile("app/reset-password/page.tsx");
    expect(content).toContain('className="auth-form"');
    expect(content).not.toContain("var(--red");
    expect(content).not.toContain("var(--green");
    expect(content).toContain("exchangePromiseRef");
  });

  it("StatsModal guards against infinite mode bouncing when both modes are unavailable", () => {
    const content = readFile("components/stats-modal.tsx");
    expect(content).toMatch(/if\s*\(activeMode === "peaks" && !canShowPeaks\)\s*\{\s*if\s*\(canShowCountries\)/);
    expect(content).toMatch(/if\s*\(activeMode === "countries" && !canShowCountries\)\s*\{\s*if\s*\(canShowPeaks\)/);
  });

  it("AppTabsShell getTabFromPath strips query and hash before matching", () => {
    const content = readFile("components/app-tabs-shell.tsx");
    expect(content).toContain('const cleanPath = path.split("#")[0].split("?")[0] || "/";');
  });

  it("RankingTab resets following scope to all when signed out and SocialTab ignores #lightbox for stats modal", () => {
    const ranking = readFile("components/ranking-tab.tsx");
    expect(ranking).toContain('if (!session && scope === "following")');

    const social = readFile("components/social-tab.tsx");
    expect(social).toContain('setStatsOpen(hash === "#estadisticas" || hash === "#galeria");');
    expect(social).toContain("closeAllStatsHistory();");
  });

  it("migration 043 makes trip_group_id and record_type immutable and blocks accepted->pending revert", () => {
    const sql = readFile("supabase/migrations/043_protect_record_companions_immutable.sql");
    expect(sql).toContain("NEW.trip_group_id IS DISTINCT FROM OLD.trip_group_id");
    expect(sql).toContain("NEW.record_type IS DISTINCT FROM OLD.record_type");
    expect(sql).toContain("OLD.status IN ('accepted', 'rejected', 'separated') AND NEW.status = 'pending'");
  });

  it("API photo routes enforce UUID validation, safe avatar commit rejection, and scoped auto_create_record default", () => {
    const service = readFile("lib/atlas-service.ts");
    expect(service).toMatch(/updateUserPhotoCaption[\s\S]*?!UUID_REGEX\.test\(params\.photo_id\)/);
    expect(service).toMatch(/deleteUserPhoto[\s\S]*?!UUID_REGEX\.test\(params\.photo_id\)/);
    expect(service).toContain("releaseIntentClaim");

    const uploadRoute = readFile("app/api/photos/upload/route.ts");
    expect(uploadRoute).toContain('if (folder.toLowerCase() === "avatar")');
    expect(uploadRoute).toContain("previousReplaceStoragePath");

    const v1Photos = readFile("app/api/v1/photos/route.ts");
    expect(v1Photos).toContain('guard.auth.scopes.includes("records:write")');

    const uploadIntent = readFile("app/api/v1/photos/upload-intent/route.ts");
    expect(uploadIntent).toContain('guard.auth.scopes.includes("records:write")');
  });

  it("use-record-mutations cleans R2 photos & companions on delete and captures inserted experience ID", () => {
    const content = readFile("components/tracker/hooks/use-record-mutations.ts");
    expect(content).toContain("insertedExpRecordId");
    expect(content).toContain("deletingTripGroupId");
    expect(content).toContain("storagePathsToDelete");
    expect(content).toContain("deleteStoragePhotos({");
  });
});
