"use client";

import { useEffect } from "react";
import type L from "leaflet";
import { useMap } from "react-leaflet";
import {
  WORLD_EAST_LNG,
  WORLD_MAX_BOUNDS,
  WORLD_NORTH_LAT,
  WORLD_SOUTH_LAT,
  WORLD_WEST_LNG,
} from "@/lib/leaflet-bounds";

type WorldBoundsGuardProps = {
  computeMinZoom: (width: number, height: number) => number;
  invalidateBeforeSync?: boolean;
};

/**
 * Shared world-map bounds/zoom/drag clamp and container ResizeObserver guard
 * used by both WorldMap and CollectiveMap.
 */
export function WorldBoundsGuard({
  computeMinZoom,
  invalidateBeforeSync = false,
}: WorldBoundsGuardProps) {
  const map = useMap();

  useEffect(() => {
    let isSyncing = false;

    const syncBounds = () => {
      if (isSyncing) return;
      isSyncing = true;
      try {
        if (invalidateBeforeSync) {
          map.invalidateSize({ animate: false, pan: false });
        }
        const { x: W, y: H } = map.getSize();
        if (W <= 0 || H <= 0) return;

        const minZ = computeMinZoom(W, H);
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
  }, [map, computeMinZoom, invalidateBeforeSync]);

  return null;
}
