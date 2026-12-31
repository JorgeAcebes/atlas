export const OFFLINE_TITLE = "El mapa se ha doblado";
export const OFFLINE_DESCRIPTION =
  "Sin conexión no podemos desplegar tus coordenadas. Comprueba tu conexión e inténtalo de nuevo.";
export const OFFLINE_INLINE_MESSAGE =
  "El mapa se ha doblado. Comprueba tu conexión e inténtalo de nuevo.";

const NETWORK_ERROR_PATTERNS = [
  "failed to fetch",
  "networkerror",
  "network request failed",
  "load failed",
  "err_internet_disconnected",
  "err_network_changed",
  "the internet connection appears to be offline",
  "fetch failed",
  "chunkloaderror",
  "loading chunk",
];

const OFFLINE_WORD_RE = /\boffline\b/;

export function isBrowserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function extractErrorMessage(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message || "";
  if (err && typeof err === "object" && "message" in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string") return msg;
  }
  return "";
}

export function isNetworkError(err: unknown): boolean {
  if (isBrowserOffline()) return true;

  const msg = extractErrorMessage(err).toLowerCase();
  if (!msg) return false;

  if (NETWORK_ERROR_PATTERNS.some((pattern) => msg.includes(pattern))) {
    return true;
  }

  if (OFFLINE_WORD_RE.test(msg)) {
    return true;
  }

  if (err instanceof TypeError && (msg.includes("fetch") || msg.includes("network"))) {
    return true;
  }

  return false;
}

export function formatOfflineAwareError(err: unknown, fallback: string): string {
  if (isNetworkError(err)) {
    return OFFLINE_INLINE_MESSAGE;
  }

  const msg = extractErrorMessage(err).trim();
  return msg || fallback;
}
