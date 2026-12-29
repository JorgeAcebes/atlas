"use client";

import "./maps/collective-map.css";
import L, { Path } from "leaflet";
import { MapContainer, TileLayer, GeoJSON, Marker, CircleMarker, Tooltip, useMap, useMapEvents } from "react-leaflet";
import { useEffect, useState, useMemo, useRef, useCallback } from "react";
import { supabase } from "@/lib/supabase";
import { countries, resolveCountryFromFeature } from "@/data/countries";
import { peakByCode } from "@/data/peaks";
import {
  resolveCollectiveExperienceMarkers,
  type ResolvedCollectiveExperienceMarker,
} from "@/lib/collective-experiences";
import { isMobileOrTablet } from "@/lib/device-utils";
import { useScrollLock } from "@/lib/scroll-lock";
import {
  createAdaptiveCanvasRenderer,
  getAdaptiveInertiaOptions,
  getAdaptiveKeepBuffer,
} from "@/lib/leaflet-canvas-patch";
import {
  fetchSpainGeo,
  fetchWorldGeo,
  getCachedSpainGeo,
  getCachedWorldGeo,
  getLargestPolygonBounds,
} from "@/lib/geo-loader";
import {
  FitSpain,
  FitWorld,
  WORLD_CENTER_LNG,
  WORLD_EAST_LNG,
  WORLD_MAX_BOUNDS,
  WORLD_NORTH_LAT,
  WORLD_SOUTH_LAT,
  WORLD_TILE_BOUNDS,
  WORLD_WEST_LNG,
  computeContainMinZoom,
  computeCoverMinZoom,
} from "@/lib/leaflet-bounds";
import {
  EXPERIENCE_ICON_REVEAL_ZOOM,
  clusterExperienceRecords,
} from "@/lib/experience-clustering";
import {
  getCollectivePeakMarkerIcon,
  getExperienceClusterIcon,
  getExperienceIcon,
} from "@/lib/leaflet-icons";
import {
  AntimeridianTileMask,
  createTileRetryHandlers,
  MapZoomListener,
  safeCloseTooltip,
} from "./maps/map-lifecycle";
import {
  CollectiveFullscreenCard,
  CollectiveVisitorsPanel,
  type SelectedCollectiveSummit,
} from "./maps/collective-visitors-panel";
import { ExperiencesToggleControl } from "./maps/experiences-toggle-control";
import { useAuth } from "./auth-context";
import { AuthDialog } from "@/components/auth-dialog";
import { Maximize2, Minimize2, UserRoundCheck } from "lucide-react";
import { MapSearchControl, type SearchItem } from "./map-search";
import { SweepOverlay } from "./sweep-overlay";
import type { FeatureCollection } from "geojson";

type CollectiveSummitData = {
  summit_id: string;
  visitor_ids: string[];
  visitor_usernames: string[];
  visitor_avatars: string[];
};

type Props = {
  onClose: () => void;
  scope?: "all" | "following";
  onScopeChange?: (scope: "all" | "following") => void;
  mode?: "countries" | "peaks";
};

const peakEntries = Object.values(peakByCode);

function computeCollectiveMinZoom(width: number, height: number, isFullscreen: boolean): number {
  return isFullscreen && width > height
    ? computeContainMinZoom(width, height)
    : computeCoverMinZoom(width, height);
}

function CollectiveWorldBoundsGuard({ isFullscreen }: { isFullscreen: boolean }) {
  const map = useMap();

  useEffect(() => {
    let isSyncing = false;

    const syncBounds = () => {
      if (isSyncing) return;
      isSyncing = true;
      try {
        map.invalidateSize({ animate: false, pan: false });
        const { x: W, y: H } = map.getSize();
        if (W <= 0 || H <= 0) return;

        const minZ = computeCollectiveMinZoom(W, H, isFullscreen);
        if (Math.abs(map.getMinZoom() - minZ) > 1e-4) {
          map.setMinZoom(minZ);
        }
        map.setMaxBounds(WORLD_MAX_BOUNDS);
        if (map.getZoom() < minZ - 1e-4) {
          map.setView(map.getCenter(), minZ, { animate: false });
        }
        map.panInsideBounds(WORLD_MAX_BOUNDS, { animate: false });
      } finally {
        isSyncing = false;
      }
    };

    const clampDuringZoom = () => {
      if (isSyncing) return;
      isSyncing = true;
      try {
        map.panInsideBounds(WORLD_MAX_BOUNDS, { animate: false });
      } finally {
        isSyncing = false;
      }
    };

    const clampDragOffsetLimit = () => {
      const dragging = map.dragging as unknown as { _offsetLimit?: L.Bounds | null };
      const limit = dragging?._offsetLimit;
      if (!limit?.min || !limit?.max) return;

      const { x: W, y: H } = map.getSize();
      const z = map.getZoom();
      const southY = map.project([WORLD_SOUTH_LAT, 0], z).y;
      const northY = map.project([WORLD_NORTH_LAT, 0], z).y;
      const worldWidth =
        map.project([0, WORLD_EAST_LNG], z).x - map.project([0, WORLD_WEST_LNG], z).x;

      const southContainerY = map.latLngToContainerPoint([WORLD_SOUTH_LAT, 0]).y;
      const northContainerY = map.latLngToContainerPoint([WORLD_NORTH_LAT, 0]).y;
      const strictMinY = Math.min(0, H - southContainerY);
      const strictMaxY = Math.max(0, -northContainerY);
      limit.min.y = Math.max(limit.min.y, strictMinY);
      limit.max.y = Math.min(limit.max.y, strictMaxY);

      const westContainerX = map.latLngToContainerPoint([0, WORLD_WEST_LNG]).x;
      const eastContainerX = map.latLngToContainerPoint([0, WORLD_EAST_LNG]).x;
      const strictMinX = Math.min(0, W - eastContainerX);
      const strictMaxX = Math.max(0, -westContainerX);
      limit.min.x = Math.max(limit.min.x, strictMinX);
      limit.max.x = Math.min(limit.max.x, strictMaxX);

      if (southY - northY <= H) {
        limit.min.y = 0;
        limit.max.y = 0;
      }

      if (worldWidth <= W) {
        limit.min.x = 0;
        limit.max.x = 0;
      }
    };

    syncBounds();
    map.on("zoom", clampDuringZoom);
    map.on("zoomend", syncBounds);
    map.on("resize", syncBounds);
    map.on("dragstart", clampDragOffsetLimit);

    let observer: ResizeObserver | null = null;
    const container = map.getContainer();
    if (typeof ResizeObserver !== "undefined" && container) {
      observer = new ResizeObserver(() => {
        syncBounds();
      });
      observer.observe(container);
    }

    return () => {
      observer?.disconnect();
      map.off("zoom", clampDuringZoom);
      map.off("zoomend", syncBounds);
      map.off("resize", syncBounds);
      map.off("dragstart", clampDragOffsetLimit);
    };
  }, [map, isFullscreen]);

  return null;
}

