"use client";

import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { AlertCircle } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { compareFeedRecords, areFeedItemsConnected } from "@/lib/feed-sort";
import { fetchCombinedFeed } from "@/lib/feed-fetcher";
import { filterFeedItems } from "@/lib/feed-filter";
import { preloadImages } from "@/lib/image-preloader";
import { getFeedPhotoWidth } from "@/lib/network-quality";
import { getPhotoDisplayUrl } from "@/lib/photo-client";
import { SIGNED_OUT_EVENT } from "@/lib/events";
import { usePeaksUnlocked } from "@/hooks/use-peaks-unlocked";
import { useAuth } from "./auth-context";
import { FeedItemCard } from "./feed/feed-item-card";
import { AtlasLoader } from "./shared/atlas-loader";
import { OfflineState } from "./shared/offline-state";
import { isNetworkError } from "@/lib/offline-utils";

export { compareFeedRecords, areFeedItemsConnected };

const PAGE_SIZE = 20;
const FEED_CACHE_TTL = 60 * 1000;
const FEED_PREFETCH_EVENT = "atlas:feed-prefetched";
const FEED_PREFETCH_DONE_EVENT = "atlas:feed-prefetch-done";

let globalCachedFeedItems: any[] | null = null;
let globalFeedLastFetched = 0;
let inFlightFeedPromise: Promise<{ items: any[]; error: string | null; preloadUrls: string[] }> | null = null;
let globalCachedFollowingFeedItems: any[] | null = null;
let globalCachedFollowingKey = "";
let globalFollowingFeedLastFetched = 0;

export function clearFeedMemoryCache(): void {
  globalCachedFeedItems = null;
  globalFeedLastFetched = 0;
  inFlightFeedPromise = null;
  globalCachedFollowingFeedItems = null;
  globalCachedFollowingKey = "";
  globalFollowingFeedLastFetched = 0;
  if (typeof window !== "undefined") {
    try {
      sessionStorage.removeItem("app_cached_feed_items");
    } catch {
      /* ignore */
    }
  }
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener(SIGNED_OUT_EVENT, clearFeedMemoryCache);
}

function getStoredFeedItems(): any[] | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem("app_cached_feed_items");
    if (raw) return JSON.parse(raw);
  } catch {
    /* ignore */
  }
  return null;
}

function collectFeedItemMediaUrls(items: any[]): string[] {
  const urls: string[] = [];
  for (const item of items) {
    const avatarUrl = item?.profiles?.avatar_url
      ? getPhotoDisplayUrl(item.profiles.avatar_url, null, { width: 160 })
      : "";
    if (avatarUrl) urls.push(avatarUrl);

    if (Array.isArray(item?.photos)) {
      const thumbWidth = getFeedPhotoWidth(item.photos.length);
      for (const photo of item.photos.slice(0, 4)) {
        const photoUrl = getPhotoDisplayUrl(
          photo?.public_url,
          photo?.storage_path,
          thumbWidth ? { width: thumbWidth } : undefined
        );
        if (photoUrl) urls.push(photoUrl);
      }
    }
  }
  return urls;
}

function collectPriorityFeedMediaUrls(
  items: any[],
  mode: "countries" | "peaks" = "countries",
  experiencesMode = false
): string[] {
  const prioritized = filterFeedItems({
    feedItems: items,
    enablePeaks: true,
    enableCountries: true,
    enableExperiences: true,
    mode,
    experiencesMode,
    searchQuery: "",
    followingOnly: false,
    followingUserIdsSet: new Set<string>(),
  });
  const priorityUrls = collectFeedItemMediaUrls(prioritized.slice(0, 8));
  const fallbackUrls = collectFeedItemMediaUrls(items.slice(0, 10));
  return Array.from(new Set([...priorityUrls, ...fallbackUrls]));
}

/**
 * Warms global feed cache + initial thumbnails on browser idle before the user visits Social.
 */
