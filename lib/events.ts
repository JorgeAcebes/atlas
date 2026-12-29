export const SIGNED_OUT_EVENT = "atlas:signed-out";

export function notifyPendingChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("atlas:pending-changed"));
  }
}

export function emitSignedOut() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SIGNED_OUT_EVENT));
  }
}

/**
 * Purges user-owned localStorage/sessionStorage caches and SSR profile cookie
 * upon sign-out or account deletion without touching non-sensitive UI preferences.
 */
export function purgeLocalAtlasUserStorage() {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem("app_user_profile");
    localStorage.removeItem("app_user_session");
    localStorage.removeItem("myExperiencesMode");

    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (
        key &&
        (key.startsWith("app_tracker_") ||
          key.startsWith("app_social_data_") ||
          key.startsWith("app_feed_"))
      ) {
        keysToRemove.push(key);
      }
    }
    for (const k of keysToRemove) {
      localStorage.removeItem(k);
    }
  } catch {}

  try {
    sessionStorage.removeItem("auto_open_panel");
    sessionStorage.removeItem("stats_active_mode");
    sessionStorage.removeItem("app_cached_feed_items");
  } catch {}

  if (typeof document !== "undefined") {
    document.cookie = "app_user_profile=; path=/; max-age=0; SameSite=Lax";
  }
}
