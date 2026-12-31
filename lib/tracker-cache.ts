import { SIGNED_OUT_EVENT } from "@/lib/events";

const pendingWrites = new Map<string, ReturnType<typeof setTimeout>>();
const inFlightRequests = new Map<string, Promise<unknown>>();

export function cancelPendingLocalCacheWrites(): void {
  for (const timer of pendingWrites.values()) {
    clearTimeout(timer);
  }
  pendingWrites.clear();
  inFlightRequests.clear();
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener(SIGNED_OUT_EVENT, cancelPendingLocalCacheWrites);
}

export function readJsonCache<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * Coalesces rapid state mutations into a single deferred localStorage JSON write
 * so fast clicks or typing never stutter on synchronous serialization.
 */
export function scheduleLocalCacheWrite(key: string, value: unknown, delayMs = 300): void {
  if (typeof window === "undefined") return;
  const existing = pendingWrites.get(key);
  if (existing) clearTimeout(existing);

  const timer = setTimeout(() => {
    pendingWrites.delete(key);
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* ignore quota exceeded */
    }
  }, delayMs);

  pendingWrites.set(key, timer);
}

/**
 * Fast O(n) FNV-1a fingerprint covering all mutable fields so edits to notes,
 * links, dates, or middle rows always trigger React state updates on refresh.
 */
export function computeRecordsFingerprint(
  items: ReadonlyArray<Record<string, any>>
): string {
  const len = items.length;
  if (len === 0) return "0";
  let hash = 0x811c9dc5;
  const feed = (val: unknown) => {
    const s = val === undefined || val === null ? "" : String(val);
    for (let i = 0; i < s.length; i++) {
      hash ^= s.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    hash ^= 0x1f;
    hash = Math.imul(hash, 0x01000193);
  };
  for (let i = 0; i < len; i++) {
    const item = items[i];
    if (!item) continue;
    feed(item.id);
    feed(item.summit_id ?? item.experience_id);
    feed(item.sub_item_id);
    feed(item.achieved_on);
    feed(item.end_date);
    feed(item.updated_at ?? item.created_at);
    feed(item.notes);
    feed(item.link);
    feed(item.link_2);
    feed(item.link_name);
    feed(item.link_name_2);
    feed(item.trip_group_id);
    feed(item.is_wishlist);
    feed(item.location_name);
    feed(item.lat);
    feed(item.lng);
    feed(item.caption);
    feed(item.taken_on);
    feed(item.storage_path);
    feed(item.name);
  }
  return `${len}:${(hash >>> 0).toString(16)}`;
}

/**
 * Deduplicates concurrent identical async fetches in memory.
 */
export function dedupInFlight<T>(key: string, factory: () => Promise<T>): Promise<T> {
  const existing = inFlightRequests.get(key);
  if (existing) return existing as Promise<T>;

  const promise = factory().finally(() => {
    inFlightRequests.delete(key);
  });
  inFlightRequests.set(key, promise);
  return promise;
}
