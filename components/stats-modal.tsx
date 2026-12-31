"use client";

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { X } from "lucide-react";
import { peaks } from "@/data/peaks";
import { supabase } from "@/lib/supabase";
import { lockScroll, unlockScroll } from "@/lib/scroll-lock";
import { closeSingleHashModal, pushStatsHistory } from "@/lib/modal-history";
import { usePeaksUnlocked } from "@/hooks/use-peaks-unlocked";
import { getCountryForAscent, getLocationInfo, getPeakForAscent } from "@/lib/stats-utils";
import {
  buildAllTimelines,
  computeExperienceStats,
  computePeaksAndCountriesStats,
} from "@/lib/stats-calculations";
import { IconLogo } from "./icons";
import { StatsPeaksView } from "./stats/stats-peaks-view";
import { StatsCountriesView } from "./stats/stats-countries-view";
import { StatsExperiencesView } from "./stats/stats-experiences-view";
import { StatsGalleryModal } from "./stats/stats-gallery-modal";
import "./stats-modal.css";

export type StatsMode = "peaks" | "countries" | "experiences";
export { getLocationInfo, getCountryForAscent, getPeakForAscent };

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

type Props = {
  session?: Session | null;
  myProfile?: {
    username?: string;
    avatar_url?: string | null;
    enable_peaks?: boolean;
    enable_countries?: boolean;
    enable_experiences?: boolean;
  } | null;
  targetProfile?: {
    id: string;
    username: string;
    enable_peaks?: boolean;
    enable_countries?: boolean;
    is_public?: boolean;
  } | null;
  ascents?: any[];
  experienceRecords?: any[];
  customExperiences?: any[];
  customCategories?: any[];
  hiddenItems?: any[];
  photos?: any[];
  photosCount?: number;
  initialMode?: StatsMode;
  experiencesActive?: boolean;
  onModeChange?: (mode: StatsMode) => void;
  onExperiencesToggle?: (active: boolean) => void;
  onClose: () => void;
  onGoToRecord?: (summitId: string) => void;
};

