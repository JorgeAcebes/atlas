"use client";

import { useEffect, useRef } from "react";
import { useMap } from "react-leaflet";

export const WORLD_SOUTH_LAT = -72;
export const WORLD_NORTH_LAT = 83;
// Shift the map seam to the Bering Strait (-168.5..191.5, 360° total) so Russia's
// Chukotka peninsula is drawn intact on the right edge without wrapping onto the left
export const WORLD_WEST_LNG = -168.5;
export const WORLD_EAST_LNG = 191.5;
export const WORLD_CENTER_LNG = (WORLD_WEST_LNG + WORLD_EAST_LNG) / 2;
export const WORLD_MAX_BOUNDS: [[number, number], [number, number]] = [
  [WORLD_SOUTH_LAT, WORLD_WEST_LNG],
  [WORLD_NORTH_LAT, WORLD_EAST_LNG],
];
export const WORLD_TILE_BOUNDS: [[number, number], [number, number]] = [
  [-85.05112878, -180],
  [85.05112878, 180],
];

function mercatorY(latDeg: number): number {
  const rad = (latDeg * Math.PI) / 180;
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
}

export const WORLD_MERCATOR_DX = Math.abs(WORLD_EAST_LNG - WORLD_WEST_LNG) / 360;
export const WORLD_MERCATOR_DY = Math.abs(
  mercatorY(WORLD_SOUTH_LAT) - mercatorY(WORLD_NORTH_LAT)
);

export function computeCoverMinZoom(width: number, height: number): number {
  return Math.max(
    Math.log2(width / (256 * WORLD_MERCATOR_DX)),
    Math.log2(height / (256 * WORLD_MERCATOR_DY))
  );
}

export function computeContainMinZoom(width: number, height: number): number {
  return Math.max(
    0,
    Math.min(
      Math.log2(width / (256 * WORLD_MERCATOR_DX)),
      Math.log2(height / (256 * WORLD_MERCATOR_DY))
    )
  );
}

export function computeRawFitZoom(
  width: number,
  height: number,
  southLat: number,
  northLat: number,
  padX: number,
  padY: number
): number {
  const innerW = Math.max(1, width - padX * 2);
  const innerH = Math.max(1, height - padY * 2);
  const dy = Math.max(1e-6, Math.abs(mercatorY(southLat) - mercatorY(northLat)));
  return Math.min(Math.log2(innerW / (256 * WORLD_MERCATOR_DX)), Math.log2(innerH / (256 * dy)));
}

export function FitWorld({
  isActive,
  persistSessionState = true,
  useCoverMinZoom = false,
}: {
  isActive?: boolean;
  persistSessionState?: boolean;
  useCoverMinZoom?: boolean;
}) {
  const map = useMap();
  const hasFittedRef = useRef(false);

  useEffect(() => {
    if (isActive === false) return;
    if (hasFittedRef.current) return;

    let rafId: number | null = null;
    let attempts = 0;

    const tryFit = () => {
      const container = map.getContainer();
      if (container && container.clientWidth > 0 && container.clientHeight > 0) {
        hasFittedRef.current = true;
        map.invalidateSize({ animate: false, pan: false });

        const width = container.clientWidth;
        const height = container.clientHeight;
        const minZoom = useCoverMinZoom
          ? computeCoverMinZoom(width, height)
          : computeContainMinZoom(width, height);
        map.setMinZoom(minZoom);
        map.setMaxBounds(WORLD_MAX_BOUNDS);

        if (persistSessionState && typeof window !== "undefined" && window.location.hash.startsWith("#panel=")) {
          try {
            const saved = sessionStorage.getItem("mapState_world");
            if (saved) {
              const { zoom, center } = JSON.parse(saved);
              if (Number.isFinite(zoom) && Number.isFinite(center?.lat) && Number.isFinite(center?.lng)) {
                map.setView(center, Math.max(minZoom, zoom), { animate: false });
                map.panInsideBounds(WORLD_MAX_BOUNDS, { animate: false });
                return;
              }
            }
          } catch {
            /* ignore corrupt saved state */
          }
        }

        const aspectRatio = typeof window !== "undefined" ? window.innerWidth / Math.max(1, window.innerHeight) : 1.5;
        if (aspectRatio > 1) {
          map.fitBounds(
            [
              [-68, WORLD_WEST_LNG],
              [78, WORLD_EAST_LNG],
            ],
            { padding: [24, 24], animate: false }
          );
        } else {
          map.fitBounds(
            [
              [-70, WORLD_WEST_LNG],
              [80, WORLD_EAST_LNG],
            ],
            { padding: [0, 0], animate: false }
          );
        }

        const rawFittedZoom =
          aspectRatio > 1
            ? computeRawFitZoom(width, height, -68, 78, 24, 24)
            : computeRawFitZoom(width, height, -70, 80, 0, 0);
        const targetZoom =
          aspectRatio > 1
            ? Math.max(minZoom, Math.min(3, Math.max(2, Math.floor(rawFittedZoom) + 1)))
            : minZoom;
        const targetLat = aspectRatio > 1 ? (targetZoom >= 3 ? 22 : 24) : 12;
        map.setView([targetLat, WORLD_CENTER_LNG], Math.max(minZoom, targetZoom), { animate: false });
        map.panInsideBounds(WORLD_MAX_BOUNDS, { animate: false });
      } else if (attempts < 20) {
        attempts++;
        rafId = requestAnimationFrame(tryFit);
      }
    };

    tryFit();

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [map, isActive, persistSessionState]);

  return null;
}

export function FitSpain({
  isActive,
  persistSessionState = true,
}: {
  isActive?: boolean;
  persistSessionState?: boolean;
}) {
  const map = useMap();
  const hasFittedRef = useRef(false);

  useEffect(() => {
    if (isActive === false) return;
    if (hasFittedRef.current) return;

    let rafId: number | null = null;
    let attempts = 0;

    const tryFit = () => {
      const container = map.getContainer();
      if (container && container.clientWidth > 0 && container.clientHeight > 0) {
        hasFittedRef.current = true;
        map.invalidateSize({ animate: false, pan: false });

        if (persistSessionState && typeof window !== "undefined" && window.location.hash.startsWith("#panel=")) {
          try {
            const saved = sessionStorage.getItem("mapState_spain");
            if (saved) {
              const { zoom, center } = JSON.parse(saved);
              if (
                Number.isFinite(zoom) &&
                Number.isFinite(center?.lat) &&
                Number.isFinite(center?.lng) &&
                center.lat >= 26 &&
                center.lat <= 45 &&
                center.lng >= -20 &&
                center.lng <= 6
              ) {
                map.setView(center, zoom, { animate: false });
                return;
              }
            }
          } catch {
            /* ignore corrupt saved state */
          }
        }

        map.fitBounds(
          [
            [35.8, -9.5],
            [43.9, 4.35],
          ],
          { padding: [12, 12], animate: false }
        );
      } else if (attempts < 20) {
        attempts++;
        rafId = requestAnimationFrame(tryFit);
      }
    };

    tryFit();

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [map, isActive, persistSessionState]);

  return null;
}
