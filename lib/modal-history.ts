"use client";

export type StatsHistoryKind = "stats" | "gallery" | "lightbox";

const STATS_HASH_BY_KIND: Record<StatsHistoryKind, string> = {
  stats: "#estadisticas",
  gallery: "#galeria",
  lightbox: "#lightbox",
};

const STATS_HASHES = new Set(["#estadisticas", "#galeria", "#lightbox"]);

/**
 * Pushes a stats/gallery/lightbox hash entry tagged with depth metadata so closing
 * never calls history.back()/go() outside entries created by Atlas.
 */
export function pushStatsHistory(kind: StatsHistoryKind): void {
  if (typeof window === "undefined") return;
  const hash = STATS_HASH_BY_KIND[kind];
  const currentState =
    window.history.state && typeof window.history.state === "object"
      ? window.history.state
      : {};
  const currentDepth = currentState.atlasStatsModal
    ? Math.max(1, Number(currentState.atlasStatsDepth) || 1)
    : 0;
  window.history.pushState(
    {
      ...currentState,
      atlasStatsModal: true,
      atlasStatsKind: kind,
      atlasStatsDepth: currentDepth + 1,
    },
    "",
    hash
  );
}

/**
 * Closes the full stats/gallery/lightbox stack safely: only walks history back
 * when Atlas pushed those entries; otherwise clears the hash with replaceState.
 */
export function closeAllStatsHistory(): boolean {
  if (typeof window === "undefined") return false;
  const state = window.history.state;
  const depth =
    state && typeof state === "object" && state.atlasStatsModal
      ? Number(state.atlasStatsDepth) || 0
      : 0;

  if (depth > 0) {
    window.history.go(-depth);
    return true;
  }

  if (STATS_HASHES.has(window.location.hash)) {
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${window.location.search}`
    );
  }
  return false;
}

/**
 * Closes a single hash-backed modal (e.g. lightbox, editor, gallery step) without
 * ejecting deep-linked users when the history entry was not pushed by Atlas.
 */
export function closeSingleHashModal(stateFlag: string, fallbackHash = ""): boolean {
  if (typeof window === "undefined") return false;
  const state = window.history.state;
  const pushedByApp =
    Boolean(state && typeof state === "object" && state[stateFlag]);

  if (pushedByApp) {
    window.history.back();
    return true;
  }

  const nextState =
    state && typeof state === "object"
      ? { ...state, [stateFlag]: false }
      : null;
  window.history.replaceState(
    nextState,
    "",
    `${window.location.pathname}${window.location.search}${fallbackHash}`
  );
  window.dispatchEvent(new Event("hashchange"));
  return false;
}
