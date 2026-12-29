"use client";

import L, { Path } from "leaflet";
import {
  MapContainer,
  TileLayer,
  GeoJSON,
  Marker,
  useMap,
  useMapEvents,
} from "react-leaflet";
import { useCallback, useEffect, useMemo, useRef, useState, memo } from "react";
import type { FeatureCollection } from "geojson";
import { countries, resolveCountryFromFeature, type Country } from "@/data/countries";
import { isMobileOrTablet } from "@/lib/device-utils";
import {
  createAdaptiveCanvasRenderer,
  getAdaptiveInertiaOptions,
  getAdaptiveKeepBuffer,
} from "@/lib/leaflet-canvas-patch";
import { fetchWorldGeo, getCachedWorldGeo, getLargestPolygonBounds } from "@/lib/geo-loader";
import {
  FitWorld,
  WORLD_CENTER_LNG,
  WORLD_EAST_LNG,
  WORLD_MAX_BOUNDS,
  WORLD_NORTH_LAT,
  WORLD_SOUTH_LAT,
  WORLD_TILE_BOUNDS,
  WORLD_WEST_LNG,
  computeContainMinZoom,
} from "@/lib/leaflet-bounds";
import {
  EXPERIENCE_ICON_REVEAL_ZOOM,
  clusterExperienceRecords,
} from "@/lib/experience-clustering";
import { getExperienceClusterIcon, getExperienceIcon, getWorldMarkerIcons } from "@/lib/leaflet-icons";
import {
  AntimeridianTileMask,
  createTileRetryHandlers,
  HoverHighlightBridge,
  MapActiveSynchronizer,
  MapInvalidator,
  MapTileWakeup,
  MapZoomListener,
  safeCloseTooltip,
} from "./maps/map-lifecycle";
import { MapSearchControl, type SearchItem } from "./map-search";
import { LocationSearch } from "./location-search";
import { SweepOverlay } from "./sweep-overlay";
import { Maximize2, Minimize2, Search, X } from "lucide-react";
import { lockScroll, unlockScroll } from "@/lib/scroll-lock";

if (typeof window !== "undefined") {
  fetchWorldGeo().catch(() => {});
}

