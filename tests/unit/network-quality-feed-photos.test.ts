import { describe, it, expect, vi, afterEach } from "vitest";
import {
  getFeedPhotoWidth,
  getNetworkQualityTier,
  isDataSaverEnabled,
  subscribeNetworkQualityChange,
} from "@/lib/network-quality";
import { readFile } from "@/tests/utils/source-reader";

describe("Network quality adaptive feed photo resolution", () => {
  const originalNavigator = globalThis.navigator;

  function mockConnection(conn: Record<string, unknown> | undefined) {
    Object.defineProperty(globalThis, "navigator", {
      value: conn === undefined ? {} : { connection: conn },
      configurable: true,
    });
  }

  afterEach(() => {
    Object.defineProperty(globalThis, "navigator", {
      value: originalNavigator,
      configurable: true,
    });
    vi.restoreAllMocks();
  });

  it("defaults to high quality and data-saver false when navigator.connection is missing", () => {
    mockConnection(undefined);
    expect(isDataSaverEnabled()).toBe(false);
    expect(getNetworkQualityTier()).toBe("high");
    expect(getFeedPhotoWidth(1)).toBeUndefined();
    expect(getFeedPhotoWidth(4)).toBeUndefined();
  });

  it("classifies saveData, 2g, slow-2g, low downlink, and high rtt as low", () => {
    mockConnection({ saveData: true, effectiveType: "4g", downlink: 10, rtt: 40 });
    expect(isDataSaverEnabled()).toBe(true);
    expect(getNetworkQualityTier()).toBe("low");

    mockConnection({ saveData: false, effectiveType: "2g" });
    expect(isDataSaverEnabled()).toBe(true);
    expect(getNetworkQualityTier()).toBe("low");

    mockConnection({ saveData: false, effectiveType: "slow-2g" });
    expect(isDataSaverEnabled()).toBe(true);
    expect(getNetworkQualityTier()).toBe("low");

    mockConnection({ saveData: false, effectiveType: "4g", downlink: 1.2, rtt: 80 });
    expect(isDataSaverEnabled()).toBe(false);
    expect(getNetworkQualityTier()).toBe("low");

    mockConnection({ saveData: false, effectiveType: "4g", downlink: 10, rtt: 450 });
    expect(getNetworkQualityTier()).toBe("low");
  });

  it("classifies 3g, medium downlink, and medium rtt as medium", () => {
    mockConnection({ saveData: false, effectiveType: "3g", downlink: 2.5, rtt: 150 });
    expect(getNetworkQualityTier()).toBe("medium");

    mockConnection({ saveData: false, effectiveType: "4g", downlink: 3.0, rtt: 80 });
    expect(getNetworkQualityTier()).toBe("medium");

    mockConnection({ saveData: false, effectiveType: "4g", downlink: 10, rtt: 220 });
    expect(getNetworkQualityTier()).toBe("medium");
  });

  it("classifies fast 4g links as high", () => {
    mockConnection({ saveData: false, effectiveType: "4g", downlink: 10, rtt: 50 });
    expect(getNetworkQualityTier()).toBe("high");
  });

  it("does not downgrade to low when downlink/rtt are zero (offline/unknown metrics)", () => {
    mockConnection({ saveData: false, effectiveType: "4g", downlink: 0, rtt: 0 });
    expect(getNetworkQualityTier()).toBe("high");
  });

  it("maps photoCount and tier to expected widths", () => {
    expect(getFeedPhotoWidth(1, "high")).toBeUndefined();
    expect(getFeedPhotoWidth(4, "high")).toBeUndefined();

    expect(getFeedPhotoWidth(1, "medium")).toBeUndefined();
    expect(getFeedPhotoWidth(4, "medium")).toBe(800);

    expect(getFeedPhotoWidth(1, "low")).toBe(800);
    expect(getFeedPhotoWidth(4, "low")).toBe(400);
  });

  it("subscribes to navigator.connection change events and unsubscribes cleanly", () => {
    const listeners = new Set<() => void>();
    const conn: Record<string, unknown> = {
      saveData: false,
      effectiveType: "4g",
      downlink: 10,
      rtt: 40,
      addEventListener: vi.fn((type: string, fn: () => void) => {
        if (type === "change") listeners.add(fn);
      }),
      removeEventListener: vi.fn((type: string, fn: () => void) => {
        if (type === "change") listeners.delete(fn);
      }),
    };
    mockConnection(conn);

    const onChange = vi.fn();
    const unsubscribe = subscribeNetworkQualityChange(onChange);

    conn.effectiveType = "3g";
    listeners.forEach((fn) => fn());
    expect(onChange).toHaveBeenCalledWith("medium");

    unsubscribe();
    expect(conn.removeEventListener).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
  });

  it("verifies feed, fetcher, card warmup, and lightbox placeholder contracts", () => {
    const card = readFile("components/feed/feed-item-card.tsx");
    const feedTab = readFile("components/feed-tab.tsx");
    const fetcher = readFile("lib/feed-fetcher.ts");
    const lightbox = readFile("components/photo-lightbox.tsx");
    const preloader = readFile("lib/image-preloader.ts");
    const hook = readFile("hooks/use-network-quality.ts");

    expect(hook).toContain("useSyncExternalStore");
    expect(hook).toContain("unsubscribeShared");

    expect(card).toContain("useNetworkQuality");
    expect(card).toContain("getFeedPhotoWidth");
    expect(card).toContain("preloadLightboxPhoto");
    expect(card).toContain("markImageDecoded(src)");
    expect(card).toContain("isImagePreloaded(fullUrl)");
    expect(card).toContain("isImagePreloaded(url800)");
    expect(card).toContain("onMouseEnter");
    expect(card).toContain("onTouchStart");

    expect(feedTab).toContain("getFeedPhotoWidth");
    expect(fetcher).toContain("getFeedPhotoWidth");

    expect(lightbox).toContain("rawThumb800");
    expect(lightbox).toContain("isImagePreloaded(rawThumb800)");
    expect(lightbox).toContain("{ width: 400 }");

    expect(preloader).toContain('ATLAS_PHOTOS_CACHE_NAME = "atlas-photos-v18"');
    expect(preloader).toContain('from "@/lib/network-quality"');
  });
});