export async function prefetchFeedInBackground(opts?: {
  mode?: "countries" | "peaks";
  experiencesMode?: boolean;
}): Promise<void> {
  if (typeof window === "undefined" || !supabase || inFlightFeedPromise) return;
  const targetMode = opts?.mode ?? "countries";
  const targetExp = Boolean(opts?.experiencesMode);
  const now = Date.now();
  if (
    globalCachedFeedItems &&
    globalCachedFeedItems.length > 0 &&
    now - globalFeedLastFetched < FEED_CACHE_TTL
  ) {
    const urls = collectPriorityFeedMediaUrls(globalCachedFeedItems, targetMode, targetExp);
    if (urls.length > 0) {
      preloadImages(urls, { maxConcurrent: 2, maxCount: 12 });
    }
    return;
  }

  const reqPromise = fetchCombinedFeed(200);
  inFlightFeedPromise = reqPromise;
  try {
    const result = await reqPromise;
    if (result.error) return;
    globalCachedFeedItems = result.items;
    globalFeedLastFetched = Date.now();
    try {
      sessionStorage.setItem(
        "app_cached_feed_items",
        JSON.stringify(result.items.slice(0, 50))
      );
    } catch {
      /* ignore */
    }
    const priorityUrls = collectPriorityFeedMediaUrls(result.items, targetMode, targetExp);
    const urlsToWarm = priorityUrls.length > 0 ? priorityUrls : result.preloadUrls;
    preloadImages(urlsToWarm, { maxConcurrent: 2, maxCount: 12 });
    window.dispatchEvent(new CustomEvent(FEED_PREFETCH_EVENT));
  } catch {
    /* ignore background prefetch errors */
  } finally {
    if (inFlightFeedPromise === reqPromise) {
      inFlightFeedPromise = null;
    }
    window.dispatchEvent(new CustomEvent(FEED_PREFETCH_DONE_EVENT));
  }
}

