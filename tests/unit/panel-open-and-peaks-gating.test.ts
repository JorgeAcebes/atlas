import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import {
  PEAKS_UNLOCKED_STORAGE_KEY,
  PEAKS_UNLOCKED_EVENT,
  isPeaksUnlocked,
  unlockPeaksForSession,
} from "@/lib/modality-utils";

function createMockWindow(initialPathname = "/") {
  const store = new Map<string, string>();
  const target = new EventTarget();
  return {
    location: { pathname: initialPathname },
    sessionStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      clear: () => {
        store.clear();
      },
    },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  };
}

describe("Detail panel layout and default peaks gating", () => {
  const rootDir = path.resolve(__dirname, "../..");
  let mockWin: ReturnType<typeof createMockWindow>;

  beforeEach(() => {
    mockWin = createMockWindow("/");
    vi.stubGlobal("window", mockWin);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("restores panel-open class on <main> in summit-tracker.tsx when activeSelected is set", () => {
    const content = fs.readFileSync(
      path.join(rootDir, "components/summit-tracker.tsx"),
      "utf-8"
    );
    expect(content).toContain('activeSelected ? "panel-open" : ""');
  });

  it("keeps peaks locked by default at / when sessionStorage is empty", () => {
    expect(isPeaksUnlocked()).toBe(false);
  });

  it("treats /picos as unlocked even before sessionStorage is written", () => {
    mockWin.location.pathname = "/picos";
    expect(isPeaksUnlocked()).toBe(true);
  });

  it("unlocks peaks in sessionStorage and dispatches change event", () => {
    const listener = vi.fn();
    mockWin.addEventListener(PEAKS_UNLOCKED_EVENT, listener);
    try {
      unlockPeaksForSession();
      expect(mockWin.sessionStorage.getItem(PEAKS_UNLOCKED_STORAGE_KEY)).toBe("true");
      expect(isPeaksUnlocked()).toBe(true);
      expect(listener).toHaveBeenCalledTimes(1);

      // Calling again should be idempotent
      unlockPeaksForSession();
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      mockWin.removeEventListener(PEAKS_UNLOCKED_EVENT, listener);
    }
  });

  it("passes enable_peaks metadata on signup based on session unlock state", () => {
    const content = fs.readFileSync(
      path.join(rootDir, "components/auth-dialog.tsx"),
      "utf-8"
    );
    expect(content).toContain("enable_peaks: enablePeaksOnSignup");
    expect(content).toContain("isPeaksUnlocked()");
  });

  it("sets enable_peaks default to false for new users in migration 039 without updating existing rows", () => {
    const sql = fs.readFileSync(
      path.join(rootDir, "supabase/migrations/039_default_enable_peaks_false.sql"),
      "utf-8"
    );
    expect(sql).toMatch(/ALTER COLUMN enable_peaks SET DEFAULT false/i);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.handle_new_user/i);
    expect(sql).toMatch(/raw_user_meta_data->>'enable_peaks'/i);
    expect(sql).not.toMatch(/UPDATE\s+public\.profiles/i);
  });
});
