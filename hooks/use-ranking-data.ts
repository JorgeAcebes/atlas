"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import type { Session } from "@supabase/supabase-js";
import { preloadImages } from "@/lib/image-preloader";
import { getPhotoDisplayUrl } from "@/lib/photo-client";
import { SIGNED_OUT_EVENT } from "@/lib/events";
import { supabase } from "@/lib/supabase";
import { isNetworkError, OFFLINE_INLINE_MESSAGE } from "@/lib/offline-utils";

export type RankingEntry = {
  user_id: string;
  username: string;
  avatar_url: string | null;
  ascents_count: number;
};

export type RankedEntry = RankingEntry & {
  rank: number;
};

export type ScopeFilter = "all" | "following";
export type ModeFilter = "countries" | "peaks";

const globalRankingCache: Record<string, RankingEntry[]> = {};
const globalRankingLastFetched: Record<string, number> = {};
const inFlightRankingRequests: Record<
  string,
  Promise<{ data: RankingEntry[] | null; error?: unknown }> | undefined
> = {};
const cachedRankingCount: Record<ModeFilter, number | null> = {
  countries: null,
  peaks: null,
};
const RANKING_CACHE_TTL = 60 * 1000;

export function clearRankingMemoryCache(): void {
  for (const key of Object.keys(globalRankingCache)) {
    delete globalRankingCache[key];
  }
  for (const key of Object.keys(globalRankingLastFetched)) {
    delete globalRankingLastFetched[key];
  }
  for (const key of Object.keys(inFlightRankingRequests)) {
    delete inFlightRankingRequests[key];
  }
  cachedRankingCount.countries = null;
  cachedRankingCount.peaks = null;
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener(SIGNED_OUT_EVENT, clearRankingMemoryCache);
}

async function fetchRankingDedup(
  mode: ModeFilter,
  scope: ScopeFilter,
  userId?: string | null
): Promise<{ data: RankingEntry[] | null; error?: unknown }> {
  if (!supabase) return { data: null };
  const cacheKey = `${mode}-${scope}-${userId || "anon"}`;
  const sharedAllKey = scope === "all" ? `${mode}-all-anon` : cacheKey;
  const requestKey = scope === "all" ? sharedAllKey : cacheKey;

  const existing = inFlightRankingRequests[requestKey];
  if (existing) {
    const sharedResult = await existing;
    if (sharedResult.data) {
      globalRankingCache[cacheKey] = sharedResult.data;
      globalRankingLastFetched[cacheKey] = Date.now();
    }
    return sharedResult;
  }

  const promise = (async (): Promise<{ data: RankingEntry[] | null; error?: unknown }> => {
    try {
      const { data, error } = await supabase.rpc("get_user_ranking", {
        p_summit_ids: null,
        p_following_only: scope === "following",
        p_follower: userId || null,
        p_mode: mode,
      });
      if (error) return { data: null, error };
      if (!data) return { data: null };
      // Strictly count participants with > 0 registered records (excludes is_test inside SQL RPC)
      const result = ((data as RankingEntry[]) || []).filter((e) => e.ascents_count > 0);
      const fetchedAt = Date.now();
      globalRankingCache[cacheKey] = result;
      globalRankingLastFetched[cacheKey] = fetchedAt;
      if (scope === "all") {
        globalRankingCache[sharedAllKey] = result;
        globalRankingLastFetched[sharedAllKey] = fetchedAt;
        cachedRankingCount[mode] = result.length;
      }

      const avatarUrls = result
        .slice(0, 20)
        .map((e) => (e.avatar_url ? getPhotoDisplayUrl(e.avatar_url, null, { width: 160 }) : ""))
        .filter(Boolean);
      if (avatarUrls.length > 0) {
        preloadImages(avatarUrls, { maxConcurrent: 3, maxCount: 20 });
      }
      return { data: result };
    } catch (err) {
      return { data: null, error: err };
    } finally {
      delete inFlightRankingRequests[requestKey];
    }
  })();

  inFlightRankingRequests[requestKey] = promise;
  return promise;
}

/**
 * Warms global ranking cache and top-20 explorer avatars during idle time before opening Ranking.
 */
export async function prefetchRankingInBackground(
  mode: ModeFilter,
  userId?: string | null
): Promise<void> {
  if (typeof window === "undefined" || !supabase) return;
  const cacheKey = `${mode}-all-${userId || "anon"}`;
  const sharedAllKey = `${mode}-all-anon`;
  const now = Date.now();
  const cached = globalRankingCache[cacheKey] || globalRankingCache[sharedAllKey];
  const cachedAt =
    globalRankingLastFetched[cacheKey] || globalRankingLastFetched[sharedAllKey] || 0;
  if (cached && now - cachedAt < RANKING_CACHE_TTL) {
    return;
  }

  await fetchRankingDedup(mode, "all", userId);
}

