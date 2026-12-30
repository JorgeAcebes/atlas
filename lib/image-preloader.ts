"use client";

import { SIGNED_OUT_EVENT } from "@/lib/events";

export const ATLAS_PHOTOS_CACHE_NAME = "atlas-photos-v17";

const preloadedImageUrls = new Set<string>();
const decodedImageUrls = new Set<string>();
const retainedImages = new Map<string, HTMLImageElement>();
const objectUrlCache = new Map<string, string>();
const inFlightLightboxPreloads = new Map<string, Promise<string>>();
const MAX_RETAINED_IMAGES = 60;
const MAX_OBJECT_URLS = 30;

export function clearPreloadedImageMemory(): void {
  if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
    for (const objUrl of objectUrlCache.values()) {
      try {
        URL.revokeObjectURL(objUrl);
      } catch {
        /* ignore revoke failures */
      }
    }
  }
  objectUrlCache.clear();
  inFlightLightboxPreloads.clear();
  preloadedImageUrls.clear();
  decodedImageUrls.clear();
  retainedImages.clear();
}

export function markImageDecoded(url: string): void {
  if (!url) return;
  preloadedImageUrls.add(url);
  decodedImageUrls.add(url);
}

function storeObjectUrl(sourceUrl: string, objUrl: string): void {
  const existing = objectUrlCache.get(sourceUrl);
  if (existing && existing !== objUrl) {
    if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      try {
        URL.revokeObjectURL(existing);
      } catch {
        /* ignore revoke failures */
      }
    }
    objectUrlCache.delete(sourceUrl);
  } else if (existing === objUrl) {
    objectUrlCache.delete(sourceUrl);
  }

  while (objectUrlCache.size >= MAX_OBJECT_URLS) {
    const oldestKey = objectUrlCache.keys().next().value;
    if (!oldestKey) break;
    const oldestUrl = objectUrlCache.get(oldestKey);
    objectUrlCache.delete(oldestKey);
    if (oldestUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      try {
        URL.revokeObjectURL(oldestUrl);
      } catch {
        /* ignore revoke failures */
      }
    }
  }

  objectUrlCache.set(sourceUrl, objUrl);
}

/**
 * Returns the cached in-memory ObjectURL for private (no-store) photos when available,
 * refreshing its LRU position, or falls back to the original URL.
 */
export function getCachedLightboxUrl(url: string): string {
  if (!url) return "";
  const cached = objectUrlCache.get(url);
  if (!cached) return url;
  objectUrlCache.delete(url);
  objectUrlCache.set(url, cached);
  return cached;
}