export function FeedTab({
  session,
  isActive = true,
  onAuthRequired,
  mode = "countries",
  experiencesMode = false,
  searchQuery = "",
  onClearSearch,
  followingOnly = false,
  followingUserIds = [],
  onDisableFollowingOnly,
}: {
  session: Session | null;
  isActive?: boolean;
  onAuthRequired?: () => void;
  mode?: "countries" | "peaks";
  experiencesMode?: boolean;
  searchQuery?: string;
  onClearSearch?: () => void;
  followingOnly?: boolean;
  followingUserIds?: string[];
  onDisableFollowingOnly?: () => void;
}) {
  const { profile: myProfile } = useAuth();
  const peaksUnlocked = usePeaksUnlocked();
  const enablePeaks = myProfile ? myProfile.enable_peaks !== false : peaksUnlocked;
  const enableCountries = !myProfile || myProfile.enable_countries !== false;
  const enableExperiences = enableCountries && (!myProfile || myProfile.enable_experiences !== false);

  const [feedItems, setFeedItems] = useState<any[]>(
    () => globalCachedFeedItems || getStoredFeedItems() || []
  );
  const [followingFeedItems, setFollowingFeedItems] = useState<any[] | null>(
    () => globalCachedFollowingFeedItems
  );
  const [followingLoading, setFollowingLoading] = useState(false);
  const [followingError, setFollowingError] = useState<string | null>(null);
  const [loading, setLoading] = useState(
    () =>
      (!globalCachedFeedItems && !getStoredFeedItems()) ||
      (globalCachedFeedItems ? globalCachedFeedItems.length === 0 : false)
  );
  const [feedError, setFeedError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;

  const deferredSearchQuery = useDeferredValue(searchQuery);
  const listContainerRef = useRef<HTMLDivElement | null>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setVisibleLimit(PAGE_SIZE);
  }, [mode, experiencesMode, followingOnly, deferredSearchQuery]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handlePrefetched = () => {
      if (globalCachedFeedItems && globalCachedFeedItems.length > 0) {
        setFeedItems(globalCachedFeedItems);
        setFeedError(null);
      }
      setLoading(false);
    };
    const handleSignedOut = () => {
      globalCachedFeedItems = null;
      globalFeedLastFetched = 0;
      inFlightFeedPromise = null;
      globalCachedFollowingFeedItems = null;
      globalCachedFollowingKey = "";
      globalFollowingFeedLastFetched = 0;
      setFeedItems([]);
      setFeedError(null);
      setFollowingFeedItems(null);
      setFollowingError(null);
      setFollowingLoading(false);
      setVisibleLimit(PAGE_SIZE);
      try {
        sessionStorage.removeItem("app_cached_feed_items");
      } catch {
        /* ignore */
      }
      if (isActiveRef.current) {
        setRetryNonce((n) => n + 1);
      }
    };
    window.addEventListener(FEED_PREFETCH_EVENT, handlePrefetched);
    window.addEventListener(FEED_PREFETCH_DONE_EVENT, handlePrefetched);
    window.addEventListener(SIGNED_OUT_EVENT, handleSignedOut);
    return () => {
      window.removeEventListener(FEED_PREFETCH_EVENT, handlePrefetched);
      window.removeEventListener(FEED_PREFETCH_DONE_EVENT, handlePrefetched);
      window.removeEventListener(SIGNED_OUT_EVENT, handleSignedOut);
    };
  }, []);

  useEffect(() => {
    let ignore = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    async function loadFeed(isBackground = false) {
      if (!supabase) return;
      const now = Date.now();
      if (
        globalCachedFeedItems &&
        globalCachedFeedItems.length > 0 &&
        now - globalFeedLastFetched < FEED_CACHE_TTL
      ) {
        setFeedItems(globalCachedFeedItems);
        setLoading(false);
        return;
      }

      if (inFlightFeedPromise) {
        if (globalCachedFeedItems && globalCachedFeedItems.length > 0) {
          setFeedItems(globalCachedFeedItems);
          setLoading(false);
        }
        try {
          const result = await inFlightFeedPromise;
          if (!ignore) {
            if (result.error && (!globalCachedFeedItems || globalCachedFeedItems.length === 0)) {
              setFeedError(result.error);
            } else if (globalCachedFeedItems) {
              setFeedError(null);
              setFeedItems(globalCachedFeedItems);
            }
            setLoading(false);
          }
        } catch {
          if (!ignore) setLoading(false);
        }
        return;
      }

      if (!isBackground && (!globalCachedFeedItems || globalCachedFeedItems.length === 0)) {
        const stored = getStoredFeedItems();
        if (!stored || stored.length === 0) {
          setLoading(true);
        }
      }

      const reqPromise = fetchCombinedFeed(200);
      inFlightFeedPromise = reqPromise;
      try {
        const result = await reqPromise;
        if (result.error) {
          console.error("Error fetching feed:", result.error);
          if (!ignore && (!globalCachedFeedItems || globalCachedFeedItems.length === 0)) {
            setFeedError(result.error);
          }
          if (!ignore) setLoading(false);
          return;
        }

        globalCachedFeedItems = result.items;
        globalFeedLastFetched = Date.now();
        if (typeof window !== "undefined") {
          try {
            sessionStorage.setItem(
              "app_cached_feed_items",
              JSON.stringify(result.items.slice(0, 50))
            );
          } catch {
            /* ignore */
          }
          preloadImages(result.preloadUrls, { maxConcurrent: 3, maxCount: 9 });
        }

        if (!ignore) {
          setFeedError(null);
          setFeedItems(result.items);
          setLoading(false);
        }
      } finally {
        if (inFlightFeedPromise === reqPromise) {
          inFlightFeedPromise = null;
        }
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent(FEED_PREFETCH_DONE_EVENT));
        }
      }
    }

    if (isActive) {
      loadFeed(false);
    } else {
      timer = setTimeout(() => {
        if (!ignore) loadFeed(true);
      }, 1100);
    }

    return () => {
      ignore = true;
      if (timer) clearTimeout(timer);
    };
  }, [isActive, retryNonce]);

  const followingKey = useMemo(
    () => `${session?.user?.id || ""}:${[...(followingUserIds || [])].sort().join(",")}`,
    [session?.user?.id, followingUserIds]
  );

  useEffect(() => {
    if (!isActive || !followingOnly) {
      setFollowingLoading(false);
      setFollowingError(null);
      return;
    }
    if (!followingUserIds || followingUserIds.length === 0) {
      setFollowingFeedItems([]);
      setFollowingError(null);
      setFollowingLoading(false);
      return;
    }

    const now = Date.now();
    if (
      globalCachedFollowingFeedItems &&
      globalCachedFollowingKey === followingKey &&
      now - globalFollowingFeedLastFetched < FEED_CACHE_TTL
    ) {
      setFollowingFeedItems(globalCachedFollowingFeedItems);
      setFollowingError(null);
      setFollowingLoading(false);
      return;
    }

    let cancelled = false;
    setFollowingLoading(true);
    setFollowingError(null);
    fetchCombinedFeed(120, { userIds: followingUserIds })
      .then((result) => {
        if (cancelled) return;
        if (result.error) {
          setFollowingError(result.error);
          return;
        }
        globalCachedFollowingFeedItems = result.items;
        globalCachedFollowingKey = followingKey;
        globalFollowingFeedLastFetched = Date.now();
        setFollowingError(null);
        setFollowingFeedItems(result.items);
        if (typeof window !== "undefined") {
          preloadImages(result.preloadUrls, { maxConcurrent: 3, maxCount: 9 });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setFollowingError(err instanceof Error ? err.message : "No se pudo cargar el feed.");
        }
      })
      .finally(() => {
        if (!cancelled) setFollowingLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isActive, followingOnly, followingKey, followingUserIds, retryNonce]);

  const followingUserIdsSet = useMemo(
    () => new Set(followingUserIds || []),
    [followingUserIds]
  );

  const sourceFeedItems = useMemo(() => {
    if (followingOnly) {
      return followingFeedItems ?? [];
    }
    return feedItems;
  }, [followingOnly, followingFeedItems, feedItems]);

  const visibleFeedItems = useMemo(
    () =>
      filterFeedItems({
        feedItems: sourceFeedItems,
        enablePeaks,
        enableCountries,
        enableExperiences,
        mode,
        experiencesMode,
        searchQuery: deferredSearchQuery,
        followingOnly,
        followingUserIdsSet,
      }),
    [
      sourceFeedItems,
      enablePeaks,
      enableCountries,
      enableExperiences,
      mode,
      experiencesMode,
      deferredSearchQuery,
      followingOnly,
      followingUserIdsSet,
    ]
  );

  const visibleFeedItemsRef = useRef(visibleFeedItems);
  visibleFeedItemsRef.current = visibleFeedItems;

  const paginatedItems = useMemo(
    () => visibleFeedItems.slice(0, visibleLimit),
    [visibleFeedItems, visibleLimit]
  );
  const hasMoreItems = visibleFeedItems.length > paginatedItems.length;

  // Filter-aware preload: warm photo grids & avatars for the first 6 visible cards of the active tab/filter
  useEffect(() => {
    if (!isActive || visibleFeedItems.length === 0) return;
    const urls = collectFeedItemMediaUrls(visibleFeedItems.slice(0, 6));
    if (urls.length > 0) {
      preloadImages(urls, { maxConcurrent: 3, maxCount: 16, immediate: true });
    }
  }, [isActive, visibleFeedItems]);

  // Look-ahead scroll radar: proactively fetch & decode upcoming 6 cards' photos 1400px ahead of viewport
  useEffect(() => {
    if (!isActive || typeof window === "undefined" || typeof IntersectionObserver === "undefined") {
      return;
    }
    const rootEl = listContainerRef.current;
    if (!rootEl) return;

    const observer = new IntersectionObserver(
      (entries) => {
        let maxIdx = -1;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const idx = Number((entry.target as HTMLElement).getAttribute("data-feed-index"));
          if (Number.isFinite(idx) && idx > maxIdx) maxIdx = idx;
          observer.unobserve(entry.target);
        }
        if (maxIdx >= 0) {
          const lookaheadSlice = visibleFeedItemsRef.current.slice(maxIdx + 1, maxIdx + 7);
          const urls = collectFeedItemMediaUrls(lookaheadSlice);
          if (urls.length > 0) {
            preloadImages(urls, { maxConcurrent: 3, maxCount: 16 });
          }
        }
      },
      { rootMargin: "1400px 0px", threshold: 0 }
    );

    const cards = rootEl.querySelectorAll("[data-feed-index]");
    cards.forEach((el) => observer.observe(el));

    return () => observer.disconnect();
  }, [isActive, paginatedItems.length, mode, experiencesMode, followingOnly, deferredSearchQuery]);

  // Auto-pagination sentinel: extend feed seamlessly 900px before hitting the bottom
  useEffect(() => {
    if (
      !isActive ||
      !hasMoreItems ||
      typeof window === "undefined" ||
      typeof IntersectionObserver === "undefined"
    ) {
      return;
    }
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleLimit((prev) => {
            const next = prev + PAGE_SIZE;
            const nextBatchUrls = collectFeedItemMediaUrls(
              visibleFeedItemsRef.current.slice(prev, next + 4)
            );
            if (nextBatchUrls.length > 0) {
              preloadImages(nextBatchUrls, { maxConcurrent: 3, maxCount: 16 });
            }
            return next;
          });
        }
      },
      { rootMargin: "900px 0px", threshold: 0 }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [isActive, hasMoreItems, visibleLimit]);

  return (
    <div className="feed-container">
      {loading || (followingOnly && followingLoading && followingFeedItems === null) ? (
        <AtlasLoader label="Cargando novedades…" />
      ) : (followingOnly ? followingError && followingFeedItems === null : feedError && feedItems.length === 0) ? (
        (() => {
          const activeError = followingOnly ? followingError : feedError;
          const handleRetry = () => {
            if (followingOnly) {
              globalFollowingFeedLastFetched = 0;
              setFollowingError(null);
              setFollowingLoading(true);
            } else {
              globalFeedLastFetched = 0;
              setFeedError(null);
              setLoading(true);
            }
            setRetryNonce((n) => n + 1);
          };

          if (isNetworkError(activeError)) {
            return (
              <OfflineState
                compact
                experiencesMode={experiencesMode}
                description="Sin conexión no podemos desplegar las novedades. Tus registros siguen guardados."
                onRetry={handleRetry}
              />
            );
          }

          return (
            <div
              role="alert"
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                textAlign: "center",
                padding: "3rem 1.5rem",
                gap: "0.9rem",
              }}
            >
              <div
                style={{
                  width: "72px",
                  height: "72px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(163, 79, 61, 0.1)",
                  borderRadius: "50%",
                  color: "var(--danger, #a34f3d)",
                }}
              >
                <AlertCircle size={36} strokeWidth={2} aria-hidden="true" />
              </div>
              <h2
                style={{
                  fontFamily: "var(--font-display, Georgia, serif)",
                  fontSize: "1.35rem",
                  fontWeight: 700,
                  margin: 0,
                  color: "var(--ink)",
                }}
              >
                No hemos podido cargar la actividad
              </h2>
              <p
                style={{
                  fontSize: "0.9rem",
                  lineHeight: 1.5,
                  margin: 0,
                  maxWidth: "340px",
                  color: "var(--muted)",
                }}
              >
                Comprueba tu conexión e inténtalo de nuevo. Tus registros siguen guardados.
              </p>
              <button
                type="button"
                onClick={handleRetry}
                style={{
                  marginTop: "0.25rem",
                  background: "var(--pine)",
                  color: experiencesMode ? "#11111b" : "#ffffff",
                  border: "none",
                  borderRadius: "var(--radius, 3px)",
                  padding: "9px 20px",
                  fontSize: "0.875rem",
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Reintentar
              </button>
            </div>
          );
        })()
      ) : visibleFeedItems.length === 0 ? (
        <div style={{ textAlign: "center", padding: "2rem", color: "var(--muted)" }}>
          {searchQuery.trim() ? (
            <>
              <div>No se encontraron actividades para &ldquo;{searchQuery}&rdquo;.</div>
              {onClearSearch && (
                <div style={{ marginTop: "10px" }}>
                  <button type="button" onClick={onClearSearch} className="feed-empty-link">
                    Limpiar búsqueda
                  </button>
                </div>
              )}
            </>
          ) : followingOnly ? (
            <>
              <div>No hay actividades recientes de personas a las que sigues.</div>
              {followingUserIds.length === 0 && (
                <div style={{ marginTop: "8px", fontSize: "13px", color: "var(--muted)" }}>
                  Aún no sigues a nadie. ¡Descubre otros exploradores en la comunidad!
                </div>
              )}
              {onDisableFollowingOnly && (
                <div style={{ marginTop: "12px" }}>
                  <button
                    type="button"
                    onClick={onDisableFollowingOnly}
                    className="feed-empty-link"
                  >
                    Ver todas las actividades
                  </button>
                </div>
              )}
            </>
          ) : (
            "No hay actividad reciente para mostrar."
          )}
        </div>
      ) : (
        <div ref={listContainerRef}>
          {paginatedItems.map((item, index) => {
            const prevItem = index > 0 ? paginatedItems[index - 1] : null;
            const nextItem = index < paginatedItems.length - 1 ? paginatedItems[index + 1] : null;

            return (
              <FeedItemCard
                key={`${item.type}-${item.id}`}
                item={item}
                index={index}
                session={session}
                onAuthRequired={onAuthRequired}
                isConnectedToPrev={areFeedItemsConnected(prevItem, item)}
                isConnectedToNext={areFeedItemsConnected(item, nextItem)}
                followingUserIdsSet={followingUserIdsSet}
              />
            );
          })}

          {hasMoreItems && (
            <div
              ref={loadMoreSentinelRef}
              style={{ display: "flex", justifyContent: "center", marginTop: "12px" }}
            >
              <button
                type="button"
                className="feed-empty-link feed-load-more-btn"
                onClick={() => setVisibleLimit((prev) => prev + PAGE_SIZE)}
              >
                Cargar más ({visibleFeedItems.length - paginatedItems.length} restantes)
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
