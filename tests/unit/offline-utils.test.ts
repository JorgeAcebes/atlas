import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  formatOfflineAwareError,
  isNetworkError,
  OFFLINE_INLINE_MESSAGE,
  OFFLINE_TITLE,
} from "@/lib/offline-utils";

describe("offline-utils", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function setNavigatorOnline(value: boolean) {
    vi.stubGlobal("navigator", { onLine: value });
  }

  it("detects offline state via navigator.onLine === false", () => {
    setNavigatorOnline(false);
    expect(isNetworkError(new Error("Cualquier error"))).toBe(true);
    expect(isNetworkError(null)).toBe(true);
  });

  it("detects common network and chunk error messages when online", () => {
    setNavigatorOnline(true);
    expect(isNetworkError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isNetworkError(new Error("Load failed"))).toBe(true);
    expect(
      isNetworkError({ message: "NetworkError when attempting to fetch resource." })
    ).toBe(true);
    expect(isNetworkError("ChunkLoadError: Loading chunk 123 failed.")).toBe(true);
    expect(isNetworkError("The internet connection appears to be offline.")).toBe(true);
    expect(isNetworkError(new Error("ERR_INTERNET_DISCONNECTED"))).toBe(true);
  });

  it("does not misclassify ordinary application/auth errors as network errors", () => {
    setNavigatorOnline(true);
    expect(isNetworkError(new Error("Invalid login credentials"))).toBe(false);
    expect(
      isNetworkError({ code: "PGRST116", message: "The result contains 0 rows" })
    ).toBe(false);
    expect(isNetworkError({})).toBe(false);
    expect(isNetworkError(null)).toBe(false);
  });

  it("formats offline-aware errors consistently", () => {
    setNavigatorOnline(true);
    expect(formatOfflineAwareError(new TypeError("Failed to fetch"), "Fallback")).toBe(
      OFFLINE_INLINE_MESSAGE
    );
    expect(formatOfflineAwareError(new Error("Permiso denegado"), "Fallback")).toBe(
      "Permiso denegado"
    );
    expect(formatOfflineAwareError({}, "Fallback")).toBe("Fallback");
  });

  it("OfflineState uses the canonical heading, origami-wrap SVG, and Reintentar label", () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), "components/shared/offline-state.tsx"),
      "utf8"
    );
    expect(src).toContain("OFFLINE_TITLE");
    expect(OFFLINE_TITLE).toBe("El mapa se ha doblado");
    expect(src).toContain("origami-wrap");
    expect(src).toContain("Reintentar");
    expect(src).toContain('addEventListener("online"');
  });
});