function CollectiveFullscreenControl({
  overlayRef,
  isFullscreen,
  onFullscreenChange,
  exitRef,
}: {
  overlayRef: React.RefObject<HTMLDivElement | null>;
  isFullscreen: boolean;
  onFullscreenChange: (active: boolean) => void;
  exitRef: React.MutableRefObject<(() => void) | null>;
}) {
  const map = useMap();
  const controlRef = useRef<HTMLDivElement>(null);
  const resizeRafRef = useRef<number | null>(null);
  const resizeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingLandscapeRefitRef = useRef(false);

  const cancelPendingResize = useCallback(() => {
    if (resizeRafRef.current !== null) {
      cancelAnimationFrame(resizeRafRef.current);
      resizeRafRef.current = null;
    }
    if (resizeTimerRef.current !== null) {
      clearTimeout(resizeTimerRef.current);
      resizeTimerRef.current = null;
    }
  }, []);

  const syncMapSize = useCallback(
    (refit = false, targetFullscreen = isFullscreen) => {
      cancelPendingResize();
      const apply = () => {
        try {
          map.invalidateSize({ animate: false, pan: false });
          const { x: W, y: H } = map.getSize();
          if (W > 0 && H > 0) {
            const minZ = computeCollectiveMinZoom(W, H, targetFullscreen);
            map.setMinZoom(minZ);
            if (refit) {
              if (targetFullscreen && W > H) {
                pendingLandscapeRefitRef.current = false;
                map.setView([16, WORLD_CENTER_LNG], minZ, { animate: false });
              } else {
                const targetLat = W / H > 1 ? 16 : 12;
                map.setView([targetLat, WORLD_CENTER_LNG], minZ, { animate: false });
              }
            } else if (map.getZoom() < minZ - 1e-4) {
              map.setView(map.getCenter(), minZ, { animate: false });
            }
            map.panInsideBounds(WORLD_MAX_BOUNDS, { animate: false });
          }
        } catch {
          /* ignore */
        }
      };
      resizeRafRef.current = requestAnimationFrame(() => {
        resizeRafRef.current = null;
        apply();
        resizeTimerRef.current = setTimeout(() => {
          resizeTimerRef.current = null;
          apply();
        }, 120);
      });
    },
    [map, cancelPendingResize, isFullscreen]
  );

  const exitFullscreen = useCallback(() => {
    pendingLandscapeRefitRef.current = false;
    onFullscreenChange(false);
    try {
      const orientation = screen.orientation as unknown as { unlock?: () => void } | undefined;
      orientation?.unlock?.();
    } catch {
      /* ignore */
    }
    try {
      if (document.fullscreenElement) {
        void document.exitFullscreen?.().catch(() => {});
      }
    } catch {
      /* ignore */
    }
    syncMapSize(false, false);
  }, [onFullscreenChange, syncMapSize]);

  useEffect(() => {
    exitRef.current = exitFullscreen;
    return () => {
      exitRef.current = null;
    };
  }, [exitRef, exitFullscreen]);

  const enterFullscreen = useCallback(() => {
    const container = overlayRef.current;
    pendingLandscapeRefitRef.current = true;
    onFullscreenChange(true);
    if (container && typeof container.requestFullscreen === "function") {
      void container
        .requestFullscreen()
        .then(() => {
          try {
            const orientation = screen.orientation as unknown as {
              lock?: (mode: string) => Promise<void>;
            } | undefined;
            if (orientation && typeof orientation.lock === "function") {
              void orientation
                .lock("landscape")
                .catch(() => {})
                .finally(() => syncMapSize(true, true));
              return;
            }
          } catch {
            /* ignore */
          }
          syncMapSize(true, true);
        })
        .catch(() => {
          /* Fallback CSS fullscreen remains active */
          syncMapSize(true, true);
        });
    } else {
      try {
        const orientation = screen.orientation as unknown as {
          lock?: (mode: string) => Promise<void>;
        } | undefined;
        if (orientation && typeof orientation.lock === "function") {
          void orientation
            .lock("landscape")
            .catch(() => {})
            .finally(() => syncMapSize(true, true));
          return;
        }
      } catch {
        /* ignore */
      }
    }
    syncMapSize(true, true);
  }, [overlayRef, onFullscreenChange, syncMapSize]);

  const toggleFullscreen = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (isFullscreen) {
        exitFullscreen();
      } else {
        enterFullscreen();
      }
    },
    [isFullscreen, enterFullscreen, exitFullscreen]
  );

  useEffect(() => {
    const el = controlRef.current;
    if (el) {
      L.DomEvent.disableClickPropagation(el);
      L.DomEvent.disableScrollPropagation(el);
    }
  }, []);

  useEffect(() => {
    const handleFullscreenChange = () => {
      if (document.fullscreenElement && isFullscreen) {
        syncMapSize(pendingLandscapeRefitRef.current, true);
      } else if (!document.fullscreenElement && isFullscreen) {
        pendingLandscapeRefitRef.current = false;
        onFullscreenChange(false);
        try {
          const orientation = screen.orientation as unknown as { unlock?: () => void } | undefined;
          orientation?.unlock?.();
        } catch {
          /* ignore */
        }
        syncMapSize(false, false);
      }
    };

    const handleOrientationOrResize = () => {
      if (!isFullscreen) return;
      const { x: W, y: H } = map.getSize();
      if (pendingLandscapeRefitRef.current && W > H) {
        syncMapSize(true, true);
      } else {
        syncMapSize(false, true);
      }
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    window.addEventListener("orientationchange", handleOrientationOrResize);
    window.addEventListener("resize", handleOrientationOrResize);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      window.removeEventListener("orientationchange", handleOrientationOrResize);
      window.removeEventListener("resize", handleOrientationOrResize);
    };
  }, [map, isFullscreen, onFullscreenChange, syncMapSize]);

  useEffect(() => {
    return () => {
      cancelPendingResize();
      try {
        const orientation = screen.orientation as unknown as { unlock?: () => void } | undefined;
        orientation?.unlock?.();
      } catch {
        /* ignore */
      }
      try {
        if (document.fullscreenElement) {
          void document.exitFullscreen?.().catch(() => {});
        }
      } catch {
        /* ignore */
      }
    };
  }, [cancelPendingResize]);

  return (
    <div ref={controlRef} className="map-fullscreen-control">
      <button
        type="button"
        className="map-fullscreen-btn"
        onClick={toggleFullscreen}
        title={isFullscreen ? "Salir de pantalla completa" : "Ver mapa en pantalla completa"}
        aria-label={isFullscreen ? "Salir de pantalla completa" : "Ver mapa en pantalla completa"}
        aria-pressed={isFullscreen}
      >
        {isFullscreen ? <Minimize2 size={17} strokeWidth={2.2} /> : <Maximize2 size={17} strokeWidth={2.2} />}
      </button>
    </div>
  );
}

