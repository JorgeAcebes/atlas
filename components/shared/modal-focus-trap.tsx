"use client";

import { useEffect, useRef } from "react";
import {
  getFocusableElements,
  getTopmostActiveDialog,
  getVisibleActiveDialogs,
  trapFocusKeydown,
} from "@/lib/focus-trap";

const DIALOG_SELECTOR = '[role="dialog"][aria-modal="true"]';

function isDialogRelevantMutation(mutation: MutationRecord): boolean {
  if (mutation.type === "childList") {
    for (const node of Array.from(mutation.addedNodes)) {
      if (node instanceof HTMLElement && (node.matches(DIALOG_SELECTOR) || node.querySelector(DIALOG_SELECTOR))) {
        return true;
      }
    }
    for (const node of Array.from(mutation.removedNodes)) {
      if (node instanceof HTMLElement && (node.matches(DIALOG_SELECTOR) || node.querySelector(DIALOG_SELECTOR))) {
        return true;
      }
    }
    return false;
  }
  if (mutation.type === "attributes" && mutation.target instanceof HTMLElement) {
    const target = mutation.target;
    if (mutation.attributeName === "role" || mutation.attributeName === "aria-modal") {
      return true;
    }
    return Boolean(
      target.matches(DIALOG_SELECTOR) ||
        target.closest(DIALOG_SELECTOR) ||
        target.querySelector(DIALOG_SELECTOR)
    );
  }
  return false;
}

/**
 * Global keyboard focus trap & focus restoration for `[role="dialog"][aria-modal="true"]` modals.
 */
export function ModalFocusTrap() {
  const restoreTargetRef = useRef<HTMLElement | null>(null);
  const activeDialogCountRef = useRef(0);

  useEffect(() => {
    if (typeof document === "undefined") return;

    let rafId: number | null = null;

    const syncDialogState = () => {
      const visibleDialogs = getVisibleActiveDialogs(document);
      const count = visibleDialogs.length;
      const topmost = count > 0 ? getTopmostActiveDialog(document) : null;
      const prevCount = activeDialogCountRef.current;
      activeDialogCountRef.current = count;

      if (count > 0 && prevCount === 0) {
        const active = document.activeElement as HTMLElement | null;
        if (active && !active.closest(DIALOG_SELECTOR)) {
          restoreTargetRef.current = active;
        }
      }

      if (topmost && count > prevCount) {
        requestAnimationFrame(() => {
          const currentTop = getTopmostActiveDialog(document);
          if (!currentTop) return;
          const active = document.activeElement as HTMLElement | null;
          if (!active || !currentTop.contains(active)) {
            const focusables = getFocusableElements(currentTop);
            if (focusables.length > 0) {
              focusables[0].focus({ preventScroll: true });
            } else {
              if (!currentTop.hasAttribute("tabindex")) {
                currentTop.tabIndex = -1;
              }
              currentTop.focus({ preventScroll: true });
            }
          }
        });
      }

      if (count === 0 && prevCount > 0) {
        const toRestore = restoreTargetRef.current;
        restoreTargetRef.current = null;
        if (toRestore && toRestore.isConnected) {
          requestAnimationFrame(() => {
            if (toRestore.isConnected) {
              toRestore.focus({ preventScroll: true });
            }
          });
        }
      }
    };

    const scheduleSync = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        syncDialogState();
      });
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const topmost = getTopmostActiveDialog(document);
      if (!topmost) return;
      trapFocusKeydown(event, topmost);
    };

    document.addEventListener("keydown", handleKeyDown, true);

    const observer =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver((mutations) => {
            if (mutations.some(isDialogRelevantMutation)) {
              scheduleSync();
            }
          })
        : null;
    if (observer && document.body) {
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["aria-modal", "role", "hidden", "style", "class"],
      });
    }

    syncDialogState();

    return () => {
      document.removeEventListener("keydown", handleKeyDown, true);
      if (rafId !== null) cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, []);

  return null;
}
