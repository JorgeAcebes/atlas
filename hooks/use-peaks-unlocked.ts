"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import {
  PEAKS_UNLOCKED_EVENT,
  isPeaksUnlocked,
  unlockPeaksForSession,
} from "@/lib/modality-utils";

/**
 * Tracks whether the Peaks modality has been unlocked for the current browser tab
 * (via visiting `/picos`). Uses `sessionStorage` so new tabs opened at `/` keep
 * Peaks hidden by default until unlocked or signed in to an account with Peaks enabled.
 */
export function usePeaksUnlocked(): boolean {
  const pathname = usePathname();
  const isPicosPath = pathname === "/picos";
  const [unlocked, setUnlocked] = useState<boolean>(isPicosPath);

  useEffect(() => {
    if (isPicosPath) {
      unlockPeaksForSession();
      setUnlocked(true);
      return;
    }

    setUnlocked(isPeaksUnlocked());

    const handleChange = () => {
      setUnlocked(isPeaksUnlocked());
    };

    window.addEventListener(PEAKS_UNLOCKED_EVENT, handleChange);
    return () => {
      window.removeEventListener(PEAKS_UNLOCKED_EVENT, handleChange);
    };
  }, [isPicosPath]);

  return isPicosPath || unlocked;
}
