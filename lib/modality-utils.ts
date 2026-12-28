export const PEAKS_UNLOCKED_STORAGE_KEY = "atlas_peaks_unlocked";
export const PEAKS_UNLOCKED_EVENT = "atlas:peaks-unlocked-changed";

export function isPeaksUnlocked(): boolean {
  if (typeof window === "undefined") return false;
  if (window.location.pathname === "/picos") return true;
  try {
    return window.sessionStorage.getItem(PEAKS_UNLOCKED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function unlockPeaksForSession(): void {
  if (typeof window === "undefined") return;
  try {
    if (window.sessionStorage.getItem(PEAKS_UNLOCKED_STORAGE_KEY) !== "true") {
      window.sessionStorage.setItem(PEAKS_UNLOCKED_STORAGE_KEY, "true");
      window.dispatchEvent(new Event(PEAKS_UNLOCKED_EVENT));
    }
  } catch {
    /* ignore storage errors */
  }
}
