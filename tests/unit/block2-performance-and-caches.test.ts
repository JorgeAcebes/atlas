import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { getPhotoDisplayUrl } from "@/lib/photo-client";
import { SIGNED_OUT_EVENT } from "@/lib/events";

const r2Mocks = vi.hoisted(() => ({
  sendMock: vi.fn(),
  isConfigured: true,
}));

const supabaseMocks = vi.hoisted(() => ({
  rpcMock: vi.fn(),
}));

vi.mock("@/lib/r2-storage", () => ({
  isR2Configured: () => r2Mocks.isConfigured,
  getSanitizedR2Credentials: () => ({
    accountId: "acc-test",
    accessKeyId: "key-test",
    secretAccessKey: "secret-test",
    bucket: "atlas-photos",
    publicUrl: "/api/photos/view",
  }),
  getR2Client: () => ({
    send: r2Mocks.sendMock,
  }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: supabaseMocks.rpcMock,
  },
}));

const rootDir = process.cwd();

function installEventTargetWindow() {
  const listeners = new Map<string, Set<(e: Event) => void>>();
  const localStore: Record<string, string> = {};

  (globalThis as any).window = {
    location: { origin: "https://atlas-log.vercel.app" },
    addEventListener(type: string, cb: (e: Event) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(cb);
    },
    removeEventListener(type: string, cb: (e: Event) => void) {
      listeners.get(type)?.delete(cb);
    },
    dispatchEvent(event: Event) {
      const set = listeners.get(event.type);
      if (set) {
        for (const cb of set) cb(event);
      }
      return true;
    },
  };

  (globalThis as any).localStorage = {
    getItem(key: string) {
      return Object.prototype.hasOwnProperty.call(localStore, key) ? localStore[key] : null;
    },
    setItem(key: string, value: string) {
      localStore[key] = value;
    },
    removeItem(key: string) {
      delete localStore[key];
    },
    clear() {
      for (const k of Object.keys(localStore)) delete localStore[k];
    },
  };

  return { localStore };
}

