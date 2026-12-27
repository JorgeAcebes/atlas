export interface ModalityProfileFlags {
  enable_peaks?: boolean | null;
  enable_countries?: boolean | null;
  enable_experiences?: boolean | null;
}

export interface EffectiveModalities {
  canShowPeaks: boolean;
  canShowCountries: boolean;
  canShowExperiences: boolean;
  hasBothModes: boolean;
}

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

/**
 * Enforces the strict modality hierarchy:
 * - Peaks & Countries default to enabled when unset.
 * - Experiences strictly requires Countries to be enabled.
 */
export function resolveEffectiveModalities(
  profile?: ModalityProfileFlags | null,
  isTargetProfile = false
): EffectiveModalities {
  if (!profile) {
    return {
      canShowPeaks: true,
      canShowCountries: true,
      canShowExperiences: false,
      hasBothModes: true,
    };
  }

  const canShowPeaks = profile.enable_peaks ?? true;
  const canShowCountries = profile.enable_countries ?? true;
  const canShowExperiences = !isTargetProfile && canShowCountries && Boolean(profile.enable_experiences);

  return {
    canShowPeaks,
    canShowCountries,
    canShowExperiences,
    hasBothModes: canShowPeaks && canShowCountries,
  };
}
