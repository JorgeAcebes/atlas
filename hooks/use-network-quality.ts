"use client";

import { useSyncExternalStore } from "react";
import {
  getNetworkQualityTier,
  subscribeNetworkQualityChange,
  type NetworkQualityTier,
} from "@/lib/network-quality";

let currentTier: NetworkQualityTier = "high";
let unsubscribeShared: (() => void) | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  currentTier = getNetworkQualityTier();

  if (!unsubscribeShared) {
    unsubscribeShared = subscribeNetworkQualityChange((nextTier) => {
      if (nextTier === currentTier) return;
      currentTier = nextTier;
      listeners.forEach((cb) => cb());
    });
  }

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && unsubscribeShared) {
      unsubscribeShared();
      unsubscribeShared = null;
    }
  };
}

function getSnapshot(): NetworkQualityTier {
  const live = getNetworkQualityTier();
  if (live !== currentTier) {
    currentTier = live;
  }
  return currentTier;
}

function getServerSnapshot(): NetworkQualityTier {
  return "high";
}

export function useNetworkQuality(): NetworkQualityTier {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