export function useRankingData({
  mode,
  scope,
  session,
  enablePeaks,
  enableCountries,
  isActive,
}: {
  mode: ModeFilter;
  scope: ScopeFilter;
  session: Session | null;
  enablePeaks: boolean;
  enableCountries: boolean;
  isActive: boolean;
}) {
  const [entries, setEntries] = useState<RankingEntry[]>(() => {
    const cacheKey = `${mode}-${scope}-${session?.user?.id || "anon"}`;
    const sharedAllKey = scope === "all" ? `${mode}-all-anon` : cacheKey;
    return globalRankingCache[cacheKey] || globalRankingCache[sharedAllKey] || [];
  });
  const [loading, setLoading] = useState<boolean>(() => {
    const cacheKey = `${mode}-${scope}-${session?.user?.id || "anon"}`;
    const sharedAllKey = scope === "all" ? `${mode}-all-anon` : cacheKey;
    return !(globalRankingCache[cacheKey] || globalRankingCache[sharedAllKey]);
  });
  const [error, setError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(false);
  const [retryNonce, setRetryNonce] = useState<number>(0);

  const retry = useCallback(() => {
    const userId = session?.user?.id || null;
    const cacheKey = `${mode}-${scope}-${userId || "anon"}`;
    const sharedAllKey = scope === "all" ? `${mode}-all-anon` : cacheKey;
    delete globalRankingLastFetched[cacheKey];
    delete globalRankingLastFetched[sharedAllKey];
    setError(null);
    setIsOffline(false);
    setRetryNonce((n) => n + 1);
  }, [mode, scope, session?.user?.id]);

  useEffect(() => {
    if (!supabase) return;
    let ignore = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    async function fetchRanking(isBackground = false) {
      if (!supabase) return;
      const userId = session?.user?.id || null;
      const cacheKey = `${mode}-${scope}-${userId || "anon"}`;
      const sharedAllKey = scope === "all" ? `${mode}-all-anon` : cacheKey;
      const effectiveCached = globalRankingCache[cacheKey] || globalRankingCache[sharedAllKey];
      const effectiveLastFetched =
        globalRankingLastFetched[cacheKey] || globalRankingLastFetched[sharedAllKey] || 0;
      const now = Date.now();
      const isFresh =
        Boolean(effectiveCached) && now - effectiveLastFetched < RANKING_CACHE_TTL;

      if (effectiveCached) {
        globalRankingCache[cacheKey] = effectiveCached;
        setEntries(effectiveCached);
        setLoading(false);
      } else if (!isBackground) {
        setEntries([]);
        setLoading(true);
      }

      const prefetchOtherMode = () => {
        const otherMode: ModeFilter = mode === "countries" ? "peaks" : "countries";
        const canPrefetchOther = otherMode === "peaks" ? enablePeaks : enableCountries;
        const otherKey = `${otherMode}-${scope}-${userId || "anon"}`;
        const otherSharedKey = scope === "all" ? `${otherMode}-all-anon` : otherKey;
        const otherLastFetched =
          globalRankingLastFetched[otherKey] || globalRankingLastFetched[otherSharedKey] || 0;
        if (
          !canPrefetchOther ||
          ((globalRankingCache[otherKey] || globalRankingCache[otherSharedKey]) &&
            Date.now() - otherLastFetched < RANKING_CACHE_TTL) ||
          !supabase
        ) {
          return;
        }
        void fetchRankingDedup(otherMode, scope, userId);
      };

      if (isFresh) {
        prefetchOtherMode();
        return;
      }

      try {
        const result = await fetchRankingDedup(mode, scope, userId);
        if (ignore) return;
        if (result.data) {
          setEntries(result.data);
          setError(null);
          setIsOffline(false);
        } else if (result.error) {
          if (!globalRankingCache[cacheKey]) {
            const offlineErr = isNetworkError(result.error);
            setEntries([]);
            setIsOffline(offlineErr);
            setError(
              offlineErr
                ? OFFLINE_INLINE_MESSAGE
                : "No hemos podido cargar el ranking."
            );
          }
        } else if (!globalRankingCache[cacheKey]) {
          setEntries([]);
          setError(null);
          setIsOffline(false);
        }
        prefetchOtherMode();
      } catch (err) {
        if (!ignore) {
          console.error(err);
          if (!globalRankingCache[cacheKey]) {
            const offlineErr = isNetworkError(err);
            setIsOffline(offlineErr);
            setError(
              offlineErr
                ? OFFLINE_INLINE_MESSAGE
                : "No hemos podido cargar el ranking."
            );
          }
        }
      } finally {
        if (!ignore) setLoading(false);
      }
    }

    if (isActive) {
      fetchRanking(false);
    } else {
      timer = setTimeout(() => {
        if (!ignore) fetchRanking(true);
      }, 2500);
    }

    return () => {
      ignore = true;
      if (timer) clearTimeout(timer);
    };
  }, [mode, scope, session?.user?.id, enablePeaks, enableCountries, isActive, retryNonce]);

  const rankedEntries: RankedEntry[] = useMemo(() => {
    let currentRank = 1;
    return entries.map((entry, index) => {
      if (index > 0 && entry.ascents_count < entries[index - 1].ascents_count) {
        currentRank = index + 1;
      }
      return { ...entry, rank: currentRank };
    });
  }, [entries]);

  const myEntry = useMemo(
    () => (session ? entries.find((e) => e.user_id === session.user.id) || null : null),
    [session, entries]
  );

  const myRank = useMemo(
    () =>
      session && myEntry
        ? rankedEntries.find((e) => e.user_id === session.user.id)?.rank || null
        : null,
    [session, myEntry, rankedEntries]
  );

  return {
    entries,
    rankedEntries,
    loading,
    error,
    isOffline,
    retry,
    myEntry,
    myRank,
    cachedCount: cachedRankingCount[mode],
  };
}