function WorldVerticalBoundsGuard() {
  const map = useMap();

  useEffect(() => {
    let isSyncing = false;

    const syncBounds = () => {
      if (isSyncing) return;
      const { x: W, y: H } = map.getSize();
      if (W <= 0 || H <= 0) return;

      isSyncing = true;
      try {
        const minZ = computeContainMinZoom(W, H);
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
  }, [map]);

  return null;
}

type Props = {
  completed: Set<string>;
  wishlist: Set<string>;
  onInformation: (country: Country) => void;
  onComplete: (country: Country) => void;
  diffMode?: boolean;
  diffOnlyViewer?: Set<string>;
  diffOnlyTarget?: Set<string>;
  diffBoth?: Set<string>;
  activeId?: string;
  experiencesMode?: boolean;
  experienceRecords?: any[];
  selectingLocation?: boolean;
  onMapClick?: (lat: number, lng: number, placeName?: string) => void;
  onCancelSelectingLocation?: () => void;
  onExperienceClick?: (record: any) => void;
  onAddExperience?: () => void;
  panelOpen?: boolean;
  hasCompareButton?: boolean;
  isActive?: boolean;
  isReadOnly?: boolean;
};

function ExperienceMapClickListener({
  onMapClick,
  selectingLocation,
}: {
  onMapClick?: (lat: number, lng: number, placeName?: string) => void;
  selectingLocation?: boolean;
}) {
  const onMapClickRef = useRef(onMapClick);
  const selectingLocationRef = useRef(selectingLocation);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    onMapClickRef.current = onMapClick;
    selectingLocationRef.current = selectingLocation;
  }, [onMapClick, selectingLocation]);

  useEffect(() => {
    if (!selectingLocation && abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, [selectingLocation]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const map = useMapEvents({
    click(e) {
      if (onMapClickRef.current && selectingLocationRef.current) {
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;

        fetch(
          `/api/geocoding?type=reverse&lat=${encodeURIComponent(String(e.latlng.lat))}&lng=${encodeURIComponent(String(e.latlng.lng))}`,
          { signal: controller.signal }
        )
          .then((res) => {
            if (!res.ok) throw new Error("Geocoding proxy error");
            return res.json();
          })
          .then((data) => {
            if (controller.signal.aborted) return;
            if (data.error) throw new Error("Nominatim error");
            const placeName =
              data.address?.city ||
              data.address?.town ||
              data.address?.village ||
              data.address?.county ||
              data.address?.state ||
              data.name ||
              undefined;
            onMapClickRef.current?.(e.latlng.lat, e.latlng.lng, placeName);
          })
          .catch(() => {
            if (controller.signal.aborted) return;
            fetch(
              `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${e.latlng.lat}&longitude=${e.latlng.lng}&localityLanguage=es`,
              { signal: controller.signal }
            )
              .then((res) => res.json())
              .then((data) => {
                if (controller.signal.aborted) return;
                const placeName =
                  data.locality || data.city || data.principalSubdivision || data.countryName || undefined;
                onMapClickRef.current?.(e.latlng.lat, e.latlng.lng, placeName);
              })
              .catch(() => {
                if (!controller.signal.aborted) {
                  onMapClickRef.current?.(e.latlng.lat, e.latlng.lng);
                }
              });
          });
      }
    },
  });

  useEffect(() => {
    const container = map.getContainer();
    container.style.cursor = selectingLocation ? "crosshair" : "";
  }, [selectingLocation, map]);

  return null;
}

const CountryMarker = memo(function CountryMarker({
  country,
  icon,
  selectingLocation,
  onClick,
}: {
  country: Country;
  icon: L.DivIcon;
  selectingLocation?: boolean;
  onClick: (country: Country) => void;
}) {
  const eventHandlers = useMemo(
    () => ({
      click: () => onClick(country),
    }),
    [onClick, country]
  );

  return (
    <Marker
      position={country.coordinates!}
      icon={icon}
      interactive={!selectingLocation}
      eventHandlers={eventHandlers}
    />
  );
});

function CountryMarkersLayer({
  showCountryMarkers,
  countriesWithCoords,
  polygonCountryIds,
  diffMode,
  diffOnlyViewer,
  diffOnlyTarget,
  diffBoth,
  completed,
  wishlist,
  selectingLocation,
  onInformation,
}: {
  showCountryMarkers: boolean;
  countriesWithCoords: Country[];
  polygonCountryIds: Set<string>;
  diffMode?: boolean;
  diffOnlyViewer?: Set<string>;
  diffOnlyTarget?: Set<string>;
  diffBoth?: Set<string>;
  completed: Set<string>;
  wishlist: Set<string>;
  selectingLocation?: boolean;
  onInformation: (country: Country) => void;
}) {
  const map = useMap();
  const [viewport, setViewport] = useState<{ zoom: number; bounds: L.LatLngBounds | null }>(() => {
    try {
      return { zoom: map.getZoom() || 0, bounds: map.getBounds() };
    } catch {
      return { zoom: 0, bounds: null };
    }
  });

  const syncViewport = useCallback(() => {
    try {
      const nextZoom = map.getZoom() || 0;
      setViewport((prev) => {
        if (prev.zoom < 6 && nextZoom < 6) return prev;
        return { zoom: nextZoom, bounds: map.getBounds() };
      });
    } catch {
      /* ignore */
    }
  }, [map]);

  useMapEvents({
    zoomend: syncViewport,
    moveend: syncViewport,
  });

  const selectingLocationRef = useRef(selectingLocation);
  selectingLocationRef.current = selectingLocation;
  const onInformationRef = useRef(onInformation);
  onInformationRef.current = onInformation;

  const handleCountryClick = useCallback((c: Country) => {
    if (selectingLocationRef.current) return;
    onInformationRef.current(c);
  }, []);

  const visibleCountries = useMemo(() => {
    if (!showCountryMarkers) return [];
    const zoomOk = viewport.zoom >= 6;
    const padded = viewport.bounds ? viewport.bounds.pad(0.25) : null;
    return countriesWithCoords.filter((c) => {
      if (!c.coordinates) return false;
      const hasPolygon = polygonCountryIds.has(c.id);
      if (hasPolygon && !zoomOk) return false;
      return !padded || padded.contains(c.coordinates);
    });
  }, [showCountryMarkers, viewport, countriesWithCoords, polygonCountryIds]);

  if (visibleCountries.length === 0) {
    return null;
  }

  const icons = getWorldMarkerIcons();

  return (
    <>
      {visibleCountries.map((c) => {
        const icon = diffMode
          ? diffOnlyViewer?.has(c.id)
            ? icons.diffOnlyMe
            : diffOnlyTarget?.has(c.id)
              ? icons.diffOnlyThem
              : diffBoth?.has(c.id)
                ? icons.diffBoth
                : icons.diffNone
          : completed.has(c.id)
            ? icons.done
            : wishlist.has(c.id)
              ? icons.wishlist
              : icons.todo;
        return (
          <CountryMarker
            key={c.id}
            country={c}
            icon={icon}
            selectingLocation={selectingLocation}
            onClick={handleCountryClick}
          />
        );
      })}
    </>
  );
}

function ExperienceMarkersLayer({
  experienceRecords,
  onExperienceClick,
  experiencesMode,
  selectingLocation,
}: {
  experienceRecords: any[];
  onExperienceClick?: (record: any) => void;
  experiencesMode?: boolean;
  selectingLocation?: boolean;
}) {
  const map = useMap();
  const [viewport, setViewport] = useState<{ zoom: number; bounds: L.LatLngBounds | null }>(() => {
    try {
      return { zoom: map.getZoom() || 2, bounds: map.getBounds() };
    } catch {
      return { zoom: 2, bounds: null };
    }
  });

  const finiteRecords = useMemo(
    () =>
      (experienceRecords || []).filter(
        (r) =>
          !r?.is_wishlist &&
          typeof r?.lat === "number" &&
          typeof r?.lng === "number" &&
          Number.isFinite(r.lat) &&
          Number.isFinite(r.lng)
      ),
    [experienceRecords]
  );

  const syncViewport = useCallback(() => {
    try {
      const nextZoom = map.getZoom() || 2;
      const nextBounds = map.getBounds();
      setViewport((prev) => {
        if (prev.zoom === nextZoom && finiteRecords.length <= 25) {
          return prev;
        }
        return { zoom: nextZoom, bounds: nextBounds };
      });
    } catch {
      /* ignore */
    }
  }, [map, finiteRecords.length]);

  useMapEvents({
    zoomend: syncViewport,
    moveend: syncViewport,
  });

  const visibleRecords = useMemo(() => {
    if (!experiencesMode || !experienceRecords.length) return [];
    if (!finiteRecords.length) return [];
    if (finiteRecords.length <= 25 || !viewport.bounds) return finiteRecords;
    const padded = viewport.bounds.pad(0.25);
    return finiteRecords.filter((r) => padded.contains([r.lat, r.lng]));
  }, [experiencesMode, experienceRecords.length, finiteRecords, viewport.bounds]);

  const clusteredMarkers = useMemo(() => {
    if (visibleRecords.length === 0) return [];
    try {
      return clusterExperienceRecords(
        visibleRecords,
        (lat, lng) => map.project([lat, lng], viewport.zoom),
        { zoom: viewport.zoom, maxClusterZoom: 13 }
      );
    } catch {
      return visibleRecords.map((r, idx) => ({
        id: `exp-${r.id || idx}`,
        lat: r.lat,
        lng: r.lng,
        count: 1,
        records: [r],
        bounds: [
          [r.lat, r.lng],
          [r.lat, r.lng],
        ] as [[number, number], [number, number]],
      }));
    }
  }, [visibleRecords, map, viewport.zoom]);

  const showDotForSingle = viewport.zoom < EXPERIENCE_ICON_REVEAL_ZOOM;

  return (
    <>
      {clusteredMarkers.map((cluster) => {
        if (cluster.count === 1) {
          const r = cluster.records[0];
          return (
            <Marker
              key={cluster.id}
              position={[r.lat, r.lng]}
              icon={showDotForSingle ? getExperienceClusterIcon(1) : getExperienceIcon(r.icon_name)}
              interactive={!selectingLocation}
              zIndexOffset={1000}
              eventHandlers={{
                click: () => {
                  if (selectingLocation) return;
                  if (experiencesMode && onExperienceClick) {
                    onExperienceClick(r);
                  }
                },
              }}
            />
          );
        }

        return (
          <Marker
            key={cluster.id}
            position={[cluster.lat, cluster.lng]}
            icon={getExperienceClusterIcon(cluster.count)}
            interactive={!selectingLocation}
            zIndexOffset={1100}
            title={`${cluster.count} experiencias en esta zona`}
            eventHandlers={{
              click: () => {
                if (selectingLocation || !experiencesMode) return;
                const latSpan = Math.abs(cluster.bounds[1][0] - cluster.bounds[0][0]);
                const lngSpan = Math.abs(cluster.bounds[1][1] - cluster.bounds[0][1]);
                if (latSpan < 0.002 && lngSpan < 0.002) {
                  if (map.getZoom() >= 13) {
                    onExperienceClick?.(cluster.records[0]);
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
          />
        );
      })}
    </>
  );
}

function WorldFullscreenControl({
  hidden,
  isFullscreen,
  onFullscreenChange,
  exitRef,
}: {
  hidden?: boolean;
  isFullscreen: boolean;
  onFullscreenChange: (active: boolean) => void;
  exitRef: React.MutableRefObject<(() => void) | null>;
}) {
  const map = useMap();
  const controlRef = useRef<HTMLDivElement>(null);
  const lockedScrollRef = useRef(false);
  const resizeRafRef = useRef<number | null>(null);
  const resizeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
    (refit = false) => {
      cancelPendingResize();
      const apply = () => {
        try {
          map.invalidateSize({ animate: false, pan: false });
          const { x: W, y: H } = map.getSize();
          if (W > 0 && H > 0) {
            const minZ = computeContainMinZoom(W, H);
            map.setMinZoom(minZ);
            if (refit) {
              const targetLat = W / H > 1 ? 22 : 12;
              map.setView([targetLat, WORLD_CENTER_LNG], minZ, { animate: false });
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
    [map, cancelPendingResize]
  );

  const applyFullscreenClass = useCallback(
    (active: boolean) => {
      const container = map.getContainer();
      if (!container) return;
      container.classList.toggle("map-world--fullscreen", active);
      if (typeof document !== "undefined" && document.body) {
        document.body.classList.toggle("world-map-fullscreen", active);
      }
    },
    [map]
  );

  const exitFullscreen = useCallback(() => {
    onFullscreenChange(false);
    applyFullscreenClass(false);
    if (lockedScrollRef.current) {
      unlockScroll();
      lockedScrollRef.current = false;
    }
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
    syncMapSize(false);
  }, [onFullscreenChange, applyFullscreenClass, syncMapSize]);

  useEffect(() => {
    exitRef.current = exitFullscreen;
    return () => {
      exitRef.current = null;
    };
  }, [exitRef, exitFullscreen]);

  const enterFullscreen = useCallback(() => {
    const container = map.getContainer();
    onFullscreenChange(true);
    applyFullscreenClass(true);
    if (!lockedScrollRef.current) {
      lockScroll();
      lockedScrollRef.current = true;
    }
    if (container && typeof container.requestFullscreen === "function") {
      void container
        .requestFullscreen()
        .then(() => {
          try {
            const orientation = screen.orientation as unknown as {
              lock?: (mode: string) => Promise<void>;
            } | undefined;
            if (orientation && typeof orientation.lock === "function") {
              void orientation.lock("landscape").catch(() => {});
            }
          } catch {
            /* ignore */
          }
        })
        .catch(() => {
          /* Fallback CSS fullscreen remains active */
        });
    } else {
      try {
        const orientation = screen.orientation as unknown as {
          lock?: (mode: string) => Promise<void>;
        } | undefined;
        if (orientation && typeof orientation.lock === "function") {
          void orientation.lock("landscape").catch(() => {});
        }
      } catch {
        /* ignore */
      }
    }
    syncMapSize(true);
  }, [map, onFullscreenChange, applyFullscreenClass, syncMapSize]);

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
  }, [hidden]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      if (!document.fullscreenElement && isFullscreen) {
        onFullscreenChange(false);
        applyFullscreenClass(false);
        if (lockedScrollRef.current) {
          unlockScroll();
          lockedScrollRef.current = false;
        }
        try {
          const orientation = screen.orientation as unknown as { unlock?: () => void } | undefined;
          orientation?.unlock?.();
        } catch {
          /* ignore */
        }
        syncMapSize(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isFullscreen) {
        exitFullscreen();
      }
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isFullscreen, onFullscreenChange, applyFullscreenClass, exitFullscreen, syncMapSize]);

  useEffect(() => {
    return () => {
      cancelPendingResize();
      applyFullscreenClass(false);
      if (lockedScrollRef.current) {
        unlockScroll();
        lockedScrollRef.current = false;
      }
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
  }, [cancelPendingResize, applyFullscreenClass]);

  if (hidden && !isFullscreen) return null;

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

const countriesWithCoords = countries.filter((c) => c.coordinates);

export const WorldMap = memo(function WorldMap({
  completed,
  wishlist,
  onInformation,
  onComplete,
  diffMode,
  diffOnlyViewer,
  diffOnlyTarget,
  diffBoth,
  activeId,
  experiencesMode,
  experienceRecords,
  selectingLocation,
  onMapClick,
  onCancelSelectingLocation,
  onExperienceClick,
  onAddExperience,
  panelOpen,
  hasCompareButton,
  isActive = true,
  isReadOnly = false,
}: Props) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fsSelectedCountry, setFsSelectedCountry] = useState<Country | null>(null);
  const [fsSelectedExperience, setFsSelectedExperience] = useState<any | null>(null);
  const exitFullscreenRef = useRef<(() => void) | null>(null);
  const isFullscreenRef = useRef(isFullscreen);
  isFullscreenRef.current = isFullscreen;
  const experiencesModeRef = useRef(experiencesMode);
  experiencesModeRef.current = experiencesMode;
  const fsCardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isFullscreen) {
      setFsSelectedCountry(null);
      setFsSelectedExperience(null);
    } else if (experiencesMode) {
      setFsSelectedCountry(null);
    }
  }, [isFullscreen, experiencesMode]);

  useEffect(() => {
    const el = fsCardRef.current;
    if (el) {
      L.DomEvent.disableClickPropagation(el);
      L.DomEvent.disableScrollPropagation(el);
    }
  }, [fsSelectedCountry, fsSelectedExperience]);

  const handleCountrySelect = useCallback((country: Country) => {
    if (isFullscreenRef.current) {
      if (experiencesModeRef.current) return;
      setFsSelectedExperience(null);
      setFsSelectedCountry(country);
    } else {
      onInformationRef.current(country);
    }
  }, []);

  const handleExperienceSelect = useCallback(
    (record: any) => {
      if (isFullscreenRef.current) {
        setFsSelectedCountry(null);
        setFsSelectedExperience(record);
      } else {
        onExperienceClick?.(record);
      }
    },
    [onExperienceClick]
  );

  const handleFullscreenExperienceDetails = useCallback(() => {
    if (!fsSelectedExperience) return;
    const record = fsSelectedExperience;
    setFsSelectedExperience(null);
    exitFullscreenRef.current?.();
    onExperienceClick?.(record);
  }, [fsSelectedExperience, onExperienceClick]);

  const handleFullscreenVisited = useCallback(() => {
    if (!fsSelectedCountry) return;
    const country = fsSelectedCountry;
    setFsSelectedCountry(null);
    exitFullscreenRef.current?.();
    onComplete(country);
  }, [fsSelectedCountry, onComplete]);

  const handleFullscreenDetails = useCallback(() => {
    if (!fsSelectedCountry) return;
    const country = fsSelectedCountry;
    setFsSelectedCountry(null);
    exitFullscreenRef.current?.();
    onInformation(country);
  }, [fsSelectedCountry, onInformation]);
  const canvasRenderer = useMemo(() => createAdaptiveCanvasRenderer("world"), []);
  const keepBuffer = useMemo(() => getAdaptiveKeepBuffer(), []);
  const inertiaOptions = useMemo(() => getAdaptiveInertiaOptions(), []);
  const tileEventHandlers = useMemo(() => createTileRetryHandlers(), []);
  const [geo, setGeo] = useState<FeatureCollection | null>(() => getCachedWorldGeo());
  const [bannerSearchOpen, setBannerSearchOpen] = useState(false);
  const [bannerQuery, setBannerQuery] = useState("");

  useEffect(() => {
    if (!selectingLocation) {
      setBannerSearchOpen(false);
      setBannerQuery("");
    }
  }, [selectingLocation]);
  const [searchedId, setSearchedId] = useState<string | null>(null);
  const scanTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scanFrameRef = useRef<number | null>(null);

  const completedRef = useRef(completed);
  const wishlistRef = useRef(wishlist);
  const diffModeRef = useRef(diffMode);
  const diffOnlyViewerRef = useRef(diffOnlyViewer);
  const diffOnlyTargetRef = useRef(diffOnlyTarget);
  const diffBothRef = useRef(diffBoth);
  const onInformationRef = useRef(onInformation);
  const selectingLocationRef = useRef(selectingLocation);
  const layerRefs = useRef(new Map<string, L.Path>());
  const hoverHighlightRef = useRef<L.GeoJSON | null>(null);
  const hoverTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentHoveredIdRef = useRef<string | null>(null);
  const activeIdRef = useRef<string | null>(null);

  completedRef.current = completed;
  wishlistRef.current = wishlist;
  diffModeRef.current = diffMode;
  diffOnlyViewerRef.current = diffOnlyViewer;
  diffOnlyTargetRef.current = diffOnlyTarget;
  diffBothRef.current = diffBoth;
  onInformationRef.current = onInformation;
  selectingLocationRef.current = selectingLocation;

  useEffect(() => {
    let cancelled = false;
    const cached = getCachedWorldGeo();
    if (cached) {
      setGeo((prev) => prev ?? cached);
      return;
    }
    fetchWorldGeo()
      .then((data) => {
        if (!cancelled) setGeo(data);
      })
      .catch(() => {
        if (!cancelled) setGeo(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!selectingLocation) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onCancelSelectingLocation?.();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectingLocation, onCancelSelectingLocation]);

  const { searchItems, polygonCountryIds } = useMemo<{
    searchItems: SearchItem[];
    polygonCountryIds: Set<string>;
  }>(() => {
    const featuresByCountryId = new Map<string, any[]>();
    if (geo) {
      for (const f of geo.features) {
        const country = resolveCountryFromFeature(f as any);
        if (country) {
          const list = featuresByCountryId.get(country.id);
          if (list) list.push(f);
          else featuresByCountryId.set(country.id, [f]);
        }
      }
    }

    const boundsCache = new Map<string, L.LatLngBounds | undefined>();
    const items: SearchItem[] = countriesWithCoords.map((c) => {
      const featureList = featuresByCountryId.get(c.id);
      return {
        id: c.id,
        name: c.name,
        nameLocal: c.name,
        keywords: c.capital,
        type: "country",
        coordinates: c.coordinates,
        getBounds: featureList
          ? () => {
              if (boundsCache.has(c.id)) {
                return boundsCache.get(c.id);
              }
              let bestBounds: L.LatLngBounds | undefined;
              let bestArea = -1;
              for (const feature of featureList) {
                const candidate = getLargestPolygonBounds(feature);
                const area = candidate
                  ? Math.abs(candidate.getNorth() - candidate.getSouth()) *
                    Math.abs(candidate.getEast() - candidate.getWest())
                  : 0;
                if (candidate && area > bestArea) {
                  bestArea = area;
                  bestBounds = candidate;
                }
              }
              boundsCache.set(c.id, bestBounds);
              return bestBounds;
            }
          : undefined,
      };
    });

    return {
      searchItems: items,
      polygonCountryIds: new Set(featuresByCountryId.keys()),
    };
  }, [geo]);

  const handleSearchSelect = useCallback((item: SearchItem) => {
    if (scanTimerRef.current) clearTimeout(scanTimerRef.current);
    if (scanFrameRef.current) cancelAnimationFrame(scanFrameRef.current);

    setSearchedId(null);
    scanFrameRef.current = requestAnimationFrame(() => {
      setSearchedId(item.id);
      scanTimerRef.current = setTimeout(() => {
        setSearchedId((current) => (current === item.id ? null : current));
      }, 1000);
    });
  }, []);

  useEffect(
    () => () => {
      if (scanTimerRef.current) clearTimeout(scanTimerRef.current);
      if (scanFrameRef.current) cancelAnimationFrame(scanFrameRef.current);
    },
    []
  );

  const getDiffGeoStyleRef = useCallback((countryId: string) => {
    if (diffOnlyViewerRef.current?.has(countryId)) {
      return { color: "#4a2878", weight: 1.5, fillColor: "#7b52ab", fillOpacity: 0.8 };
    }
    if (diffOnlyTargetRef.current?.has(countryId)) {
      return { color: "#8c3a25", weight: 1.5, fillColor: "#c75a3a", fillOpacity: 0.75 };
    }
    if (diffBothRef.current?.has(countryId)) {
      return { color: "#9583ad", weight: 1.15, fillColor: "#c5b3da", fillOpacity: 0.65 };
    }
    return { color: "#c4bfb6", weight: 0.8, fillColor: "#e8e4df", fillOpacity: 0.4 };
  }, []);

  const restoreLayerStyle = useCallback(
    (countryId: string, layer: Path) => {
      if (diffModeRef.current) {
        const ds = getDiffGeoStyleRef(countryId);
        layer.setStyle({ weight: ds.weight, fillOpacity: ds.fillOpacity });
      } else {
        const isWishlist = wishlistRef.current.has(countryId);
        layer.setStyle({
          weight: 1.15,
          fillOpacity: completedRef.current.has(countryId) ? 0.83 : isWishlist ? 0.83 : 0.55,
        });
      }
    },
    [getDiffGeoStyleRef]
  );

  const clearHoverState = useCallback(() => {
    if (hoverTimeoutRef.current) {
      clearTimeout(hoverTimeoutRef.current);
      hoverTimeoutRef.current = null;
    }
    hoverHighlightRef.current?.clearLayers();
    if (currentHoveredIdRef.current) {
      const prevId = currentHoveredIdRef.current;
      currentHoveredIdRef.current = null;
      const prevLayer = layerRefs.current.get(prevId);
      if (prevLayer) {
        safeCloseTooltip(prevLayer);
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      if (hoverTimeoutRef.current) {
        clearTimeout(hoverTimeoutRef.current);
        hoverTimeoutRef.current = null;
      }
    };
  }, []);

  // O(1) activeId selection style update (avoids scanning all 196 layers)
  useEffect(() => {
    const oldId = activeIdRef.current;
    if (oldId && oldId !== activeId) {
      const prevLayer = layerRefs.current.get(oldId);
      if (prevLayer) {
        restoreLayerStyle(oldId, prevLayer);
        safeCloseTooltip(prevLayer);
      }
    }

    if (activeId) {
      const layer = layerRefs.current.get(activeId);
      if (layer) {
        if (diffModeRef.current) {
          layer.setStyle({ weight: 2.5, fillOpacity: 0.9 });
        } else {
          const isWishlist = wishlistRef.current.has(activeId);
          layer.setStyle({
            weight: 2.5,
            fillOpacity: completedRef.current.has(activeId) ? 0.9 : isWishlist ? 0.9 : 0.75,
          });
        }
      }
    }
    activeIdRef.current = activeId || null;
  }, [activeId, restoreLayerStyle]);

  const geoStyle = useCallback(
    (f: any) => {
      const country = f ? resolveCountryFromFeature(f as any) : undefined;
      if (diffMode && country) return getDiffGeoStyleRef(country.id);
      const isDone = country ? completed.has(country.id) : false;
      const isWishlist = country ? wishlist.has(country.id) : false;
      return {
        color: isDone ? "#4a2878" : isWishlist ? "#d2a54b" : "#9b8ab8",
        weight: 1.15,
        fillColor: isDone ? "#7b52ab" : isWishlist ? "#ecd9a5" : "#ece5f3",
        fillOpacity: isDone ? 0.83 : isWishlist ? 0.83 : 0.55,
      };
    },
    [completed, wishlist, diffMode, getDiffGeoStyleRef]
  );

  const prevGeoStyleRef = useRef(geoStyle);
  useEffect(() => {
    if (prevGeoStyleRef.current === geoStyle) return;
    prevGeoStyleRef.current = geoStyle;
    layerRefs.current.forEach((layer) => {
      const f = (layer as any).feature;
      if (f) {
        layer.setStyle(geoStyle(f));
      }
    });
  }, [geoStyle]);

  const onEachFeature = useCallback(
    (f: any, layer: L.Layer) => {
      const country = resolveCountryFromFeature(f as any);
      if (!country) return;

      const pathLayer = layer as Path;
      layerRefs.current.set(country.id, pathLayer);

      pathLayer.on("click", () => {
        if (hoverTimeoutRef.current) {
          clearTimeout(hoverTimeoutRef.current);
          hoverTimeoutRef.current = null;
        }
        hoverHighlightRef.current?.clearLayers();
        if (selectingLocationRef.current) return;
        safeCloseTooltip(pathLayer);
        if (isFullscreenRef.current) {
          if (experiencesModeRef.current) return;
          setFsSelectedExperience(null);
          setFsSelectedCountry(country);
        } else {
          onInformationRef.current(country);
        }
      });

      const isTouchOnly =
        typeof window !== "undefined" &&
        window.matchMedia?.("(hover: none) and (pointer: coarse)")?.matches;
      if (isTouchOnly) return;

      const isDone = completedRef.current.has(country.id);
      const isWishlist = wishlistRef.current.has(country.id);
      const statusClass = isDone ? "tooltip-done" : isWishlist ? "tooltip-wishlist" : "tooltip-todo";

      pathLayer.bindTooltip(country.name, {
        sticky: true,
        className: `summit-tooltip ${statusClass}`,
      });
      pathLayer.off("mouseover", (pathLayer as any)._openTooltip);

      pathLayer.on("mouseover", (e: L.LeafletMouseEvent) => {
        if (isFullscreenRef.current && experiencesModeRef.current) {
          return;
        }
        const map = (pathLayer as any)._map;
        if (!map || map._isWheeling || map._animatingZoom || (map.dragging && map.dragging.moving())) {
          return;
        }

        if (hoverTimeoutRef.current) {
          clearTimeout(hoverTimeoutRef.current);
          hoverTimeoutRef.current = null;
        }

        if (currentHoveredIdRef.current && currentHoveredIdRef.current !== country.id) {
          const prevId = currentHoveredIdRef.current;
          currentHoveredIdRef.current = null;
          hoverHighlightRef.current?.clearLayers();
          const prevLayer = layerRefs.current.get(prevId);
          if (prevLayer) {
            safeCloseTooltip(prevLayer);
          }
        }

        if (country.id === activeIdRef.current) {
          return;
        }

        const latlng = e.latlng;
        hoverTimeoutRef.current = setTimeout(() => {
          hoverTimeoutRef.current = null;
          if (isFullscreenRef.current && experiencesModeRef.current) {
            return;
          }
          const currentMap = (pathLayer as any)._map;
          if (!currentMap || currentMap._isWheeling || currentMap._animatingZoom || (currentMap.dragging && currentMap.dragging.moving())) {
            return;
          }

          currentHoveredIdRef.current = country.id;
          let highlightStyle: L.PathOptions;
          if (diffModeRef.current) {
            const ds = getDiffGeoStyleRef(country.id);
            highlightStyle = { ...ds, weight: 2.5, fillOpacity: 0.9 };
          } else {
            const isDone = completedRef.current.has(country.id);
            const isWishlist = wishlistRef.current.has(country.id);
            highlightStyle = {
              color: isDone ? "#4a2878" : isWishlist ? "#d2a54b" : "#9b8ab8",
              weight: 2.5,
              fillColor: isDone ? "#7b52ab" : isWishlist ? "#ecd9a5" : "#ece5f3",
              fillOpacity: isDone ? 0.9 : isWishlist ? 0.9 : 0.75,
            };
          }
          const hl = hoverHighlightRef.current;
          if (hl) {
            hl.clearLayers();
            hl.addData(f);
            hl.setStyle(highlightStyle);
          }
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

        if (country.id === currentHoveredIdRef.current) {
          currentHoveredIdRef.current = null;
          hoverHighlightRef.current?.clearLayers();
          safeCloseTooltip(pathLayer);
        }
      });
    },
    [getDiffGeoStyleRef]
  );

  return (
    <MapContainer
      className="map map-world"
      center={[20, 0]}
      zoom={2}
      zoomControl={false}
      renderer={canvasRenderer}
      preferCanvas={true}
      scrollWheelZoom={true}
      worldCopyJump={false}
      zoomSnap={0}
      zoomDelta={0.5}
      wheelPxPerZoomLevel={60}
      wheelDebounceTime={25}
      inertia={inertiaOptions.inertia}
      inertiaDeceleration={inertiaOptions.inertiaDeceleration}
      inertiaMaxSpeed={inertiaOptions.inertiaMaxSpeed}
      easeLinearity={inertiaOptions.easeLinearity}
      bounceAtZoomLimits={false}
      minZoom={0}
      maxZoom={12}
      maxBounds={WORLD_MAX_BOUNDS}
      maxBoundsViscosity={1.0}
    >
      <WorldVerticalBoundsGuard />
      <AntimeridianTileMask />
      <FitWorld isActive={isActive} />
      <MapInvalidator panelOpen={panelOpen} isActive={isActive} />
      <MapActiveSynchronizer isActive={isActive} />
      <MapTileWakeup isActive={isActive} />
      <MapZoomListener
        isActive={isActive}
        storageKey="mapState_world"
        onInteractionStart={clearHoverState}
      />
      <HoverHighlightBridge highlightLayerRef={hoverHighlightRef} />
      <ExperienceMapClickListener onMapClick={onMapClick} selectingLocation={selectingLocation} />
      <SweepOverlay searchedId={searchedId} layerRefs={layerRefs} />
      <WorldFullscreenControl
        hidden={Boolean(selectingLocation)}
        isFullscreen={isFullscreen}
        onFullscreenChange={setIsFullscreen}
        exitRef={exitFullscreenRef}
      />

      {isFullscreen && fsSelectedCountry && (() => {
        const isDone = completed.has(fsSelectedCountry.id);
        const isWish = wishlist.has(fsSelectedCountry.id);
        const statusLabel = isDone ? "Visitado" : isWish ? "Quiero ir" : "Pendiente";
        const statusColor = isDone ? "#7b52ab" : isWish ? "#d2a54b" : "#9b8ab8";
        return (
          <div
            ref={fsCardRef}
            className="map-fullscreen-country-card"
            role="dialog"
            aria-label={fsSelectedCountry.name}
          >
            <div className="map-fullscreen-country-info">
              <span
                className="map-fullscreen-country-dot"
                style={{ backgroundColor: statusColor }}
                aria-hidden="true"
              />
              <div className="map-fullscreen-country-text">
                <div className="map-fullscreen-country-name">{fsSelectedCountry.name}</div>
                <div className="map-fullscreen-country-meta">
                  {fsSelectedCountry.capital ? `${fsSelectedCountry.capital} · ` : ""}
                  {statusLabel}
                </div>
              </div>
            </div>
            <div className="map-fullscreen-country-actions">
              {!isReadOnly && (
                <button
                  type="button"
                  className="map-fullscreen-action-btn map-fullscreen-action-btn--primary"
                  onClick={handleFullscreenVisited}
                >
                  {isDone ? "Añadir fecha" : "Visitado"}
                </button>
              )}
              <button
                type="button"
                className="map-fullscreen-action-btn map-fullscreen-action-btn--secondary"
                onClick={handleFullscreenDetails}
              >
                Ver ficha
              </button>
              <button
                type="button"
                className="map-fullscreen-card-close"
                onClick={() => setFsSelectedCountry(null)}
                aria-label="Cerrar"
                title="Cerrar"
              >
                <X size={15} strokeWidth={2.2} />
              </button>
            </div>
          </div>
        );
      })()}

      {isFullscreen && fsSelectedExperience && (() => {
        const expTitle =
          fsSelectedExperience.experience_title ||
          fsSelectedExperience.location_name ||
          "Experiencia";
        const expMeta = fsSelectedExperience.experience_title
          ? fsSelectedExperience.location_name || "Experiencia registrada"
          : "Experiencia registrada";
        return (
          <div
            ref={fsCardRef}
            className="map-fullscreen-country-card map-fullscreen-country-card--experience"
            role="dialog"
            aria-label={expTitle}
          >
            <div className="map-fullscreen-country-info">
              <span
                className="map-fullscreen-country-dot map-fullscreen-country-dot--experience"
                aria-hidden="true"
              />
              <div className="map-fullscreen-country-text">
                <div className="map-fullscreen-country-name">{expTitle}</div>
                <div className="map-fullscreen-country-meta">{expMeta}</div>
              </div>
            </div>
            <div className="map-fullscreen-country-actions">
              <button
                type="button"
                className="map-fullscreen-action-btn map-fullscreen-action-btn--exp-primary"
                onClick={handleFullscreenExperienceDetails}
              >
                Ver ficha
              </button>
              <button
                type="button"
                className="map-fullscreen-card-close"
                onClick={() => setFsSelectedExperience(null)}
                aria-label="Cerrar"
                title="Cerrar"
              >
                <X size={15} strokeWidth={2.2} />
              </button>
            </div>
          </div>
        );
      })()}

      {experiencesMode && onAddExperience && !selectingLocation && !isFullscreen && (
        <div
          className="leaflet-control"
          style={{
            position: "absolute",
            top: 56,
            right: 10,
            zIndex: 1000,
            background: "white",
            borderRadius: "50%",
            boxShadow: "0 2px 10px rgba(0,0,0,0.15)",
            width: 36,
            height: 36,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            pointerEvents: "auto",
            cursor: "pointer",
          }}
          title="Añadir experiencia en el mapa"
          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = "#f8f9fa")}
          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = "#fff")}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onAddExperience();
          }}
        >
          <svg
            style={{ width: 18, height: 18, color: "#666" }}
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
        </div>
      )}

      {selectingLocation && (
        <div className="selecting-location-banner-wrap">
          <div
            className={`selecting-location-banner${bannerSearchOpen ? " selecting-location-banner--searching" : ""}`}
            ref={(el) => {
              if (el) {
                L.DomEvent.disableClickPropagation(el);
                L.DomEvent.disableScrollPropagation(el);
              }
            }}
            onClick={() => {
              if (!bannerSearchOpen) setBannerSearchOpen(true);
            }}
            style={{
              cursor: bannerSearchOpen ? "default" : "pointer",
            }}
          >
            {bannerSearchOpen ? (
              <div style={{ flex: 1, minWidth: 0 }}>
                <LocationSearch
                  autoFocus
                  value={bannerQuery}
                  onChange={setBannerQuery}
                  onSelect={(lat, lng, name) => {
                    setBannerSearchOpen(false);
                    setBannerQuery("");
                    onMapClick?.(lat, lng, name);
                  }}
                  placeholder="Buscar ciudad, parque, lugar..."
                />
              </div>
            ) : (
              <span className="selecting-location-text">
                Haz clic en el mapa para situar la experiencia o busca el lugar aquí
                <Search
                  size={14}
                  strokeWidth={2.2}
                  aria-hidden="true"
                  style={{
                    display: "inline-block",
                    verticalAlign: "text-bottom",
                    marginLeft: 5,
                    color: "var(--pine)",
                  }}
                />
              </span>
            )}
            <button
              type="button"
              className="selecting-location-cancel-btn"
              onClick={(e) => {
                e.stopPropagation();
                if (bannerSearchOpen) {
                  setBannerSearchOpen(false);
                  setBannerQuery("");
                } else {
                  onCancelSelectingLocation?.();
                }
              }}
              title={bannerSearchOpen ? "Volver" : "Cancelar selección (Esc)"}
              aria-label="Cancelar"
              style={{
                background: "transparent",
                border: "none",
                width: 24,
                height: 24,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                color: "var(--muted)",
                cursor: "pointer",
                padding: 0,
                flexShrink: 0,
              }}
            >
              <X size={16} strokeWidth={2.2} />
            </button>
          </div>
        </div>
      )}

      {!selectingLocation && !isFullscreen && (
        <MapSearchControl
          items={searchItems}
          onSelect={handleSearchSelect}
          placeholder="Buscar país o capital..."
          offsetDown={hasCompareButton}
        />
      )}

      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        crossOrigin="anonymous"
        minZoom={0}
        minNativeZoom={1}
        maxZoom={12}
        noWrap={true}
        bounds={WORLD_TILE_BOUNDS}
        keepBuffer={keepBuffer}
        updateWhenIdle={false}
        updateInterval={50}
        maxNativeZoom={19}
        updateWhenZooming={isMobileOrTablet() ? undefined : false}
        eventHandlers={tileEventHandlers}
      />

      {geo && <GeoJSON key="countries" data={geo} style={geoStyle} onEachFeature={onEachFeature} />}

      <CountryMarkersLayer
        showCountryMarkers={true}
        countriesWithCoords={countriesWithCoords}
        polygonCountryIds={polygonCountryIds}
        diffMode={diffMode}
        diffOnlyViewer={diffOnlyViewer}
        diffOnlyTarget={diffOnlyTarget}
        diffBoth={diffBoth}
        completed={completed}
        wishlist={wishlist}
        selectingLocation={selectingLocation}
        onInformation={handleCountrySelect}
      />

      {experiencesMode && experienceRecords && experienceRecords.length > 0 && (
        <ExperienceMarkersLayer
          experienceRecords={experienceRecords}
          experiencesMode={experiencesMode}
          selectingLocation={selectingLocation}
          onExperienceClick={handleExperienceSelect}
        />
      )}
    </MapContainer>
  );
});
