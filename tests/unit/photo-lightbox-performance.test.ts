import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import {
  clearPreloadedImageMemory,
  getCachedLightboxUrl,
  isImagePreloaded,
  markImageDecoded,
  preloadLightboxNeighbors,
  preloadLightboxPhoto,
} from "@/lib/image-preloader";

const rootDir = process.cwd();
const readFile = (relPath: string) => fs.readFileSync(path.join(rootDir, relPath), "utf-8");

describe("Lightbox photo preloader & private RAM cache", () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    clearPreloadedImageMemory();

    // Minimal browser-like Image mock that fires onload immediately
    class MockImage {
      decoding = "auto";
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = "";
      decode() {
        return Promise.resolve();
      }
      set src(val: string) {
        this._src = val;
        queueMicrotask(() => this.onload?.());
      }
      get src() {
        return this._src;
      }
    }

    (globalThis as any).window = {
      ...(typeof originalWindow === "object" && originalWindow ? originalWindow : {}),
      Image: MockImage,
      location: { origin: "https://atlas-log.vercel.app" },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
  });

  afterEach(() => {
    clearPreloadedImageMemory();
    if (originalWindow === undefined) {
      delete (globalThis as any).window;
    } else {
      (globalThis as any).window = originalWindow;
    }
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    vi.restoreAllMocks();
  });

  it("markImageDecoded marks URLs as decoded and getCachedLightboxUrl falls back to original", () => {
    const url = "/api/photos/view/u1/peak/test.webp";
    expect(isImagePreloaded(url)).toBe(false);
    expect(getCachedLightboxUrl(url)).toBe(url);

    markImageDecoded(url);
    expect(isImagePreloaded(url)).toBe(true);
    expect(getCachedLightboxUrl(url)).toBe(url);
  });

  it("caches private (no-store) /api/photos/view/ photos as ObjectURLs and revokes them on clear", async () => {
    const url = "/api/photos/view/private-user/peak/1.webp";
    const fakeBlobUrl = "blob:https://atlas-log.vercel.app/private-1";

    const createSpy = vi.fn(() => fakeBlobUrl);
    const revokeSpy = vi.fn();
    URL.createObjectURL = createSpy;
    URL.revokeObjectURL = revokeSpy;

    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(new Blob(["img-bytes"], { type: "image/webp" }), {
        status: 200,
        headers: { "Cache-Control": "private, no-store" },
      })
    );
    globalThis.fetch = fetchSpy;

    const resolved1 = await preloadLightboxPhoto(url);
    expect(resolved1).toBe(fakeBlobUrl);
    expect(getCachedLightboxUrl(url)).toBe(fakeBlobUrl);
    expect(isImagePreloaded(url)).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(createSpy).toHaveBeenCalledTimes(1);

    // Second call returns cached ObjectURL immediately without re-fetching
    const resolved2 = await preloadLightboxPhoto(url);
    expect(resolved2).toBe(fakeBlobUrl);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Clearing memory revokes the ObjectURL and resets caches
    clearPreloadedImageMemory();
    expect(revokeSpy).toHaveBeenCalledWith(fakeBlobUrl);
    expect(getCachedLightboxUrl(url)).toBe(url);
    expect(isImagePreloaded(url)).toBe(false);
  });

  it("keeps public cacheable photos as normal URLs without ObjectURL allocation", async () => {
    const url = "/api/photos/view/public-user/peak/1.webp";
    const createSpy = vi.fn(() => "blob:should-not-happen");
    URL.createObjectURL = createSpy;

    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(new Blob(["img-bytes"], { type: "image/webp" }), {
        status: 200,
        headers: { "Cache-Control": "public, max-age=300, stale-while-revalidate=600" },
      })
    );

    const resolved = await preloadLightboxPhoto(url);
    expect(resolved).toBe(url);
    expect(createSpy).not.toHaveBeenCalled();
    expect(isImagePreloaded(url)).toBe(true);
  });

  it("preloadLightboxNeighbors preloads current, +1, -1, +2, and -2", async () => {
    const urls = [0, 1, 2, 3, 4, 5].map((i) => `https://cdn.example.com/photo-${i}.webp`);
    preloadLightboxNeighbors(urls, 2);

    // Wait for immediate batch and queued secondary batch microtasks
    await new Promise((r) => setTimeout(r, 25));

    expect(isImagePreloaded(urls[2])).toBe(true);
    expect(isImagePreloaded(urls[3])).toBe(true);
    expect(isImagePreloaded(urls[1])).toBe(true);
    expect(isImagePreloaded(urls[4])).toBe(true);
    expect(isImagePreloaded(urls[0])).toBe(true);
    expect(isImagePreloaded(urls[5])).toBe(false);
  });
});

describe("PhotoLightbox instant UX & gallery warmup contracts", () => {
  it("PhotoLightbox implements neighbor preloading, ?w=400 placeholder, and 3-slide swipe carousel", () => {
    const lightbox = readFile("components/photo-lightbox.tsx");
    expect(lightbox).toContain("preloadLightboxNeighbors");
    expect(lightbox).toContain("getCachedLightboxUrl");
    expect(lightbox).toContain("isImagePreloaded");
    expect(lightbox).toContain("markImageDecoded");
    expect(lightbox).toContain("{ width: 400 }");
    expect(lightbox).toContain("lightbox-image--placeholder");
    expect(lightbox).toContain("lightbox-carousel-track");
    expect(lightbox).toContain("lightbox-slide");
    expect(lightbox).toContain("[-1, 0, 1].map");
    expect(lightbox).toContain("fetchPriority={isCurrent ? \"high\" : \"low\"}");

    // Preserve core invariants
    expect(lightbox).toContain('background: "#000000"');
    expect(lightbox).toContain("lightbox-caption user-written-text");
    expect(lightbox).toContain('target.tagName === "TEXTAREA"');
    expect(lightbox).toContain("getTopmostActiveDialog(document)");
    expect(lightbox).toContain("topmost !== lightboxContainerRef.current");
  });

  it("media-viewer.css styles carousel track/slides/placeholder without fadePhoto flicker", () => {
    const css = readFile("styles/media-viewer.css");
    expect(css).toContain(".lightbox-carousel-track");
    expect(css).toContain(".lightbox-slide");
    expect(css).toContain(".lightbox-backdrop img.lightbox-image--placeholder");
    expect(css).not.toContain("animation: fadePhoto");
  });

  it("Gallery and record grids warm up full-res photos on hover/touch", () => {
    const gallery = readFile("components/stats/stats-gallery-modal.tsx");
    const recordGrid = readFile("components/tracker/experience-record-card.tsx");

    expect(gallery).toContain("preloadLightboxPhoto");
    expect(gallery).toContain("onMouseEnter");
    expect(gallery).toContain("onTouchStart");

    expect(recordGrid).toContain("preloadLightboxPhoto");
    expect(recordGrid).toContain("onMouseEnter");
    expect(recordGrid).toContain("!isSelectionMode && !isUploading");
  });
});
