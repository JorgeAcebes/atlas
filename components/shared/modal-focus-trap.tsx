"use client";

import { useEffect, useRef } from "react";
import { getFocusableElements, getTopmostActiveDialog, trapFocusKeydown } from "@/lib/focus-trap";

/**
 * Global keyboard focus trap & focus restoration for `[role="dialog"][aria-modal="true"]` modals.
 */
export function ModalFocusTrap() {
  const restoreTargetRef = useRef<HTMLElement | null>(null);
  const activeDialogCountRef = useRef(0);

  useEffect(() => {
    if (typeof document === "undefined") return;

    const syncDialogState = () => {
      const topmost = getTopmostActiveDialog(document);
      const count = document.querySelectorAll('[role="dialog"][aria-modal="true"]').length;
      const prevCount = activeDialogCountRef.current;
      activeDialogCountRef.current = count;

      if (count > 0 && prevCount === 0) {
        const active = document.activeElement as HTMLElement | null;
        if (active && !active.closest('[role="dialog"][aria-modal="true"]')) {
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

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const topmost = getTopmostActiveDialog(document);
      if (!topmost) return;
      trapFocusKeydown(event, topmost);
    };

    document.addEventListener("keydown", handleKeyDown, true);

    const observer =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => syncDialogState())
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
      observer?.disconnect();
    };
  }, []);

  return null;
}