function CollectiveMarkers({
  isPeaks,
  showExperiences,
  collectiveData,
  experienceMarkers,
  uniquePeaks,
  pointOnlyCountries,
  getCountryStyle,
  onSelectSummit,
}: {
  isPeaks: boolean;
  showExperiences: boolean;
  collectiveData: Map<string, CollectiveSummitData>;
  experienceMarkers: ResolvedCollectiveExperienceMarker[];
  uniquePeaks: { id: string; name: string; provinces: string[]; coordinates: [number, number]; altitude: number }[];
  pointOnlyCountries: typeof countries;
  getCountryStyle: (summitId: string) => { color: string; weight: number; fillColor: string; fillOpacity: number };
  onSelectSummit: (summit: SelectedCollectiveSummit) => void;
}) {
  const map = useMap();
  const [viewport, setViewport] = useState<{ zoom: number; bounds: L.LatLngBounds | null }>(() => {
    try {
      return { zoom: map.getZoom() || 2, bounds: map.getBounds() };
    } catch {
      return { zoom: 2, bounds: null };
    }
  });

  const syncViewport = useCallback(() => {
    try {
      setViewport({ zoom: map.getZoom() || 2, bounds: map.getBounds() });
    } catch {
      /* ignore */
    }
  }, [map]);

  useMapEvents({
    zoomend: syncViewport,
    moveend: syncViewport,
  });

  const visiblePeaks = useMemo(() => {
    if (!isPeaks) return [];
    if (!viewport.bounds) return uniquePeaks;
    const padded = viewport.bounds.pad(0.25);
    return uniquePeaks.filter((p) => padded.contains(p.coordinates));
  }, [isPeaks, uniquePeaks, viewport.bounds]);

  const visibleExperiences = useMemo(() => {
    if (isPeaks || !showExperiences) return [];
    const finite = experienceMarkers.filter(
      (m) =>
        typeof m.lat === "number" &&
        typeof m.lng === "number" &&
        Number.isFinite(m.lat) &&
        Number.isFinite(m.lng)
    );
    const inBounds = viewport.bounds
      ? finite.filter((m) => viewport.bounds!.pad(0.25).contains([m.lat, m.lng]))
      : finite;
    if (inBounds.length === 0) return [];
    try {
      return clusterExperienceRecords(
        inBounds,
        (lat, lng) => map.project([lat, lng], viewport.zoom),
        { zoom: viewport.zoom, maxClusterZoom: 13 }
      );
    } catch {
      return inBounds.map((m, idx) => ({
        id: `exp-${m.id || idx}`,
        lat: m.lat,
        lng: m.lng,
        count: 1,
        records: [m],
        bounds: [
          [m.lat, m.lng],
          [m.lat, m.lng],
        ] as [[number, number], [number, number]],
      }));
    }
  }, [isPeaks, showExperiences, experienceMarkers, viewport.bounds, viewport.zoom, map]);

  const showDotForSingle = viewport.zoom < EXPERIENCE_ICON_REVEAL_ZOOM;

  return (
    <>
      {!isPeaks &&
        pointOnlyCountries.map((c) => {
          if (!c.coordinates) return null;
          const data = collectiveData.get(c.id);
          const count = data ? data.visitor_usernames.length : 0;
          const style = getCountryStyle(c.id);
          const statusClass =
            count >= 3 ? "tooltip-done" : count > 0 ? "tooltip-wishlist" : "tooltip-todo";
          return (
            <CircleMarker
              key={`point-${c.id}`}
              center={c.coordinates}
              radius={5}
              pathOptions={style}
              eventHandlers={{
                click: () => {
                  const visitors =
                    data && data.visitor_usernames.length > 0
                      ? data.visitor_usernames.map((username, i) => ({
                          id: data.visitor_ids[i],
                          username,
                          avatar: data.visitor_avatars[i],
                        }))
                      : [];
                  onSelectSummit({ id: c.id, name: c.name, visitors });
                },
              }}
            >
              <Tooltip direction="top" offset={[0, -6]} className={`summit-tooltip ${statusClass}`}>
                {count > 0
                  ? `${c.name} — ${count} ${count === 1 ? "visitante" : "visitantes"}`
                  : c.name}
              </Tooltip>
            </CircleMarker>
          );
        })}
      {visiblePeaks.map((peak) => {
        const data = collectiveData.get(peak.id);
        const count = data ? data.visitor_usernames.length : 0;
        const provText = peak.provinces.join(" / ");
        return (
          <Marker
            key={peak.id}
            position={peak.coordinates}
            icon={getCollectivePeakMarkerIcon(count)}
            zIndexOffset={count > 0 ? 500 : 100}
            eventHandlers={{
              click: () => {
                const name = `${provText}: ${peak.name}`;
                if (data && data.visitor_usernames.length > 0) {
                  const visitors = data.visitor_usernames.map((username, i) => ({
                    id: data.visitor_ids[i],
                    username,
                    avatar: data.visitor_avatars[i],
                  }));
                  onSelectSummit({ id: peak.id, name, visitors });
                } else {
                  onSelectSummit({ id: peak.id, name, visitors: [] });
                }
              },
            }}
          />
        );
      })}

      {visibleExperiences.map((cluster) => {
        if (cluster.count === 1) {
          const marker = cluster.records[0];
          const iconName = marker.resolvedIconName || "star";
          const expName = marker.resolvedName || marker.location_name || "Experiencia";

          return (
            <Marker
              key={cluster.id}
              position={[marker.lat, marker.lng]}
              icon={showDotForSingle ? getExperienceClusterIcon(1) : getExperienceIcon(iconName)}
              zIndexOffset={1000}
              eventHandlers={{
                click: () => {
                  const expRecordId = marker.experience_id
                    ? marker.sub_item_id
                      ? `${marker.experience_id}::${marker.sub_item_id}`
                      : marker.experience_id
                    : marker.id;
                  onSelectSummit({
                    id: expRecordId,
                    name: expName,
                    visitors: [
                      {
                        id: marker.user_id,
                        username: marker.profiles?.username || "",
                        avatar: marker.profiles?.avatar_url || "",
                      },
                    ],
                    isExperience: true,
                  });
                },
              }}
            >
              <Tooltip direction="top" offset={[0, showDotForSingle ? -10 : -16]} className="summit-tooltip tooltip-done">
                {marker.profiles?.username ? `${marker.profiles.username} - ${expName}` : expName}
              </Tooltip>
            </Marker>
          );
        }

        return (
          <Marker
            key={cluster.id}
            position={[cluster.lat, cluster.lng]}
            icon={getExperienceClusterIcon(cluster.count)}
            zIndexOffset={1100}
            title={`${cluster.count} experiencias en esta zona`}
            eventHandlers={{
              click: () => {
                const latSpan = Math.abs(cluster.bounds[1][0] - cluster.bounds[0][0]);
                const lngSpan = Math.abs(cluster.bounds[1][1] - cluster.bounds[0][1]);
                if (latSpan < 0.002 && lngSpan < 0.002) {
                  if (map.getZoom() >= 13) {
                    const first = cluster.records[0];
                    const expName = first.resolvedName || first.location_name || "Experiencia";
                    const expRecordId = first.experience_id
                      ? first.sub_item_id
                        ? `${first.experience_id}::${first.sub_item_id}`
                        : first.experience_id
                      : first.id;
                    const seenVisitors = new Set<string>();
                    const visitors: { id: string; username: string; avatar: string }[] = [];
                    for (const rec of cluster.records) {
                      if (!seenVisitors.has(rec.user_id)) {
                        seenVisitors.add(rec.user_id);
                        visitors.push({
                          id: rec.user_id,
                          username: rec.profiles?.username || "",
                          avatar: rec.profiles?.avatar_url || "",
                        });
                      }
                    }
                    onSelectSummit({
                      id: expRecordId,
                      name: expName,
                      visitors,
                      isExperience: true,
                    });
                  } else {
                    map.setView([cluster.lat, cluster.lng], 14, { animate: true });
                  }
                  return;
                }
                map.fitBounds(cluster.bounds, {
                  padding: [64, 64],
                  maxZoom: Math.min(15, Math.max(Math.round(map.getZoom()) + 3, 7)),
                  animate: true,
                });
              },
            }}
          >
            <Tooltip direction="top" offset={[0, -10]} className="summit-tooltip tooltip-done">
              {`${cluster.count} experiencias en esta zona`}
            </Tooltip>
          </Marker>
        );
      })}
    </>
  );
}

