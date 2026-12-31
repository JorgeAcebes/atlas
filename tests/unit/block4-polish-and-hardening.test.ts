import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, vi } from "vitest";
import { countries } from "@/data/countries";
import { peaks } from "@/data/peaks";
import { getLocalIsoDate } from "@/lib/date-utils";
import { getFocusableElements, trapFocusKeydown } from "@/lib/focus-trap";
import { countryToItem } from "@/components/tracker/types";

const rootDir = process.cwd();

function makeFakeEl(opts: {
  id: string;
  disabled?: boolean;
  hidden?: boolean;
  ariaHidden?: string | null;
  tabIndex?: string | null;
}) {
  const focus = vi.fn(() => {
    doc.activeElement = el;
  });
  const doc = { activeElement: null as any };
  const el: any = {
    id: opts.id,
    hidden: Boolean(opts.hidden),
    parentElement: null,
    ownerDocument: doc,
    focus,
    hasAttribute: (name: string) => {
      if (name === "disabled") return Boolean(opts.disabled);
      if (name === "hidden") return Boolean(opts.hidden);
      if (name === "tabindex") return opts.tabIndex !== undefined && opts.tabIndex !== null;
      return false;
    },
    getAttribute: (name: string) => {
      if (name === "aria-hidden") return opts.ariaHidden ?? null;
      if (name === "tabindex") return opts.tabIndex ?? null;
      return null;
    },
    __setDoc: (sharedDoc: any) => {
      el.ownerDocument = sharedDoc;
      el.focus = vi.fn(() => {
        sharedDoc.activeElement = el;
      });
    },
  };
  return el;
}