function isDataSaverEnabled(): boolean {
  if (typeof navigator === "undefined") return false;
  const conn = (navigator as unknown as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (!conn) return false;
  return Boolean(conn.saveData) || conn.effectiveType === "slow-2g" || conn.effectiveType === "2g";
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener(SIGNED_OUT_EVENT, clearPreloadedImageMemory);
}

function retainDecodedImage(url: string, img: HTMLImageElement): void {
  decodedImageUrls.add(url);
  if (retainedImages.has(url)) return;
  if (retainedImages.size >= MAX_RETAINED_IMAGES) {
    const oldestKey = retainedImages.keys().next().value;
    if (oldestKey) retainedImages.delete(oldestKey);
  }
  retainedImages.set(url, img);
}

export function isImagePreloaded(url: string): boolean {
  return Boolean(url && decodedImageUrls.has(url));
}

export interface PreloadImagesOptions {
  maxConcurrent?: number;
  maxCount?: number;
  immediate?: boolean;
}

/**
 * Preloads and decodes a single image URL at most once per session without blocking rendering.
 */
export function preloadImage(url: string): Promise<void> {
  if (typeof window === "undefined" || !url) return Promise.resolve();
  if (preloadedImageUrls.has(url)) return Promise.resolve();
  preloadedImageUrls.add(url);

  return new Promise<void>((resolve) => {
    const img = new window.Image();
    img.decoding = "async";
    img.onload = () => {
      if (typeof img.decode === "function") {
        img.decode().catch(() => {}).finally(() => {
          retainDecodedImage(url, img);
          resolve();
        });
      } else {
        retainDecodedImage(url, img);
        resolve();
      }
    };
    img.onerror = () => resolve();
    img.src = url;
  });
}

/**
 * Writes a newly uploaded Blob directly into the Service Worker photo cache
 * so the client renders it instantaneously without re-downloading it from R2/Vercel.
 */
export async function seedPhotoServiceWorkerCache(url: string, blob: Blob): Promise<void> {
  if (typeof window === "undefined" || !url || !blob) return;
  preloadedImageUrls.add(url);
  if (typeof caches === "undefined") return;
  try {
    const cache = await caches.open(ATLAS_PHOTOS_CACHE_NAME);
    const absoluteUrl = new URL(url, window.location.origin).toString();
    const response = new Response(blob, {
      status: 200,
      statusText: "OK",
      headers: {
        "Content-Type": blob.type || "image/webp",
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
    await cache.put(absoluteUrl, response);
  } catch {
    /* ignore CacheStorage failures (private browsing / quota) */
  }
}

/**
 * Throttled idle image preloader: limits total count and max concurrent requests
 * so photo galleries and feeds never saturate /api/photos/view/* or browser sockets.
 */
export function preloadImages(
  urls: Array<string | null | undefined>,
  options: PreloadImagesOptions = {}
): void {
  if (typeof window === "undefined") return;
  if (!options.immediate && isDataSaverEnabled()) return;
  const maxConcurrent = Math.max(1, options.maxConcurrent ?? 3);
  const maxCount = Math.max(1, options.maxCount ?? 12);

  const queue: string[] = [];
  for (const raw of urls) {
    if (!raw || typeof raw !== "string") continue;
    if (preloadedImageUrls.has(raw) || queue.includes(raw)) continue;
    queue.push(raw);
    if (queue.length >= maxCount) break;
  }

  if (queue.length === 0) return;

  const startQueue = () => {
    let cursor = 0;
    const runNext = () => {
      if (cursor >= queue.length) return;
      const nextUrl = queue[cursor++];
      preloadImage(nextUrl).finally(runNext);
    };

    const workers = Math.min(maxConcurrent, queue.length);
    for (let i = 0; i < workers; i++) {
      runNext();
    }
  };

  if (options.immediate) {
    startQueue();
    return;
  }

  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(startQueue, { timeout: 1200 });
  } else {
    setTimeout(startQueue, 50);
  }
}

/**
 * Preloads and decodes a full-resolution lightbox photo.
 * For same-origin `/api/photos/view/` responses marked `Cache-Control: no-store`
 * (private profiles), caches a bounded in-memory ObjectURL so swiping back/forward
 * is instantaneous without re-downloading.
 */
export function preloadLightboxPhoto(url: string): Promise<string> {
  if (typeof window === "undefined" || !url) return Promise.resolve("");

  const cachedObjUrl = objectUrlCache.get(url);
  if (cachedObjUrl) {
    objectUrlCache.delete(url);
    objectUrlCache.set(url, cachedObjUrl);
    return Promise.resolve(cachedObjUrl);
  }

  if (decodedImageUrls.has(url)) {
    return Promise.resolve(url);
  }

  const existingPromise = inFlightLightboxPreloads.get(url);
  if (existingPromise) return existingPromise;

  const task = (async (): Promise<string> => {
    const canFetchPrivateBlob =
      url.startsWith("/api/photos/view/") &&
      typeof fetch === "function" &&
      typeof URL !== "undefined" &&
      typeof URL.createObjectURL === "function";

    if (canFetchPrivateBlob) {
      try {
        const res = await fetch(url, { credentials: "same-origin" });
        if (!res.ok) {
          await preloadImage(url);
          return url;
        }
        const cacheControl = (res.headers.get("cache-control") || "").toLowerCase();
        if (cacheControl.includes("no-store")) {
          const blob = await res.blob();
          const objUrl = URL.createObjectURL(blob);
          storeObjectUrl(url, objUrl);
          await preloadImage(objUrl);
          markImageDecoded(url);
          return objUrl;
        }
        await preloadImage(url);
        return url;
      } catch {
        await preloadImage(url);
        return url;
      }
    }

    await preloadImage(url);
    return url;
  })().finally(() => {
    inFlightLightboxPreloads.delete(url);
  });

  inFlightLightboxPreloads.set(url, task);
  return task;
}

/**
 * Prioritized adjacent-slide preloader for PhotoLightbox.
 * Always preloads current, +1, and -1 immediately; queues +2 and -2 when not in data-saver mode.
 */
export function preloadLightboxNeighbors(
  urls: Array<string | null | undefined>,
  currentIndex: number
): void {
  if (typeof window === "undefined" || !Array.isArray(urls) || urls.length === 0) return;

  const immediateIndices = [currentIndex, currentIndex + 1, currentIndex - 1];
  const secondaryIndices = isDataSaverEnabled() ? [] : [currentIndex + 2, currentIndex - 2];

  const seen = new Set<string>();
  const pickValidUrl = (idx: number): string | null => {
    if (idx < 0 || idx >= urls.length) return null;
    const raw = urls[idx];
    if (!raw || typeof raw !== "string" || seen.has(raw)) return null;
    seen.add(raw);
    return raw;
  };

  const immediateUrls: string[] = [];
  for (const idx of immediateIndices) {
    const u = pickValidUrl(idx);
    if (u) immediateUrls.push(u);
  }

  const secondaryUrls: string[] = [];
  for (const idx of secondaryIndices) {
    const u = pickValidUrl(idx);
    if (u) secondaryUrls.push(u);
  }

  const startSecondary = () => {
    if (secondaryUrls.length === 0) return;
    let cursor = 0;
    const maxConcurrent = 3;
    const runNext = () => {
      if (cursor >= secondaryUrls.length) return;
      const nextUrl = secondaryUrls[cursor++];
      preloadLightboxPhoto(nextUrl).finally(runNext);
    };
    const workers = Math.min(maxConcurrent, secondaryUrls.length);
    for (let i = 0; i < workers; i++) {
      runNext();
    }
  };

  if (immediateUrls.length === 0) {
    startSecondary();
    return;
  }

  Promise.allSettled(immediateUrls.map((u) => preloadLightboxPhoto(u))).finally(() => {
    startSecondary();
  });
}
