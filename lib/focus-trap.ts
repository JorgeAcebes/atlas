const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

function isNodeHidden(el: HTMLElement, stopAt?: HTMLElement | null): boolean {
  let cur: HTMLElement | null = el;
  while (cur) {
    if (cur.hasAttribute("hidden") || cur.getAttribute("aria-hidden") === "true") {
      return true;
    }
    if (typeof getComputedStyle === "function") {
      const style = getComputedStyle(cur);
      if (style.display === "none" || style.visibility === "hidden") {
        return true;
      }
    }
    if (cur === stopAt) break;
    cur = cur.parentElement;
  }
  return false;
}

/**
 * Returns focusable elements inside a container in DOM order, skipping disabled or hidden nodes.
 */
export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const candidates = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return candidates.filter((el) => {
    if (el.hasAttribute("disabled")) return false;
    if (el.getAttribute("tabindex") === "-1") return false;
    return !isNodeHidden(el, container);
  });
}

/**
 * Returns all visible modal dialogs (`role="dialog"][aria-modal="true"]`).
 */
export function getVisibleActiveDialogs(
  root: ParentNode | undefined = typeof document !== "undefined" ? document : undefined
): HTMLElement[] {
  if (!root) return [];
  return Array.from(
    root.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')
  ).filter((el) => !isNodeHidden(el));
}

/**
 * Finds the topmost visible modal dialog (`role="dialog"][aria-modal="true"]`) by effective z-index.
 */
export function getTopmostActiveDialog(
  root: ParentNode | undefined = typeof document !== "undefined" ? document : undefined
): HTMLElement | null {
  const dialogs = getVisibleActiveDialogs(root);

  if (dialogs.length === 0) return null;

  let best: HTMLElement = dialogs[dialogs.length - 1];
  let bestZ = -Infinity;

  for (const dialog of dialogs) {
    let z = 0;
    if (typeof getComputedStyle === "function") {
      const parsed = Number.parseInt(getComputedStyle(dialog).zIndex || "", 10);
      if (Number.isFinite(parsed)) {
        z = parsed;
      } else if (dialog.parentElement) {
        const parentParsed = Number.parseInt(getComputedStyle(dialog.parentElement).zIndex || "", 10);
        if (Number.isFinite(parentParsed)) z = parentParsed;
      }
    }
    if (z >= bestZ) {
      bestZ = z;
      best = dialog;
    }
  }

  return best;
}

/**
 * Traps Tab / Shift+Tab navigation inside the active dialog container.
 * Returns true if the event was handled and default Tab navigation was prevented.
 */
export function trapFocusKeydown(
  event: Pick<KeyboardEvent, "key" | "shiftKey" | "preventDefault">,
  container: HTMLElement
): boolean {
  if (event.key !== "Tab") return false;

  const focusables = getFocusableElements(container);
  const doc = container.ownerDocument;
  const active = doc?.activeElement as HTMLElement | null;

  if (focusables.length === 0) {
    if (!container.hasAttribute("tabindex")) {
      container.tabIndex = -1;
    }
    container.focus();
    event.preventDefault();
    return true;
  }

  const first = focusables[0];
  const last = focusables[focusables.length - 1];

  if (!active || !container.contains(active) || active === container) {
    (event.shiftKey ? last : first).focus();
    event.preventDefault();
    return true;
  }

  if (focusables.length === 1) {
    first.focus();
    event.preventDefault();
    return true;
  }

  if (event.shiftKey) {
    if (active === first || !focusables.includes(active)) {
      last.focus();
      event.preventDefault();
      return true;
    }
  } else if (active === last || !focusables.includes(active)) {
    first.focus();
    event.preventDefault();
    return true;
  }

  return false;
}