describe("Bloque 4 — Ronda de remate: bugs reales, migración 038, foco, tablet y RGPD", () => {
  it("fixes Costa Rica and Melilla coordinates cleanly inside geodata", () => {
    const cr = countries.find((c) => c.id === "country-cr");
    expect(cr?.coordinates).toEqual([9.9281, -84.0907]);

    const melilla = peaks.find((p) => p.id === "melilla");
    expect(melilla?.coordinates).toEqual([35.3081, -2.9562]);

    const crItem = countryToItem(cr!);
    expect(crItem.searchExtra).toBe("San José");
  });

  it("formats local ISO date without UTC day shift at midnight-01:59", () => {
    const localEarlyMorning = new Date(2026, 7, 15, 0, 30, 0);
    expect(getLocalIsoDate(localEarlyMorning)).toBe("2026-08-15");
  });

  it("focus-trap filters disabled/hidden nodes and cycles Tab & Shift+Tab inside dialogs", () => {
    const sharedDoc = { activeElement: null as any };
    const closeBtn = makeFakeEl({ id: "close" });
    const disabledBtn = makeFakeEl({ id: "disabled", disabled: true });
    const hiddenBtn = makeFakeEl({ id: "hidden", hidden: true });
    const ariaHiddenBtn = makeFakeEl({ id: "aria-hidden", ariaHidden: "true" });
    const negativeTab = makeFakeEl({ id: "neg-tab", tabIndex: "-1" });
    const submitBtn = makeFakeEl({ id: "submit" });

    [closeBtn, disabledBtn, hiddenBtn, ariaHiddenBtn, negativeTab, submitBtn].forEach((n) =>
      n.__setDoc(sharedDoc)
    );

    const container: any = {
      ownerDocument: sharedDoc,
      hasAttribute: () => false,
      getAttribute: () => null,
      contains: (node: any) =>
        node === container ||
        [closeBtn, disabledBtn, hiddenBtn, ariaHiddenBtn, negativeTab, submitBtn].includes(node),
      querySelectorAll: () => [
        closeBtn,
        disabledBtn,
        hiddenBtn,
        ariaHiddenBtn,
        negativeTab,
        submitBtn,
      ],
    };

    const focusables = getFocusableElements(container);
    expect(focusables.map((el: any) => el.id)).toEqual(["close", "submit"]);

    // Tab at last focusable wraps back to first
    sharedDoc.activeElement = submitBtn;
    const preventTab = vi.fn();
    const wrappedForward = trapFocusKeydown(
      { key: "Tab", shiftKey: false, preventDefault: preventTab },
      container
    );
    expect(wrappedForward).toBe(true);
    expect(preventTab).toHaveBeenCalledTimes(1);
    expect(sharedDoc.activeElement).toBe(closeBtn);

    // Shift+Tab at first focusable wraps to last
    const preventShiftTab = vi.fn();
    const wrappedBackward = trapFocusKeydown(
      { key: "Tab", shiftKey: true, preventDefault: preventShiftTab },
      container
    );
    expect(wrappedBackward).toBe(true);
    expect(preventShiftTab).toHaveBeenCalledTimes(1);
    expect(sharedDoc.activeElement).toBe(submitBtn);
  });

  it("verifies all 8 real bug fixes are wired cleanly in components and hooks", () => {
    const expModals = fs.readFileSync(
      path.join(rootDir, "components/tracker/experience-modals.tsx"),
      "utf-8"
    );
    expect(expModals).toContain("!exp.subItems || exp.subItems.length === 0");

    const mutations = fs.readFileSync(
      path.join(rootDir, "components/tracker/hooks/use-record-mutations.ts"),
      "utf-8"
    );
    expect(mutations).toContain("remainingExpRecords");
    expect(mutations).toContain("anotherRecordSameDateAndTarget");
    expect(mutations).toContain("payload.selectedCompanions.length === 0");
    expect(mutations).toContain("getLocalIsoDate");

    const dbErrorIdx = mutations.indexOf("if (dbError)");
    const oldAscentDeleteIdx = mutations.indexOf("if (originalAchievedOn && originalAchievedOn !== finalDate)");
    const slotLimitCheckIdx = mutations.indexOf("if (totalCountToSave > 4)");
    expect(slotLimitCheckIdx).toBeGreaterThan(-1);
    expect(dbErrorIdx).toBeGreaterThan(-1);
    expect(slotLimitCheckIdx).toBeLessThan(dbErrorIdx);
    expect(oldAscentDeleteIdx).toBeGreaterThan(dbErrorIdx);

    const summitTracker = fs.readFileSync(
      path.join(rootDir, "components/summit-tracker.tsx"),
      "utf-8"
    );
    expect(summitTracker).toContain("const targetSummitId = lightboxPhoto.summit_id || selected.id");
    expect(summitTracker).toContain("return [lightboxPhoto]");

    const lightbox = fs.readFileSync(
      path.join(rootDir, "components/photo-lightbox.tsx"),
      "utf-8"
    );
    expect(lightbox).toContain('target.tagName === "TEXTAREA"');
    expect(lightbox).toContain("getTopmostActiveDialog(document)");
    expect(lightbox).toContain("topmost !== lightboxContainerRef.current");

    const feedFetcher = fs.readFileSync(path.join(rootDir, "lib/feed-fetcher.ts"), "utf-8");
    expect(feedFetcher).toContain("options?: { userIds?: string[] }");
    expect(feedFetcher).toContain('.in("user_id", filterUserIds)');

    const feedTab = fs.readFileSync(path.join(rootDir, "components/feed-tab.tsx"), "utf-8");
    expect(feedTab).toContain("fetchCombinedFeed(120, { userIds: followingUserIds })");

    const authCtx = fs.readFileSync(path.join(rootDir, "components/auth-context.tsx"), "utf-8");
    expect(authCtx).toMatch(/persistProfileCookie\(globalProfile\);\s*refreshProfile\(initSession\);/);

    const worldMap = fs.readFileSync(path.join(rootDir, "components/world-map.tsx"), "utf-8");
    expect(worldMap).toContain("interactive={!selectingLocation}");
    expect(worldMap).toContain("getBounds:");
    expect(worldMap).toContain("keywords: c.capital");

    const mapSearch = fs.readFileSync(path.join(rootDir, "components/map-search.tsx"), "utf-8");
    expect(mapSearch).toContain("item.bounds ?? item.getBounds?.()");

    const itemList = fs.readFileSync(
      path.join(rootDir, "components/tracker/tracker-item-list.tsx"),
      "utf-8"
    );
    expect(itemList).toContain("item.searchExtra");
  });

  it("verifies migration 038 and UI/UX polish items (touch selection, tablet gap, focus trap, RGPD & fonts)", () => {
    const sql038 = fs.readFileSync(
      path.join(rootDir, "supabase/migrations/038_rls_performance_and_trigger_hardening.sql"),
      "utf-8"
    );
    expect(sql038).toContain("REVOKE ALL ON FUNCTION public.protect_profiles_immutable_fields() FROM PUBLIC, anon, authenticated;");
    expect(sql038).toContain("REVOKE ALL ON FUNCTION public.protect_connections_update() FROM PUBLIC, anon, authenticated;");
    expect(sql038).toContain("REVOKE ALL ON FUNCTION public.protect_record_companions_update() FROM PUBLIC, anon, authenticated;");
    expect(sql038).toContain("REVOKE ALL ON FUNCTION public.protect_summit_photos_update() FROM PUBLIC, anon, authenticated;");
    expect(sql038).toContain("(select auth.uid())");
    expect(sql038).toContain("idx_custom_experiences_category_id");
    expect(sql038).toContain("idx_custom_categories_user_id");
    expect(sql038).toContain("idx_feed_comments_user_id");

    const detailCss = fs.readFileSync(path.join(rootDir, "styles/detail-panel.css"), "utf-8");
    expect(detailCss).toContain(".photo-grid--selecting .photo-select-circle");
    expect(detailCss).toContain("@media (max-width: 999px) and (min-width: 701px)");

    const layout = fs.readFileSync(path.join(rootDir, "app/layout.tsx"), "utf-8");
    expect(layout).toContain("<ModalFocusTrap />");

    const privacidad = fs.readFileSync(path.join(rootDir, "app/privacidad/page.tsx"), "utf-8");
    expect(privacidad).toContain("Notificaciones Web Push");
    expect(privacidad).toContain("Claves de API REST e integración MCP");
    expect(privacidad).toContain("OpenStreetMap / Nominatim");
    expect(privacidad).not.toContain("no se procesarán solicitudes de baja enviadas por correo electrónico");
    expect(privacidad).toContain("var(--font-dm-sans)");
    expect(privacidad).toContain("var(--font-playfair)");
    expect(privacidad).toContain("var(--font-dm-mono)");

    const terminos = fs.readFileSync(path.join(rootDir, "app/terminos/page.tsx"), "utf-8");
    const errorPage = fs.readFileSync(path.join(rootDir, "app/error.tsx"), "utf-8");
    const loadingPage = fs.readFileSync(path.join(rootDir, "app/loading.tsx"), "utf-8");
    expect(terminos).toContain("var(--font-dm-sans)");
    expect(errorPage).toContain("var(--font-playfair)");
    expect(loadingPage).toContain("var(--font-dm-mono)");
  });
});