function readStoredTrackerArray(key: string, enabled: boolean): any[] {
  if (!enabled || typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function StatsModal({
  session,
  myProfile,
  targetProfile,
  ascents: propAscents,
  experienceRecords: propExperiences,
  customExperiences: propCustomExperiences,
  customCategories: propCustomCategories,
  hiddenItems: propHiddenItems,
  photos: propPhotos,
  initialMode = "countries",
  experiencesActive,
  onModeChange,
  onExperiencesToggle,
  onClose,
  onGoToRecord,
}: Props) {
  const isTargetOther = Boolean(
    targetProfile && session?.user?.id && targetProfile.id !== session.user.id
  );
  const effectiveUserId = targetProfile ? targetProfile.id : session?.user?.id;
  const canReadLocal = !isTargetOther && Boolean(session?.user?.id);
  const overlayRef = useRef<HTMLDivElement>(null);
  const peaksUnlocked = usePeaksUnlocked();

  const canShowPeaks =
    (myProfile ? myProfile.enable_peaks !== false : peaksUnlocked) &&
    (!targetProfile || targetProfile.enable_peaks !== false);
  const canShowCountries =
    (!myProfile || myProfile.enable_countries !== false) &&
    (!targetProfile || targetProfile.enable_countries !== false);
  const canShowExperiences =
    canShowCountries &&
    (isTargetOther ? true : Boolean(session?.user?.id) && (!myProfile || myProfile.enable_experiences !== false));

  const preferExperiencesRef = useRef<boolean>(
    initialMode === "experiences" || Boolean(experiencesActive)
  );
  useEffect(() => {
    if (experiencesActive !== undefined) {
      preferExperiencesRef.current = experiencesActive;
    }
  }, [experiencesActive]);

  const [activeMode, setActiveMode] = useState<StatsMode>(() => {
    if (initialMode === "peaks" && canShowPeaks) return "peaks";
    if (initialMode === "experiences" && canShowExperiences) return "experiences";
    if (canShowCountries) {
      return experiencesActive && canShowExperiences ? "experiences" : "countries";
    }
    return canShowPeaks ? "peaks" : "countries";
  });
  const prevInitialModeRef = useRef(initialMode);
  const activeModeRef = useRef<StatsMode>(activeMode);
  activeModeRef.current = activeMode;
  const scrollPositionsRef = useRef<Record<StatsMode, number>>({
    peaks: 0,
    countries: 0,
    experiences: 0,
  });

  useEffect(() => {
    if (initialMode === prevInitialModeRef.current) return;
    prevInitialModeRef.current = initialMode;
    if (initialMode === "peaks" && canShowPeaks) {
      setActiveMode("peaks");
    } else if (initialMode === "experiences") {
      setActiveMode(canShowExperiences ? "experiences" : canShowCountries ? "countries" : "peaks");
    } else if (initialMode === "countries") {
      setActiveMode(
        canShowCountries
          ? preferExperiencesRef.current && canShowExperiences
            ? "experiences"
            : "countries"
          : "peaks"
      );
    }
  }, [initialMode, canShowPeaks, canShowCountries, canShowExperiences]);

  useEffect(() => {
    if (activeMode === "peaks" && !canShowPeaks) {
      if (canShowCountries) setActiveMode("countries");
      else if (canShowExperiences) setActiveMode("experiences");
    } else if (activeMode === "countries" && !canShowCountries) {
      if (canShowPeaks) setActiveMode("peaks");
      else if (canShowExperiences) setActiveMode("experiences");
    } else if (activeMode === "experiences" && !canShowExperiences) {
      if (canShowCountries) setActiveMode("countries");
      else if (canShowPeaks) setActiveMode("peaks");
    }
  }, [activeMode, canShowPeaks, canShowCountries, canShowExperiences]);

  const switchStatsMode = useCallback(
    (mode: StatsMode) => {
      if (mode === activeMode) return;
      if (mode === "peaks" && !canShowPeaks) return;
      if (mode === "countries" && !canShowCountries) return;
      if (mode === "experiences" && !canShowExperiences) return;
      if (overlayRef.current) {
        scrollPositionsRef.current[activeMode] = overlayRef.current.scrollTop;
      }
      prevInitialModeRef.current = mode;
      setActiveMode(mode);
      if (typeof window !== "undefined") {
        try {
          sessionStorage.setItem("stats_active_mode", mode);
        } catch {
          /* ignore */
        }
      }
      onModeChange?.(mode);
    },
    [activeMode, canShowPeaks, canShowCountries, canShowExperiences, onModeChange]
  );

  const switchToCountriesSection = useCallback(() => {
    const targetMode: StatsMode =
      preferExperiencesRef.current && canShowExperiences ? "experiences" : "countries";
    switchStatsMode(targetMode);
  }, [canShowExperiences, switchStatsMode]);

  useIsomorphicLayoutEffect(() => {
    const el = overlayRef.current;
    if (!el) return;
    el.scrollTop = scrollPositionsRef.current[activeMode] ?? 0;
  }, [activeMode]);

  const handleToggleExperiences = useCallback(() => {
    if (!canShowExperiences) return;
    const next = activeMode !== "experiences";
    preferExperiencesRef.current = next;
    onExperiencesToggle?.(next);
    switchStatsMode(next ? "experiences" : "countries");
  }, [activeMode, canShowExperiences, onExperiencesToggle, switchStatsMode]);

  const [ascents, setAscents] = useState<any[]>(() =>
    propAscents !== undefined
      ? propAscents
      : readStoredTrackerArray(`app_tracker_ascents_${session?.user?.id}`, canReadLocal)
  );
  const [photos, setPhotos] = useState<any[]>(() =>
    propPhotos !== undefined
      ? propPhotos
      : readStoredTrackerArray(`app_tracker_photos_${session?.user?.id}`, canReadLocal)
  );
  const [experienceRecords, setExperienceRecords] = useState<any[]>(() =>
    propExperiences !== undefined
      ? propExperiences
      : readStoredTrackerArray(`app_tracker_exp_records_${session?.user?.id}`, canReadLocal)
  );
  const [customExperiences, setCustomExperiences] = useState<any[]>(() =>
    propCustomExperiences !== undefined
      ? propCustomExperiences
      : readStoredTrackerArray(`app_tracker_custom_exp_${session?.user?.id}`, canReadLocal)
  );
  const [customCategories, setCustomCategories] = useState<any[]>(() =>
    propCustomCategories !== undefined
      ? propCustomCategories
      : readStoredTrackerArray(`app_tracker_custom_cat_${session?.user?.id}`, canReadLocal)
  );
  const [hiddenItems, setHiddenItems] = useState<any[]>(() =>
    propHiddenItems !== undefined
      ? propHiddenItems
      : readStoredTrackerArray(`app_tracker_hidden_items_${session?.user?.id}`, canReadLocal)
  );
  const fetchedFallbackForUserRef = useRef<string | null>(null);

  const [galleryOpen, setGalleryOpen] = useState(() =>
    typeof window !== "undefined"
      ? window.location.hash === "#galeria" || window.location.hash === "#lightbox"
      : false
  );
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [navigatingRecordId, setNavigatingRecordId] = useState<string | null>(null);
  const [showNavigatingLoader, setShowNavigatingLoader] = useState(false);
  const [sortOrder, setSortOrder] = useState<"desc" | "asc">("desc");
  const [expandedRanges, setExpandedRanges] = useState<Record<string, boolean>>({});
  const [timelineCollapsed, setTimelineCollapsed] = useState(false);

  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);

  useEffect(() => {
    if (!navigatingRecordId) {
      setShowNavigatingLoader(false);
      return;
    }
    const timer = setTimeout(() => setShowNavigatingLoader(true), 150);
    const autoDismiss = setTimeout(() => {
      setShowNavigatingLoader(false);
      setNavigatingRecordId(null);
    }, 1200);
    return () => {
      clearTimeout(timer);
      clearTimeout(autoDismiss);
    };
  }, [navigatingRecordId]);

  useEffect(() => {
    const handleHashSync = () => {
      const hash = window.location.hash;
      if (!hash.startsWith("#panel")) {
        setNavigatingRecordId(null);
        setShowNavigatingLoader(false);
      }
      if (hash === "#lightbox") {
        setGalleryOpen(true);
      } else if (hash === "#galeria") {
        setGalleryOpen(true);
        setLightboxIndex(null);
      } else {
        setGalleryOpen(false);
        setLightboxIndex(null);
      }
    };
    window.addEventListener("hashchange", handleHashSync);
    window.addEventListener("popstate", handleHashSync);
    return () => {
      window.removeEventListener("hashchange", handleHashSync);
      window.removeEventListener("popstate", handleHashSync);
    };
  }, []);

  const openGallery = () => {
    setGalleryOpen(true);
    setLightboxIndex(null);
    if (typeof window !== "undefined" && window.location.hash !== "#galeria") {
      pushStatsHistory("gallery");
    }
  };

  const openLightbox = (idx: number) => {
    setLightboxIndex(idx);
    if (typeof window !== "undefined" && window.location.hash !== "#lightbox") {
      pushStatsHistory("lightbox");
    }
  };

  useEffect(() => {
    if (!galleryOpen && typeof window !== "undefined" && window.location.hash === "#galeria") {
      if (window.history.state?.atlasStatsKind === "gallery") {
        window.history.back();
      } else {
        closeSingleHashModal("statsGallery", "#estadisticas");
      }
    }
  }, [galleryOpen]);

  useEffect(() => {
    if (lightboxIndex === null && typeof window !== "undefined" && window.location.hash === "#lightbox") {
      if (window.history.state?.atlasStatsKind === "lightbox") {
        window.history.back();
      } else {
        closeSingleHashModal("statsLightbox", "#galeria");
      }
    }
  }, [lightboxIndex]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (lightboxIndex !== null) return;
      if (galleryOpen) setGalleryOpen(false);
      else onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [galleryOpen, lightboxIndex, onClose]);

  useEffect(() => {
    const el = overlayRef.current;
    if (!el) return;
    let lastWheelTime = 0;

    const advanceMode = (delta: number) => {
      // Horizontal swipe / scroll switches strictly between 47 Picos and 196 Países
      // while preserving whether Experiences is currently enabled.
      if (delta > 0) {
        if (activeMode === "peaks" && canShowCountries) switchToCountriesSection();
      } else {
        if ((activeMode === "countries" || activeMode === "experiences") && canShowPeaks) {
          switchStatsMode("peaks");
        }
      }
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (galleryOpen || lightboxIndex !== null || e.touches.length !== 1) return;
      touchStartX.current = e.touches[0].clientX;
      touchStartY.current = e.touches[0].clientY;
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (galleryOpen || lightboxIndex !== null) {
        touchStartX.current = null;
        touchStartY.current = null;
        return;
      }
      if (touchStartX.current === null || touchStartY.current === null) return;
      const diffX = e.changedTouches[0].clientX - touchStartX.current;
      const diffY = e.changedTouches[0].clientY - touchStartY.current;
      touchStartX.current = null;
      touchStartY.current = null;
      if (Math.abs(diffX) >= 45 && Math.abs(diffY) <= 50 && Math.abs(diffX) >= Math.abs(diffY) * 1.5) {
        advanceMode(diffX < 0 ? 1 : -1);
      }
    };

    const handleWheel = (e: WheelEvent) => {
      if (galleryOpen || lightboxIndex !== null) return;
      if (Math.abs(e.deltaX) >= 40 && Math.abs(e.deltaX) >= Math.abs(e.deltaY) * 1.5) {
        const now = Date.now();
        if (now - lastWheelTime > 450) {
          lastWheelTime = now;
          advanceMode(e.deltaX);
        }
      }
    };

    const handleScroll = () => {
      if (galleryOpen || lightboxIndex !== null) return;
      scrollPositionsRef.current[activeModeRef.current] = el.scrollTop;
    };

    el.addEventListener("scroll", handleScroll, { passive: true });
    el.addEventListener("touchstart", handleTouchStart, { passive: true });
    el.addEventListener("touchend", handleTouchEnd, { passive: true });
    el.addEventListener("wheel", handleWheel, { passive: true });
    return () => {
      el.removeEventListener("scroll", handleScroll);
      el.removeEventListener("touchstart", handleTouchStart);
      el.removeEventListener("touchend", handleTouchEnd);
      el.removeEventListener("wheel", handleWheel);
    };
  }, [activeMode, galleryOpen, lightboxIndex, switchStatsMode, switchToCountriesSection, canShowCountries, canShowPeaks]);

  useEffect(() => {
    lockScroll();
    return () => unlockScroll();
  }, []);

  useEffect(() => {
    if (propAscents !== undefined) setAscents(propAscents);
  }, [propAscents]);
  useEffect(() => {
    if (propPhotos !== undefined) setPhotos(propPhotos);
  }, [propPhotos]);
  useEffect(() => {
    if (propExperiences !== undefined) setExperienceRecords(propExperiences);
  }, [propExperiences]);
  useEffect(() => {
    if (propCustomExperiences !== undefined) setCustomExperiences(propCustomExperiences);
  }, [propCustomExperiences]);
  useEffect(() => {
    if (propCustomCategories !== undefined) setCustomCategories(propCustomCategories);
  }, [propCustomCategories]);
  useEffect(() => {
    if (propHiddenItems !== undefined) setHiddenItems(propHiddenItems);
  }, [propHiddenItems]);

  // Parallel fallback fetch for missing datasets
  useEffect(() => {
    const client = supabase;
    if (!client || !effectiveUserId) return;
    let cancelled = false;

    const alreadyFetchedForUser = fetchedFallbackForUserRef.current === effectiveUserId;
    const needPhotos = !alreadyFetchedForUser && propPhotos === undefined && photos.length === 0;
    const isMissingExpDates =
      !isTargetOther &&
      Boolean(session?.user?.id) &&
      experienceRecords.length > 0 &&
      experienceRecords.some(
        (r) => !r.is_wishlist && r.achieved_on === undefined && r.created_at === undefined
      );
    const needExps =
      isMissingExpDates ||
      (!alreadyFetchedForUser && propExperiences === undefined && experienceRecords.length === 0);
    const needCustomExps = !alreadyFetchedForUser && propCustomExperiences === undefined && customExperiences.length === 0;
    const needCustomCats = !alreadyFetchedForUser && propCustomCategories === undefined && customCategories.length === 0;
    const needHiddenItems = !alreadyFetchedForUser && propHiddenItems === undefined && hiddenItems.length === 0;
    const isMissingDates =
      !isTargetOther &&
      Boolean(session?.user?.id) &&
      ascents.length > 0 &&
      ascents.some((a) => !a.is_wishlist && a.achieved_on === undefined);
    const needAscents =
      !isTargetOther &&
      Boolean(session?.user?.id) &&
      (isMissingDates || (!alreadyFetchedForUser && ascents.length === 0 && propAscents === undefined));

    if (!needPhotos && !needExps && !needCustomExps && !needCustomCats && !needHiddenItems && !needAscents) {
      return;
    }

    fetchedFallbackForUserRef.current = effectiveUserId;

    Promise.all([
      needPhotos
        ? client
            .from("summit_photos")
            .select("id, summit_id, public_url, taken_on, caption, created_at, storage_path, shot_at")
            .eq("user_id", effectiveUserId)
            .order("taken_on", { ascending: false })
            .order("created_at", { ascending: true })
        : Promise.resolve(null),
      needExps
        ? client.from("experience_records").select("*").eq("user_id", effectiveUserId)
        : Promise.resolve(null),
      needCustomExps
        ? client.from("custom_experiences").select("*").eq("user_id", effectiveUserId)
        : Promise.resolve(null),
      needCustomCats
        ? client.from("custom_experience_categories").select("*").eq("user_id", effectiveUserId)
        : Promise.resolve(null),
      needHiddenItems
        ? client.from("hidden_items").select("*").eq("user_id", effectiveUserId)
        : Promise.resolve(null),
      needAscents && session?.user?.id
        ? client.from("ascents").select("*").eq("user_id", session.user.id)
        : Promise.resolve(null),
    ]).then(([photosRes, expRes, customExpRes, customCatRes, hiddenRes, ascentsRes]) => {
      if (cancelled) return;
      if (photosRes?.data) setPhotos(photosRes.data);
      if (expRes?.data && expRes.data.length > 0) {
        setExperienceRecords(expRes.data);
        if (!isTargetOther && session?.user?.id) {
          try {
            localStorage.setItem(
              `app_tracker_exp_records_${session.user.id}`,
              JSON.stringify(expRes.data)
            );
          } catch {
            /* ignore */
          }
        }
      }
      if (customExpRes?.data && customExpRes.data.length > 0) setCustomExperiences(customExpRes.data);
      if (customCatRes?.data && customCatRes.data.length > 0) setCustomCategories(customCatRes.data);
      if (hiddenRes?.data && hiddenRes.data.length > 0) setHiddenItems(hiddenRes.data);
      if (ascentsRes?.data && ascentsRes.data.length > 0) {
        setAscents(ascentsRes.data);
        try {
          localStorage.setItem(
            `app_tracker_ascents_${session!.user.id}`,
            JSON.stringify(ascentsRes.data)
          );
        } catch {
          /* ignore */
        }
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    effectiveUserId,
    isTargetOther,
    session,
    propPhotos,
    propExperiences,
    propCustomExperiences,
    propCustomCategories,
    propHiddenItems,
    propAscents,
    photos.length,
    experienceRecords.length,
    customExperiences.length,
    customCategories.length,
    hiddenItems.length,
    ascents,
  ]);

  const handleGoToRecord = (summitId?: string) => {
    if (!summitId) return;
    setNavigatingRecordId(summitId);
    const wasInLightbox = lightboxIndex !== null;
    setLightboxIndex(null);

    if (wasInLightbox && typeof window !== "undefined") {
      const prevState =
        window.history.state && typeof window.history.state === "object"
          ? window.history.state
          : {};
      window.history.replaceState(
        { ...prevState, statsGallery: true },
        "",
        "#galeria"
      );
    }
    if (onGoToRecord) {
      onGoToRecord(summitId);
      return;
    }

    const loc = getLocationInfo(summitId);
    const cleanId = summitId.split("::")[0];
    const isPeak =
      loc.type === "peak" ||
      peaks.some((p) => p.id === cleanId || p.name.toLowerCase() === cleanId.toLowerCase());
    onClose();

    if (typeof window !== "undefined") {
      if (
        window.location.pathname === "/picos" ||
        window.location.pathname === "/" ||
        window.location.pathname === "/paises"
      ) {
        window.history.pushState({ hasPanel: true }, "", `#panel=${encodeURIComponent(cleanId)}`);
        window.dispatchEvent(new Event("hashchange"));
      } else {
        window.location.href = isPeak
          ? `/picos#panel=${encodeURIComponent(cleanId)}`
          : `/#panel=${encodeURIComponent(cleanId)}`;
      }
    }
  };

  const metrics = useMemo(() => computePeaksAndCountriesStats(ascents), [ascents]);
  const expMetrics = useMemo(
    () =>
      computeExperienceStats(experienceRecords, ascents, customExperiences, customCategories, hiddenItems),
    [experienceRecords, ascents, customExperiences, customCategories, hiddenItems]
  );
  const { visitsTimeline, peaksTimeline, experiencesTimeline } = useMemo(
    () =>
      buildAllTimelines(ascents, experienceRecords, {
        customExperiences,
        customCategories,
        hiddenItems,
      }),
    [ascents, experienceRecords, customExperiences, customCategories, hiddenItems]
  );

  const customExpIdSet = useMemo(
    () => new Set(customExperiences.map((ce) => ce?.id).filter((id): id is string => Boolean(id))),
    [customExperiences]
  );

  const sortedPhotos = useMemo(() => {
    const filtered = photos.filter((p) => {
      const loc = getLocationInfo(p.summit_id);
      if (activeMode === "peaks") return loc.type === "peak";
      if (activeMode === "countries") return loc.type === "country";
      const cleanSummitId = p.summit_id?.split("::")[0];
      return (
        loc.type === "experience" ||
        p.summit_id?.startsWith("exp-") ||
        p.summit_id?.startsWith("custom-") ||
        (cleanSummitId ? customExpIdSet.has(cleanSummitId) : false) ||
        experienceRecords.some(
          (r) =>
            r.experience_id === p.summit_id ||
            (cleanSummitId && r.experience_id === cleanSummitId) ||
            r.id === p.summit_id
        )
      );
    });
    return filtered.sort((a, b) => {
      const timeA = new Date(a.taken_on || a.created_at || 0).getTime();
      const timeB = new Date(b.taken_on || b.created_at || 0).getTime();
      return sortOrder === "desc" ? timeB - timeA : timeA - timeB;
    });
  }, [photos, activeMode, experienceRecords, customExpIdSet, sortOrder]);

  const toggleRange = (id: string) =>
    setExpandedRanges((prev) => ({ ...prev, [id]: !prev[id] }));

  return (
    <div
      ref={overlayRef}
      className={`stats-overlay ${
        activeMode === "peaks"
          ? "stats-overlay--peaks stats-mode--peaks mode-peaks"
          : activeMode === "experiences"
          ? "stats-overlay--experiences stats-mode--experiences mode-experiences"
          : "stats-overlay--countries stats-mode--countries mode-countries"
      }`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="stats-title"
    >
      <h2
        id="stats-title"
        style={{
          position: "absolute",
          width: 1,
          height: 1,
          overflow: "hidden",
          clip: "rect(0, 0, 0, 0)",
          whiteSpace: "nowrap",
        }}
      >
        Estadísticas
      </h2>

      <div className="stats-sticky-top">
        <header className="stats-header stats-header--centered">
          <div className="stats-header-left">
            {activeMode !== "peaks" && canShowExperiences ? (
              <button
                type="button"
                className={`stats-exp-toggle-btn ${
                  activeMode === "experiences" ? "stats-exp-toggle-btn--active" : ""
                }`}
                onClick={handleToggleExperiences}
                aria-label={
                  activeMode === "experiences"
                    ? "Volver a países"
                    : "Ver estadísticas de experiencias"
                }
                title={
                  activeMode === "experiences"
                    ? "Volver a países"
                    : "Ver estadísticas de experiencias"
                }
              >
                <svg
                  className="stats-exp-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="12" cy="12" r="10" />
                  <circle cx="12" cy="12" r="6" />
                  <circle cx="12" cy="12" r="2" />
                </svg>
              </button>
            ) : (
              <div className="stats-header-spacer" />
            )}
          </div>

          <div
            className={`app-mode-switch ${
              activeMode === "peaks" ? "app-mode-switch--peaks" : "app-mode-switch--countries"
            }${canShowPeaks && canShowCountries ? "" : " app-mode-switch--single"}`}
            role="tablist"
          >
            <div className="app-mode-switch__indicator" />
            {canShowPeaks && (
              <button
                type="button"
                role="tab"
                aria-selected={activeMode === "peaks"}
                className={`app-mode-btn ${activeMode === "peaks" ? "active" : ""}`}
                onClick={() => switchStatsMode("peaks")}
              >
                47 Picos
              </button>
            )}
            {canShowCountries && (
              <button
                type="button"
                role="tab"
                aria-selected={activeMode !== "peaks"}
                className={`app-mode-btn ${activeMode !== "peaks" ? "active" : ""}`}
                onClick={switchToCountriesSection}
              >
                196 Países
              </button>
            )}
          </div>

          <button
            type="button"
            className="stats-close-btn"
            onClick={onClose}
            aria-label="Cerrar estadísticas"
          >
            <X size={18} />
          </button>
        </header>
      </div>

      <main className="stats-content">
        {activeMode === "peaks" && (
          <StatsPeaksView
            metrics={metrics}
            peaksTimeline={peaksTimeline}
            timelineCollapsed={timelineCollapsed}
            expandedRanges={expandedRanges}
            onToggleTimeline={() => setTimelineCollapsed((c) => !c)}
            onToggleRange={toggleRange}
            onOpenGallery={openGallery}
            onGoToRecord={handleGoToRecord}
          />
        )}

        {activeMode === "countries" && (
          <StatsCountriesView
            metrics={metrics}
            visitsTimeline={visitsTimeline}
            timelineCollapsed={timelineCollapsed}
            onToggleTimeline={() => setTimelineCollapsed((c) => !c)}
            onOpenGallery={openGallery}
            onGoToRecord={handleGoToRecord}
          />
        )}

        {activeMode === "experiences" && (
          <StatsExperiencesView
            expMetrics={expMetrics}
            experiencesTimeline={experiencesTimeline}
            timelineCollapsed={timelineCollapsed}
            expandedRanges={expandedRanges}
            onToggleTimeline={() => setTimelineCollapsed((c) => !c)}
            onToggleRange={toggleRange}
            onOpenGallery={openGallery}
            onGoToRecord={handleGoToRecord}
          />
        )}
      </main>

      {showNavigatingLoader && (
        <div
          className="stats-loading-overlay"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 10095,
            backgroundColor:
              activeMode === "experiences"
                ? "rgba(17, 17, 27, 0.92)"
                : "rgba(250, 248, 241, 0.92)",
            backdropFilter: "blur(6px)",
            WebkitBackdropFilter: "blur(6px)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: "1.25rem",
            animation: "fadeIn 0.2s ease-in",
          }}
        >
          <div
            style={{
              width: "56px",
              height: "56px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              animation: "atlasPulse 1.6s ease-in-out infinite",
            }}
          >
            <IconLogo style={{ width: "48px", height: "48px" }} />
          </div>
          <span
            style={{
              fontSize: "0.85rem",
              letterSpacing: "1.5px",
              textTransform: "uppercase",
              fontFamily: "var(--font-mono), monospace",
              color: activeMode === "experiences" ? "#cba6f7" : "var(--sage, #5c9b7d)",
              fontWeight: 600,
            }}
          >
            Cargando…
          </span>
        </div>
      )}

      {galleryOpen && (
        <StatsGalleryModal
          activeMode={activeMode}
          targetUsername={targetProfile?.username}
          sortedPhotos={sortedPhotos}
          sortOrder={sortOrder}
          lightboxIndex={lightboxIndex}
          onSortOrderChange={setSortOrder}
          onOpenLightbox={openLightbox}
          onIndexChange={setLightboxIndex}
          onCloseGallery={() => setGalleryOpen(false)}
          onCloseLightbox={() => setLightboxIndex(null)}
          onGoToRecord={handleGoToRecord}
        />
      )}
    </div>
  );
}