describe("Bloque 2 — Miniaturas proxy, carga perezosa, animaciones y cachés", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    r2Mocks.isConfigured = true;
    r2Mocks.sendMock.mockReset();
    supabaseMocks.rpcMock.mockReset();
    delete process.env.NEXT_PUBLIC_R2_CUSTOM_DOMAIN;
  });

  afterEach(() => {
    vi.useRealTimers();
    process.env = { ...originalEnv };
    delete (globalThis as any).window;
    delete (globalThis as any).localStorage;
  });

  it("getPhotoDisplayUrl appends whitelisted ?w= presets for proxy URLs, strips ?w= when omitted, and ignores custom domain/blob", () => {
    expect(getPhotoDisplayUrl("/api/photos/view/u1/peak/a.webp", null, { width: 160 })).toBe(
      "/api/photos/view/u1/peak/a.webp?w=160"
    );
    expect(getPhotoDisplayUrl(null, "u1/peak/a.webp", { width: 400 })).toBe(
      "/api/photos/view/u1/peak/a.webp?w=400"
    );
    expect(
      getPhotoDisplayUrl("/api/photos/view/u1/peak/a.webp?w=400", null, { width: 800 })
    ).toBe("/api/photos/view/u1/peak/a.webp?w=800");

    // Calling without options strips ?w= so PhotoLightbox / PhotoEditor always load full resolution
    expect(getPhotoDisplayUrl("/api/photos/view/u1/peak/a.webp?w=400")).toBe(
      "/api/photos/view/u1/peak/a.webp"
    );

    // blob: and data: never receive ?w=
    expect(getPhotoDisplayUrl("blob:https://atlas-log.vercel.app/123", null, { width: 160 })).toBe(
      "blob:https://atlas-log.vercel.app/123"
    );

    // Custom domain strips ?w= and routes directly
    process.env.NEXT_PUBLIC_R2_CUSTOM_DOMAIN = "https://cdn.atlas.example.com";
    expect(getPhotoDisplayUrl("/api/photos/view/u1/peak/a.webp?w=400", null, { width: 160 })).toBe(
      "https://cdn.atlas.example.com/u1/peak/a.webp"
    );
  });

  it("/api/photos/view serves Sharp-resized WebP thumbnails for ?w=160, ignores unsupported widths, and returns 304 on ETag match", async () => {
    const samplePng = await sharp({
      create: { width: 640, height: 480, channels: 3, background: { r: 36, g: 95, b: 82 } },
    })
      .png()
      .toBuffer();

    const makeR2Body = () => ({
      transformToByteArray: async () => new Uint8Array(samplePng),
      transformToWebStream: () =>
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(samplePng));
            controller.close();
          },
        }),
      destroy: vi.fn(),
    });

    r2Mocks.sendMock.mockImplementation(async () => ({
      ContentType: "image/png",
      ContentLength: samplePng.byteLength,
      ETag: '"r2-etag-abc"',
      Body: makeR2Body(),
    }));

    const { GET } = await import("@/app/api/photos/view/[...path]/route");

    // 1. Valid whitelisted width ?w=160 -> resized WebP + -w160 ETag
    const thumbRes = await GET(
      new Request("https://atlas-log.vercel.app/api/photos/view/u1/avatar.png?w=160"),
      { params: Promise.resolve({ path: ["u1", "avatar.png"] }) }
    );
    expect(thumbRes.status).toBe(200);
    expect(thumbRes.headers.get("Content-Type")).toBe("image/webp");
    expect(thumbRes.headers.get("CDN-Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(thumbRes.headers.get("ETag")).toBe('"r2-etag-abc-w160"');
    const resizedBuf = Buffer.from(await thumbRes.arrayBuffer());
    const meta = await sharp(resizedBuf).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.width).toBe(160);

    // 2. Conditional If-None-Match -> 304 Not Modified with empty body
    const notModifiedRes = await GET(
      new Request("https://atlas-log.vercel.app/api/photos/view/u1/avatar.png?w=160", {
        headers: { "If-None-Match": '"r2-etag-abc-w160"' },
      }),
      { params: Promise.resolve({ path: ["u1", "avatar.png"] }) }
    );
    expect(notModifiedRes.status).toBe(304);
    expect(notModifiedRes.headers.get("ETag")).toBe('"r2-etag-abc-w160"');

    // 3. Unsupported arbitrary ?w=999 -> ignored (prevents CPU DoS), returns original PNG
    const invalidWidthRes = await GET(
      new Request("https://atlas-log.vercel.app/api/photos/view/u1/avatar.png?w=999"),
      { params: Promise.resolve({ path: ["u1", "avatar.png"] }) }
    );
    expect(invalidWidthRes.status).toBe(200);
    expect(invalidWidthRes.headers.get("Content-Type")).toBe("image/png");
    expect(invalidWidthRes.headers.get("ETag")).toBe('"r2-etag-abc"');
  });

  it("AppTabsShell skips mounting SummitTracker and eager warming on non-main routes and layout drops world preload", () => {
    const shell = fs.readFileSync(path.join(rootDir, "components/app-tabs-shell.tsx"), "utf8");
    expect(shell).toContain("routeTab ? new Set([routeTab]) : new Set()");
    expect(shell).toContain("isConstrainedConnection()");
    expect(shell).toContain("if (typeof window === \"undefined\" || !isMainRoute || hasWarmedRef.current) return;");

    const layout = fs.readFileSync(path.join(rootDir, "app/layout.tsx"), "utf8");
    expect(layout).toContain('<link rel="prefetch" href="/world-countries.topo.json"');
    expect(layout).not.toContain('<link rel="preload" href="/world-countries.topo.json"');
  });

  it("ProgressiveFeedImg stops .photo-shimmer once loaded and CSS infinite animations respect prefers-reduced-motion", () => {
    const card = fs.readFileSync(path.join(rootDir, "components/feed/feed-item-card.tsx"), "utf8");
    expect(card).toMatch(/loaded\s*\?\s*containerClassName \|\| undefined\s*:\s*\["photo-shimmer"/);
    expect(card).not.toMatch(/className="photo-shimmer"/);

    for (const cssRel of [
      "styles/social-feed.css",
      "styles/maps.css",
      "styles/hero.css",
      "styles/modals.css",
      "styles/base.css",
      "styles/item-list.css",
    ]) {
      const css = fs.readFileSync(path.join(rootDir, cssRel), "utf8");
      expect(css).toContain("prefers-reduced-motion: reduce");
    }
  });

  it("SIGNED_OUT_EVENT cancels pending tracker cache writes, purges social/ranking caches, and deduplicates concurrent ranking RPCs", async () => {
    vi.resetModules();
    vi.useFakeTimers();
    const { localStore } = installEventTargetWindow();

    const trackerCache = await import("@/lib/tracker-cache");
    const socialCache = await import("@/lib/social-cache");
    const rankingMod = await import("@/hooks/use-ranking-data");

    // 1. Pending debounced localStorage write is cancelled on SIGNED_OUT_EVENT
    trackerCache.scheduleLocalCacheWrite("app_tracker_ascents_u1", [{ summit_id: "teide" }], 300);
    // 2. Social cache populated in memory
    socialCache.updateSocialCache("u1", (prev) => ({
      ...prev,
      connections: { u2: "accepted" },
      lastFetched: Date.now(),
    }));
    // 3. Dispatch SIGNED_OUT_EVENT and flush timers
    delete localStore["app_social_data_u1"];
    (globalThis as any).window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
    vi.advanceTimersByTime(500);

    expect(localStore["app_tracker_ascents_u1"]).toBeUndefined();
    expect(socialCache.getInitialSocialData("u1").connections).toEqual({});

    // 4. In-flight deduplication for concurrent prefetchRankingInBackground calls
    let resolveRpc!: (val: any) => void;
    supabaseMocks.rpcMock.mockImplementation(
      () =>
        new Promise((res) => {
          resolveRpc = res;
        })
    );

    const p1 = rankingMod.prefetchRankingInBackground("countries", "u1");
    const p2 = rankingMod.prefetchRankingInBackground("countries", "u2");
    expect(supabaseMocks.rpcMock).toHaveBeenCalledTimes(1);

    resolveRpc({
      data: [{ user_id: "u1", username: "jorge", avatar_url: null, ascents_count: 10 }],
      error: null,
    });
    await Promise.all([p1, p2]);

    // Calling again within TTL hits cache -> still 1 RPC call
    await rankingMod.prefetchRankingInBackground("countries", "u1");
    expect(supabaseMocks.rpcMock).toHaveBeenCalledTimes(1);

    // Sign out clears ranking cache so subsequent fetch hits RPC once more
    (globalThis as any).window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
    supabaseMocks.rpcMock.mockResolvedValueOnce({
      data: [{ user_id: "u1", username: "jorge", avatar_url: null, ascents_count: 11 }],
      error: null,
    });
    await rankingMod.prefetchRankingInBackground("countries", "u1");
    expect(supabaseMocks.rpcMock).toHaveBeenCalledTimes(2);
  });
});