export function CollectiveMap({ onClose, scope: propScope, onScopeChange, mode = "countries" }: Props) {
  useScrollLock(true);
  const keepBuffer = useMemo(() => getAdaptiveKeepBuffer(), []);
  const inertiaOptions = useMemo(() => getAdaptiveInertiaOptions(), []);
  const tileEventHandlers = useMemo(() => createTileRetryHandlers(), []);
  const { session } = useAuth();
  const [internalScope, setInternalScope] = useState<"all" | "following">("all");
  const scope = propScope !== undefined ? propScope : internalScope;
  const [authOpen, setAuthOpen] = useState<"login" | "register" | null>(null);

  const toggleScope = () => {
    if (!session) {
      setAuthOpen("login");
      return;
    }
    const next = scope === "following" ? "all" : "following";
    if (onScopeChange) {
      onScopeChange(next);
    } else {
      setInternalScope(next);
    }
  };

  const isPeaks = mode === "peaks";
  const [worldGeo, setWorldGeo] = useState<FeatureCollection | null>(() => getCachedWorldGeo());
  const [spainGeo, setSpainGeo] = useState<FeatureCollection | null>(() => getCachedSpainGeo());
  const [collectiveData, setCollectiveData] = useState<Map<string, CollectiveSummitData>>(new Map());
  const [loading, setLoading] = useState(true);
  // Recreate Canvas renderer whenever <MapContainer> unmounts/remounts (loading flips, mode or scope changes)
  const canvasRenderer = useMemo(
    () => createAdaptiveCanvasRenderer("collective"),
    [isPeaks, scope, loading]
  );

  const [selectedSummit, setSelectedSummit] = useState<SelectedCollectiveSummit | null>(null);
  const [expandedVisitors, setExpandedVisitors] = useState(false);
  const [searchedId, setSearchedId] = useState<string | null>(null);
  const [showExperiences, setShowExperiences] = useState(false);
  const [experienceMarkers, setExperienceMarkers] = useState<ResolvedCollectiveExperienceMarker[]>([]);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const overlayRef = useRef<HTMLDivElement>(null);
  const exitFullscreenRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    setExpandedVisitors(false);
  }, [selectedSummit?.id]);

  useEffect(() => {
    if (isPeaks && isFullscreen) {
      setIsFullscreen(false);
    }
  }, [isPeaks, isFullscreen]);

  const layerRefs = useRef(new Map<string, L.Path>());
  const searchTimeoutRef = useRef<NodeJS.Timeout>(null);
  const hoverTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentHoveredIdRef = useRef<string | null>(null);
  const searchedIdRef = useRef<string | null>(null);
  searchedIdRef.current = searchedId;

  useEffect(() => {
    if (isPeaks) {
      if (!spainGeo) {
        fetchSpainGeo().then(setSpainGeo).catch(() => setSpainGeo(null));
      }
    } else if (!worldGeo) {
      fetchWorldGeo().then(setWorldGeo).catch(() => setWorldGeo(null));
    }
  }, [isPeaks, spainGeo, worldGeo]);

  useEffect(() => {
    let cancelled = false;
    async function fetchSummits() {
      if (!supabase) {
        if (!cancelled) setLoading(false);
        return;
      }
      setLoading(true);
      setSelectedSummit(null);
      setSearchedId(null);
      layerRefs.current.clear();

      const { data, error } = await supabase.rpc("get_collective_summits", {
        p_mode: isPeaks ? "peaks" : "countries",
        p_following_only: scope === "following",
      });

      if (cancelled) return;
      if (error) {
        console.error("Error fetching collective summits:", error);
        setLoading(false);
        return;
      }
      const map = new Map<string, CollectiveSummitData>();
      if (data) {
        for (const row of data as CollectiveSummitData[]) {
          map.set(row.summit_id, row);
        }
      }
      setCollectiveData(map);
      setLoading(false);
    }
    fetchSummits();
    return () => {
      cancelled = true;
    };
  }, [scope, isPeaks]);

  useEffect(() => {
    let cancelled = false;
    async function fetchExperiences() {
      if (isPeaks || !showExperiences || !supabase) {
        if (!cancelled) setExperienceMarkers([]);
        return;
      }

      let allowedUserIds: string[] | null = null;
      if (scope === "following") {
        if (session) {
          const { data: following } = await supabase
            .from("connections")
            .select("following_id")
            .eq("follower_id", session.user.id)
            .eq("status", "accepted");
          if (cancelled) return;
          if (following && following.length > 0) {
            allowedUserIds = following.map((f) => f.following_id);
            allowedUserIds.push(session.user.id);
          } else {
            allowedUserIds = [session.user.id];
          }
        } else {
          allowedUserIds = [];
        }
      }

      if (allowedUserIds !== null && allowedUserIds.length === 0) {
        if (!cancelled) setExperienceMarkers([]);
        return;
      }

      let query = supabase
        .from("experience_records")
        .select("id, lat, lng, location_name, user_id, experience_id, sub_item_id, is_wishlist")
        .not("lat", "is", null)
        .not("lng", "is", null)
        .or("is_wishlist.is.null,is_wishlist.eq.false");

      if (allowedUserIds && allowedUserIds.length > 0) {
        query = query.in("user_id", allowedUserIds);
      }

      const { data, error } = await query;
      if (cancelled) return;
      if (error) {
        console.error("Error fetching experiences:", error);
        return;
      }

      if (data && data.length > 0) {
        const userIds = [...new Set(data.map((d) => d.user_id))];
        let profilesQuery = supabase
          .from("profiles")
          .select("id, username, avatar_url, is_public, is_test")
          .in("id", userIds);

        if (scope === "all") {
          if (session?.user?.id) {
            profilesQuery = profilesQuery.or(`is_public.eq.true,id.eq.${session.user.id}`);
          } else {
            profilesQuery = profilesQuery.eq("is_public", true);
          }
        }

        const [profilesRes, hiddenRes, customExpRes, customCatRes] = await Promise.all([
          profilesQuery,
          supabase
            .from("hidden_items")
            .select("user_id, item_id, item_type")
            .in("user_id", userIds),
          supabase
            .from("custom_experiences")
            .select("id, user_id, name, category_id, static_category_id, icon_name, sub_items")
            .in("user_id", userIds),
          supabase
            .from("custom_experience_categories")
            .select("id, user_id, icon_name")
            .in("user_id", userIds),
        ]);

        if (cancelled) return;
        if (profilesRes.error) {
          console.error("Error fetching profiles:", profilesRes.error);
          return;
        }

        const profilesMap = new Map();
        if (profilesRes.data) {
          for (const p of profilesRes.data) {
            if (!p.is_test) {
              profilesMap.set(p.id, p);
            }
          }
        }

        const markers = resolveCollectiveExperienceMarkers({
          records: data,
          profilesMap,
          hiddenItems: hiddenRes.data || [],
          customExperiences: customExpRes.data || [],
          customCategories: customCatRes.data || [],
        });
        setExperienceMarkers(markers);
      } else {
        setExperienceMarkers([]);
      }
    }
    fetchExperiences();
    return () => {
      cancelled = true;
    };
  }, [scope, showExperiences, session?.user?.id, isPeaks]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (authOpen) return;
      if (selectedSummit) {
        setSelectedSummit(null);
        return;
      }
      if (isFullscreen) {
        exitFullscreenRef.current?.();
        return;
      }
      onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [authOpen, selectedSummit, isFullscreen, onClose]);

  const getVisitorCount = useCallback(
    (summitId: string) => {
      const data = collectiveData.get(summitId);
      return data ? data.visitor_usernames.length : 0;
    },
    [collectiveData]
  );

  const getStyle = useCallback(
    (summitId: string) => {
      const count = getVisitorCount(summitId);
      let color, weight, fillColor, fillOpacity;

      if (count === 0) {
        if (isPeaks) {
          color = "#6f9488";
          weight = 1.25;
          fillColor = "#ebf2ee";
          fillOpacity = 0.55;
        } else {
          color = "#c4bfb6";
          weight = 0.8;
          fillColor = "#e8e4df";
          fillOpacity = 0.4;
        }
      } else if (count === 1) {
        color = "#8c3a25";
        weight = 1.5;
        fillColor = "#c75a3a";
        fillOpacity = 0.75;
      } else if (count === 2) {
        if (isPeaks) {
          color = "#3d735f";
          weight = 1.35;
          fillColor = "#bcd4c8";
          fillOpacity = 0.75;
        } else {
          color = "#9583ad";
          weight = 1.15;
          fillColor = "#c5b3da";
          fillOpacity = 0.65;
        }
      } else {
        if (isPeaks) {
          color = "#18342d";
          weight = 1.6;
          fillColor = "#5c9b7d";
          fillOpacity = 0.85;
        } else {
          color = "#4a2878";
          weight = 1.5;
          fillColor = "#7b52ab";
          fillOpacity = 0.8;
        }
      }

      return { color, weight, fillColor, fillOpacity };
    },
    [getVisitorCount, isPeaks]
  );

  const clearHoverState = useCallback(() => {
    if (hoverTimeoutRef.current) {
      clearTimeout(hoverTimeoutRef.current);
      hoverTimeoutRef.current = null;
    }
    if (currentHoveredIdRef.current) {
      const prevId = currentHoveredIdRef.current;
      currentHoveredIdRef.current = null;
      const prevLayer = layerRefs.current.get(prevId);
      if (prevLayer) {
        const prevPeak = isPeaks ? peakByCode[prevId] : null;
        const prevSummitId = prevPeak ? prevPeak.id : prevId;
        const style = getStyle(prevSummitId);
        prevLayer.setStyle({ weight: style.weight, fillOpacity: style.fillOpacity });
        safeCloseTooltip(prevLayer);
      }
    }
  }, [getStyle, isPeaks]);

  useEffect(() => {
    return () => {
      if (hoverTimeoutRef.current) {
        clearTimeout(hoverTimeoutRef.current);
        hoverTimeoutRef.current = null;
      }
    };
  }, []);

  const geoStyle = useCallback(
    (f: any) => {
      if (isPeaks) {
        const peak = peakByCode[String(f?.properties?.Codigo ?? "")];
        if (!peak) {
          return { color: "#6f9488", weight: 1.25, fillColor: "#ebf2ee", fillOpacity: 0.55 };
        }
        return getStyle(peak.id);
      }
      const country = resolveCountryFromFeature(f as any);
      const summitId = country ? country.id : "";
      if (!summitId) {
        return { color: "#c4bfb6", weight: 0.8, fillColor: "#e8e4df", fillOpacity: 0.4 };
      }
      return getStyle(summitId);
    },
    [isPeaks, getStyle]
  );

  useEffect(() => {
    layerRefs.current.forEach((layer) => {
      const feature = (layer as any).feature;
      if (feature) {
        layer.setStyle(geoStyle(feature));
      }
    });
  }, [geoStyle]);

  const attachInteractiveHandlers = useCallback(
    (pathLayer: Path, layerKey: string, summitId: string, name: string, tooltipText: string, count: number) => {
      layerRefs.current.set(layerKey, pathLayer);
      const statusClass = count >= 3 ? "tooltip-done" : count > 0 ? "tooltip-wishlist" : "tooltip-todo";

      pathLayer.bindTooltip(tooltipText, {
        sticky: true,
        className: `summit-tooltip ${statusClass}`,
      });
      pathLayer.off("mouseover", (pathLayer as any)._openTooltip);

      pathLayer.on("click", () => {
        const data = collectiveData.get(summitId);
        if (data && data.visitor_usernames.length > 0) {
          const visitors = data.visitor_usernames.map((username, i) => ({
            id: data.visitor_ids[i],
            username,
            avatar: data.visitor_avatars[i],
          }));
          setSelectedSummit({ id: summitId, name, visitors });
        } else {
          setSelectedSummit({ id: summitId, name, visitors: [] });
        }
      });

      pathLayer.on("mouseover", (e: L.LeafletMouseEvent) => {
        if (searchedIdRef.current === layerKey) return;
        const map = (pathLayer as any)._map;
        if (!map || map._isWheeling || map._animatingZoom || (map.dragging && map.dragging.moving())) return;

        if (hoverTimeoutRef.current) {
          clearTimeout(hoverTimeoutRef.current);
          hoverTimeoutRef.current = null;
        }

        if (currentHoveredIdRef.current && currentHoveredIdRef.current !== layerKey) {
          const prevKey = currentHoveredIdRef.current;
          currentHoveredIdRef.current = null;
          const prevLayer = layerRefs.current.get(prevKey);
          if (prevLayer) {
            const prevPeak = isPeaks ? peakByCode[prevKey] : null;
            const prevSummitId = prevPeak ? prevPeak.id : prevKey;
            const s = getStyle(prevSummitId);
            prevLayer.setStyle({ weight: s.weight, fillOpacity: s.fillOpacity });
            safeCloseTooltip(prevLayer);
          }
        }

        const latlng = e.latlng;
        hoverTimeoutRef.current = setTimeout(() => {
          hoverTimeoutRef.current = null;
          const currentMap = (pathLayer as any)._map;
          if (!currentMap || currentMap._isWheeling || currentMap._animatingZoom || (currentMap.dragging && currentMap.dragging.moving())) {
            return;
          }

          currentHoveredIdRef.current = layerKey;
          const style = getStyle(summitId);
          pathLayer.setStyle({ weight: 2.5, fillOpacity: Math.min(style.fillOpacity + 0.15, 1) });
          if (latlng && typeof pathLayer.openTooltip === "function") {
            pathLayer.openTooltip(latlng);
          }
        }, 80);
      });

      pathLayer.on("mouseout", () => {
        if (hoverTimeoutRef.current) {
          clearTimeout(hoverTimeoutRef.current);
          hoverTimeoutRef.current = null;
        }
        if (searchedIdRef.current === layerKey) return;
        if (layerKey === currentHoveredIdRef.current) {
          currentHoveredIdRef.current = null;
          const style = getStyle(summitId);
          pathLayer.setStyle({ weight: style.weight, fillOpacity: style.fillOpacity });
          safeCloseTooltip(pathLayer);
        }
      });
    },
    [collectiveData, getStyle, isPeaks]
  );

  const onEachFeature = useCallback(
    (f: any, layer: L.Layer) => {
      if (isPeaks) {
        const peak = peakByCode[String(f?.properties?.Codigo ?? "")];
        if (!peak) return;
        const count = getVisitorCount(peak.id);
        const name = `${peak.province}: ${peak.name}`;
        const tooltipText =
          count > 0 ? `${name} — ${count} ${count === 1 ? "escalador" : "escaladores"}` : name;
        attachInteractiveHandlers(layer as Path, peak.code, peak.id, name, tooltipText, count);
      } else {
        const country = resolveCountryFromFeature(f as any);
        if (!country) return;
        const count = getVisitorCount(country.id);
        const tooltipText =
          count > 0 ? `${country.name} — ${count} ${count === 1 ? "visitante" : "visitantes"}` : country.name;
        attachInteractiveHandlers(layer as Path, country.id, country.id, country.name, tooltipText, count);
      }
    },
    [isPeaks, getVisitorCount, attachInteractiveHandlers]
  );

  const boundsCacheRef = useRef(new Map<string, L.LatLngBounds | undefined>());

  const { worldFeatureMap, pointOnlyCountries } = useMemo(() => {
    boundsCacheRef.current.clear();
    const map = new Map<string, { feature: any; areaScore: number; bounds: L.LatLngBounds | undefined }>();
    if (worldGeo) {
      for (const f of worldGeo.features) {
        const country = resolveCountryFromFeature(f as any);
        if (!country) continue;
        const b = getLargestPolygonBounds(f);
        const areaScore = b
          ? Math.abs(b.getNorth() - b.getSouth()) * Math.abs(b.getEast() - b.getWest())
          : 0;
        const prev = map.get(country.id);
        if (!prev || areaScore > prev.areaScore) {
          map.set(country.id, { feature: f, areaScore, bounds: b });
        }
      }
    }
    const missing = worldGeo
      ? countries.filter((c) => Boolean(c.coordinates) && !map.has(c.id))
      : [];
    return { worldFeatureMap: map, pointOnlyCountries: missing };
  }, [worldGeo]);

  useEffect(() => {
    boundsCacheRef.current.clear();
  }, [spainGeo]);

  const searchItems = useMemo<SearchItem[]>(() => {
    if (isPeaks) {
      return peakEntries.map((peak) => ({
        id: peak.code,
        name: peak.name,
        nameLocal: peak.province,
        type: "peak",
        coordinates: peak.coordinates,
        getBounds: () => {
          const cacheKey = `peak:${peak.id}`;
          if (boundsCacheRef.current.has(cacheKey)) {
            return boundsCacheRef.current.get(cacheKey);
          }
          let computed: L.LatLngBounds | undefined;
          if (spainGeo) {
            const relatedCodes = peakEntries.filter((p) => p.id === peak.id).map((p) => p.code);
            const relatedFeatures = spainGeo.features.filter((f) =>
              relatedCodes.includes(String(f.properties?.Codigo ?? ""))
            );
            if (relatedFeatures.length > 0) {
              computed = L.geoJSON(relatedFeatures as any).getBounds();
            }
          }
          boundsCacheRef.current.set(cacheKey, computed);
          return computed;
        },
      }));
    }

    return countries.map((c) => ({
      id: c.id,
      name: c.name,
      type: "country",
      coordinates: c.coordinates,
      bounds: worldFeatureMap.get(c.id)?.bounds,
    }));
  }, [isPeaks, spainGeo, worldFeatureMap]);

  const handleSearchSelect = useCallback(
    (item: SearchItem) => {
      if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
      setSearchedId(item.id);
      layerRefs.current.get(item.id)?.bringToFront();

      if (isPeaks) {
        const peak = peakByCode[item.id] || peakEntries.find((p) => p.id === item.id);
        const summitId = peak ? peak.id : item.id;
        const data = collectiveData.get(summitId);
        const name = peak ? `${peak.province}: ${peak.name}` : item.name;
        const visitors =
          data && data.visitor_usernames.length > 0
            ? data.visitor_usernames.map((username, i) => ({
                id: data.visitor_ids[i],
                username,
                avatar: data.visitor_avatars[i],
              }))
            : [];
        setSelectedSummit({ id: summitId, name, visitors });
      } else {
        const data = collectiveData.get(item.id);
        const visitors =
          data && data.visitor_usernames.length > 0
            ? data.visitor_usernames.map((username, i) => ({
                id: data.visitor_ids[i],
                username,
                avatar: data.visitor_avatars[i],
              }))
            : [];
        setSelectedSummit({ id: item.id, name: item.name, visitors });
      }

      searchTimeoutRef.current = setTimeout(() => {
        setSearchedId(null);
      }, 1800);
    },
    [isPeaks, collectiveData]
  );

  useEffect(() => {
    return () => {
      if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    };
  }, []);

  const uniquePeaks = useMemo(() => {
    if (!isPeaks) return [];
    const map = new Map<
      string,
      { id: string; name: string; provinces: string[]; coordinates: [number, number]; altitude: number }
    >();
    for (const p of peakEntries) {
      const existing = map.get(p.id);
      if (existing) {
        if (!existing.provinces.includes(p.province)) {
          existing.provinces.push(p.province);
        }
      } else {
        map.set(p.id, {
          id: p.id,
          name: p.name,
          provinces: [p.province],
          coordinates: p.coordinates,
          altitude: p.altitude,
        });
      }
    }
    return Array.from(map.values());
  }, [isPeaks]);

  const totalVisited = collectiveData.size;
  const allVisitors = useMemo(() => {
    const set = new Set<string>();
    collectiveData.forEach((data) => {
      data.visitor_usernames.forEach((u) => set.add(u));
    });
    return set.size;
  }, [collectiveData]);

  const statsText = loading
    ? "Cargando..."
    : isPeaks
      ? `${totalVisited} ${totalVisited === 1 ? "pico" : "picos"} · ${allVisitors} ${
          allVisitors === 1 ? "escalador" : "escaladores"
        }`
      : `${totalVisited} ${totalVisited === 1 ? "país" : "países"} · ${allVisitors} ${
          allVisitors === 1 ? "viajero" : "viajeros"
        }`;

  return (
    <div
      ref={overlayRef}
      className={`collective-map-overlay ${isPeaks ? "mode-peaks" : "mode-countries"}${
        isFullscreen ? " collective-map-overlay--fullscreen" : ""
      }`}
    >
      <div className="collective-map-header">
        <div className="collective-map-header-left">
          <h2>Mapa Colectivo</h2>
          <span className="collective-map-stats">{statsText}</span>
        </div>

        <div className="collective-map-toggles">
          <button
            type="button"
            className={`social-following-btn ${scope === "following" ? "social-following-btn--active" : ""}`}
            onClick={toggleScope}
            title={scope === "following" ? "Ver mapa colectivo global" : "Ver solo a quienes sigues"}
            aria-pressed={scope === "following"}
          >
            <UserRoundCheck size={14} className="social-following-icon" />
            <span>Siguiendo</span>
          </button>
        </div>

        <button className="collective-map-close" onClick={onClose} aria-label="Cerrar mapa colectivo">
          <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      <div className="collective-map-container">
        {loading ? (
          <div className="collective-map-loading">
            <div className="collective-map-spinner" />
            <p>Cargando datos colectivos...</p>
          </div>
        ) : (
          <MapContainer
            key={isPeaks ? "map-peaks" : "map-countries"}
            className={isPeaks ? "map" : "map map-world"}
            center={isPeaks ? [40.4168, -3.7038] : [20, 0]}
            zoom={isPeaks ? 5 : 2}
            zoomControl={false}
            renderer={canvasRenderer}
            preferCanvas={true}
            scrollWheelZoom={true}
            worldCopyJump={false}
            zoomSnap={isPeaks ? 1 : 0}
            zoomDelta={isPeaks ? 1 : 0.5}
            wheelPxPerZoomLevel={60}
            wheelDebounceTime={25}
            inertia={inertiaOptions.inertia}
            inertiaDeceleration={inertiaOptions.inertiaDeceleration}
            inertiaMaxSpeed={inertiaOptions.inertiaMaxSpeed}
            easeLinearity={inertiaOptions.easeLinearity}
            bounceAtZoomLimits={false}
            minZoom={isPeaks ? 5 : 0}
            maxZoom={isPeaks ? 10 : 12}
            maxBounds={isPeaks ? [[26.0, -19.8], [47.5, 11.0]] : WORLD_MAX_BOUNDS}
            maxBoundsViscosity={isPeaks ? 0.5 : 1.0}
          >
            {!isPeaks && <CollectiveWorldBoundsGuard isFullscreen={isFullscreen} />}
            {!isPeaks && <AntimeridianTileMask />}
            {!isPeaks && (
              <CollectiveFullscreenControl
                overlayRef={overlayRef}
                isFullscreen={isFullscreen}
                onFullscreenChange={setIsFullscreen}
                exitRef={exitFullscreenRef}
              />
            )}
            <MapZoomListener onInteractionStart={clearHoverState} />
            <SweepOverlay searchedId={searchedId} layerRefs={layerRefs} />
            {isPeaks ? <FitSpain persistSessionState={false} /> : <FitWorld persistSessionState={false} useCoverMinZoom />}
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
              url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
              crossOrigin="anonymous"
              minZoom={isPeaks ? 4 : 0}
              minNativeZoom={isPeaks ? undefined : 1}
              maxZoom={isPeaks ? 10 : 12}
              noWrap={!isPeaks}
              bounds={isPeaks ? undefined : WORLD_TILE_BOUNDS}
              keepBuffer={keepBuffer}
              updateWhenIdle={false}
              updateInterval={50}
              maxNativeZoom={19}
              updateWhenZooming={isMobileOrTablet() ? undefined : false}
              eventHandlers={tileEventHandlers}
            />
            {isPeaks && spainGeo && (
              <GeoJSON
                key="collective-spain"
                data={spainGeo}
                style={geoStyle}
                onEachFeature={onEachFeature}
              />
            )}
            {!isPeaks && worldGeo && (
              <GeoJSON
                key="collective-countries"
                data={worldGeo}
                style={geoStyle}
                onEachFeature={onEachFeature}
              />
            )}

            <CollectiveMarkers
              isPeaks={isPeaks}
              showExperiences={showExperiences}
              collectiveData={collectiveData}
              experienceMarkers={experienceMarkers}
              uniquePeaks={uniquePeaks}
              pointOnlyCountries={pointOnlyCountries}
              getCountryStyle={getStyle}
              onSelectSummit={setSelectedSummit}
            />

            <MapSearchControl
              items={searchItems}
              onSelect={handleSearchSelect}
              placeholder={isPeaks ? "Buscar pico o provincia..." : "Buscar país..."}
            />

            {!isPeaks && (
              <ExperiencesToggleControl
                showExperiences={showExperiences}
                setShowExperiences={setShowExperiences}
              />
            )}
          </MapContainer>
        )}

        <div className="collective-map-legend">
          <span>
            <i className="collective-legend-dot collective-legend-dot--3plus" /> 3+{" "}
            {isPeaks ? "escaladores" : "visitantes"}
          </span>
          <span>
            <i className="collective-legend-dot collective-legend-dot--2" /> 2{" "}
            {isPeaks ? "escaladores" : "visitantes"}
          </span>
          <span>
            <i className="collective-legend-dot collective-legend-dot--1" /> 1{" "}
            {isPeaks ? "escalador" : "visitante"}
          </span>
          <span>
            <i className="collective-legend-dot collective-legend-dot--none" />{" "}
            {isPeaks ? "Sin ascender" : "Sin visitar"}
          </span>
        </div>

        {selectedSummit && isFullscreen && !expandedVisitors ? (
          <CollectiveFullscreenCard
            selectedSummit={selectedSummit}
            isPeaks={isPeaks}
            scope={scope}
            onExpand={() => setExpandedVisitors(true)}
            onClose={() => setSelectedSummit(null)}
          />
        ) : (
          selectedSummit && (
            <CollectiveVisitorsPanel
              selectedSummit={selectedSummit}
              isPeaks={isPeaks}
              scope={scope}
              onClose={() => {
                setExpandedVisitors(false);
                setSelectedSummit(null);
              }}
            />
          )
        )}
      </div>

      {authOpen && <AuthDialog onClose={() => setAuthOpen(null)} initialTab={authOpen} />}
    </div>
  );
}
