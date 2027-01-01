import type { PhotoWidthPreset } from "@/lib/photo-client";

export type NetworkQualityTier = "low" | "medium" | "high";

interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

function getNavigatorConnection(): NetworkInformationLike | null {
  if (typeof navigator === "undefined") return null;
  const nav = navigator as unknown as {
    connection?: NetworkInformationLike;
    mozConnection?: NetworkInformationLike;
    webkitConnection?: NetworkInformationLike;
  };
  return nav.connection || nav.mozConnection || nav.webkitConnection || null;
}

/**
 * Returns true when the user enabled Data Saver or is on a 2G / slow-2G link.
 */
export function isDataSaverEnabled(): boolean {
  const conn = getNavigatorConnection();
  if (!conn) return false;
  return Boolean(conn.saveData) || conn.effectiveType === "slow-2g" || conn.effectiveType === "2g";
}

/**
 * Classifies current network quality into low / medium / high using the Network Information API.
 * Defaults to "high" when unavailable (SSR, Safari, Firefox) so users see sharp full-res photos.
 */
export function getNetworkQualityTier(): NetworkQualityTier {
  const conn = getNavigatorConnection();
  if (!conn) return "high";

  if (
    conn.saveData ||
    conn.effectiveType === "slow-2g" ||
    conn.effectiveType === "2g" ||
    (typeof conn.downlink === "number" && conn.downlink > 0 && conn.downlink < 1.5) ||
    (typeof conn.rtt === "number" && conn.rtt > 400)
  ) {
    return "low";
  }

  if (
    conn.effectiveType === "3g" ||
    (typeof conn.downlink === "number" && conn.downlink > 0 && conn.downlink < 4) ||
    (typeof conn.rtt === "number" && conn.rtt > 180)
  ) {
    return "medium";
  }

  return "high";
}

/**
 * Chooses the feed image width preset based on photo count and network quality.
 * - "high": full original (1200px) -> undefined (no ?w= resize, instant lightbox open)
 * - "medium": full original for 1 photo, ?w=800 for grids
 * - "low": ?w=800 for 1 photo, ?w=400 for grids
 */
export function getFeedPhotoWidth(
  photoCount: number,
  tier?: NetworkQualityTier
): PhotoWidthPreset | undefined {
  const resolved = tier ?? getNetworkQualityTier();
  if (resolved === "high") return undefined;
  if (resolved === "medium") return photoCount <= 1 ? undefined : 800;
  return photoCount <= 1 ? 800 : 400;
}

/**
 * Subscribes to navigator.connection changes and returns an unsubscribe cleanup function.
 */
export function subscribeNetworkQualityChange(
  onChange: (tier: NetworkQualityTier) => void
): () => void {
  const conn = getNavigatorConnection();
  if (!conn || typeof conn.addEventListener !== "function") {
    return () => {};
  }

  const listener = () => {
    onChange(getNetworkQualityTier());
  };

  conn.addEventListener("change", listener);
  return () => {
    if (typeof conn.removeEventListener === "function") {
      conn.removeEventListener("change", listener);
    }
  };
}
