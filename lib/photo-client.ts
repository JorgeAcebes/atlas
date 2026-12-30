/**
 * Unified client for photo URL resolution, upload, and deletion.
 */

export type PhotoWidthPreset = 160 | 400 | 800;

const ALLOWED_WIDTH_PRESETS = new Set<number>([160, 400, 800]);
const PHOTOS_VIEW_PREFIX = "/api/photos/view/";

export interface UploadPhotoResult {
  publicUrl: string;
  storagePath: string;
  fileSize: number;
  insertedPhoto?: any;
  updatedPhoto?: any;
}

function getPhotoBasePrefix(): string {
  const customDomain = (process.env.NEXT_PUBLIC_R2_CUSTOM_DOMAIN || "")
    .trim()
    .replace(/\/+$/, "");
  return customDomain || "/api/photos/view";
}

function stripProxyQueryParams(url: string): string {
  if (!url.startsWith(PHOTOS_VIEW_PREFIX)) return url;
  const qIndex = url.indexOf("?");
  return qIndex === -1 ? url : url.slice(0, qIndex);
}

function applyPhotoWidthParam(resolvedUrl: string, width?: PhotoWidthPreset): string {
  if (!resolvedUrl) return "";
  if (!resolvedUrl.startsWith(PHOTOS_VIEW_PREFIX)) {
    return resolvedUrl;
  }

  const qIndex = resolvedUrl.indexOf("?");
  const basePath = qIndex === -1 ? resolvedUrl : resolvedUrl.slice(0, qIndex);
  const existingQuery = qIndex === -1 ? "" : resolvedUrl.slice(qIndex + 1);
  const params = new URLSearchParams(existingQuery);
  params.delete("w");

  if (width && ALLOWED_WIDTH_PRESETS.has(width)) {
    params.set("w", String(width));
  }

  const qs = params.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

/**
 * Resolves the optimal display URL for a photo or avatar.
 * - Preserves `blob:` and `data:` previews untouched.
 * - Routes `.r2.dev` (blocked by some ISPs), Supabase Storage URLs, and raw `storagePath`
 *   through `NEXT_PUBLIC_R2_CUSTOM_DOMAIN` (when set) or `/api/photos/view/<path>`.
 * - Optionally appends `?w=160|400|800` for responsive thumbnails when served via `/api/photos/view/`,
 *   or strips `?w=` when `width` is omitted (e.g. full-res PhotoLightbox).
 */
export function getPhotoDisplayUrl(
  url?: string | null,
  storagePath?: string | null,
  options?: { width?: PhotoWidthPreset }
): string {
  if (!url && !storagePath) return "";

  if (url && (url.startsWith("blob:") || url.startsWith("data:"))) {
    return url;
  }

  const basePrefix = getPhotoBasePrefix();
  const customDomain = (process.env.NEXT_PUBLIC_R2_CUSTOM_DOMAIN || "")
    .trim()
    .replace(/\/+$/, "");

  const width = options?.width;

  if (storagePath) {
    const cleanPath = storagePath.replace(/^\/+/, "");
    if (
      !url ||
      url.includes(".r2.dev") ||
      url.includes("supabase.co/storage/") ||
      url.startsWith(PHOTOS_VIEW_PREFIX) ||
      (!url.startsWith("http") && !url.startsWith("/"))
    ) {
      return applyPhotoWidthParam(`${basePrefix}/${cleanPath}`, width);
    }
  }

  if (url) {
    if (url.includes(".r2.dev/")) {
      const match = url.match(/https?:\/\/[^/]+\.r2\.dev\/(.+)$/);
      if (match && match[1]) {
        return applyPhotoWidthParam(`${basePrefix}/${match[1]}`, width);
      }
    }
    if (url.includes("supabase.co/storage/v1/object/public/summit-photos/")) {
      const match = url.match(
        /supabase\.co\/storage\/v1\/object\/public\/summit-photos\/(.+)$/
      );
      if (match && match[1]) {
        return applyPhotoWidthParam(`${basePrefix}/${match[1]}`, width);
      }
    }
    if (customDomain && url.startsWith(PHOTOS_VIEW_PREFIX)) {
      const cleanLocal = stripProxyQueryParams(url);
      return `${customDomain}/${cleanLocal.slice(PHOTOS_VIEW_PREFIX.length)}`;
    }
    if (!url.startsWith("http") && !url.startsWith("/")) {
      return applyPhotoWidthParam(`${basePrefix}/${url.replace(/^\/+/, "")}`, width);
    }
    return applyPhotoWidthParam(url, width);
  }

  return "";
}

export async function uploadPhotoBlob(options: {
  blob: Blob;
  fileName: string;
  summitId?: string;
  session: any;
  supabase?: any;
  commit?: {
    expectedSummitId: string;
    takenOn: string;
    shotAt?: string;
  };
  replacePhotoId?: string;
}): Promise<UploadPhotoResult> {
  const { blob, fileName, summitId, session, commit, replacePhotoId } = options;

  if (!session?.access_token) {
    throw new Error("Sesión no disponible para subir la foto.");
  }

  const formData = new FormData();
  formData.append("file", blob, fileName);
  formData.append("fileName", fileName);
  if (summitId) formData.append("summitId", summitId);
  if (replacePhotoId) formData.append("replacePhotoId", replacePhotoId);
  if (commit) {
    formData.append("commit", "true");
    formData.append("expectedSummitId", commit.expectedSummitId);
    formData.append("takenOn", commit.takenOn);
    formData.append("shotAts", JSON.stringify([commit.shotAt || new Date().toISOString()]));
  }

  const res = await fetch("/api/photos/upload", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${session.access_token}`,
    },
    body: formData,
  });

  const rawBody = await res.text();
  let data: any = null;
  try {
    data = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    data = null;
  }

  if (res.ok && data?.publicUrl && data?.storagePath) {
    return {
      publicUrl: getPhotoDisplayUrl(data.publicUrl, data.storagePath),
      storagePath: data.storagePath,
      fileSize: data.fileSize || blob.size,
      ...(data.insertedPhoto ? { insertedPhoto: data.insertedPhoto } : {}),
      ...(data.updatedPhoto ? { updatedPhoto: data.updatedPhoto } : {}),
    };
  }

  if (res.status === 413) {
    throw new Error("La imagen es demasiado grande para subirla (máximo 15 MB).");
  }

  const errorMsg =
    data?.error ||
    (data?.code === "STORAGE_LIMIT_EXCEEDED"
      ? "Límite de almacenamiento alcanzado (9,5 GB). Se han bloqueado nuevas subidas para evitar costes."
      : "Error al subir la imagen a Cloudflare R2.");

  throw new Error(errorMsg);
}

const MAX_BATCH_PAYLOAD_BYTES = 3.5 * 1024 * 1024;
const MAX_BATCH_FILES = 4;

/**
 * Uploads multiple already-compressed blobs using safe <= 3.5 MB batch requests
 * (respecting Vercel's 4.5 MB body limit) to cut auth + storage-cap roundtrips.
 */
export async function uploadPhotoBlobsBatch(options: {
  items: Array<{ blob: Blob; fileName: string; shotAt?: string }>;
  summitId?: string;
  session: any;
  commit?: {
    expectedSummitId: string;
    takenOn: string;
  };
  onChunkUploaded?: (chunkResults: UploadPhotoResult[], chunkIndices: number[]) => void | Promise<void>;
}): Promise<UploadPhotoResult[]> {
  const { items, summitId, session, commit, onChunkUploaded } = options;
  if (!items || items.length === 0) return [];
  if (!session?.access_token) {
    throw new Error("Sesión no disponible para subir las fotos.");
  }

  // Partition into safe payload chunks (<= 3.5 MB and <= 4 files per HTTP request)
  const chunks: Array<Array<{ item: { blob: Blob; fileName: string; shotAt?: string }; index: number }>> = [];
  let currentChunk: Array<{ item: { blob: Blob; fileName: string; shotAt?: string }; index: number }> = [];
  let currentBytes = 0;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const size = item.blob?.size || 0;
    const wouldExceedBytes = currentChunk.length > 0 && currentBytes + size > MAX_BATCH_PAYLOAD_BYTES;
    const wouldExceedCount = currentChunk.length >= MAX_BATCH_FILES;

    if (wouldExceedBytes || wouldExceedCount) {
      chunks.push(currentChunk);
      currentChunk = [];
      currentBytes = 0;
    }
    currentChunk.push({ item, index: i });
    currentBytes += size;
  }
  if (currentChunk.length > 0) chunks.push(currentChunk);

  const allResults: UploadPhotoResult[] = [];
  for (const chunkEntries of chunks) {
    const chunk = chunkEntries.map((c) => c.item);
    const chunkIndices = chunkEntries.map((c) => c.index);
    let resultsForChunk: UploadPhotoResult[];

    if (chunk.length === 1) {
      const single = await uploadPhotoBlob({
        blob: chunk[0].blob,
        fileName: chunk[0].fileName,
        summitId,
        session,
        ...(commit
          ? {
              commit: {
                expectedSummitId: commit.expectedSummitId,
                takenOn: commit.takenOn,
                shotAt: chunk[0].shotAt,
              },
            }
          : {}),
      });
      resultsForChunk = [single];
    } else {
      const formData = new FormData();
      for (const entry of chunk) {
        formData.append("files", entry.blob, entry.fileName);
        formData.append("fileNames", entry.fileName);
      }
      if (summitId) formData.append("summitId", summitId);
      if (commit) {
        formData.append("commit", "true");
        formData.append("expectedSummitId", commit.expectedSummitId);
        formData.append("takenOn", commit.takenOn);
        formData.append(
          "shotAts",
          JSON.stringify(chunk.map((e) => e.shotAt || new Date().toISOString()))
        );
      }

      const res = await fetch("/api/photos/upload", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        body: formData,
      });

      const rawBody = await res.text();
      let data: any = null;
      try {
        data = rawBody ? JSON.parse(rawBody) : null;
      } catch {
        data = null;
      }

      if (res.ok && Array.isArray(data?.uploads)) {
        const dbRows = Array.isArray(data?.insertedPhotos) ? data.insertedPhotos : null;
        resultsForChunk = data.uploads.map((u: any, idx: number) => ({
          publicUrl: getPhotoDisplayUrl(u.publicUrl, u.storagePath),
          storagePath: u.storagePath,
          fileSize: u.fileSize || chunk[idx]?.blob?.size || 0,
          ...(dbRows?.[idx] ? { insertedPhoto: dbRows[idx] } : {}),
        })) as UploadPhotoResult[];
      } else if (res.status === 413) {
        throw new Error("Las imágenes son demasiado grandes para subirlas en lote (máximo 15 MB por foto).");
      } else {
        const errorMsg =
          data?.error ||
          (data?.code === "STORAGE_LIMIT_EXCEEDED"
            ? "Límite de almacenamiento alcanzado (9,5 GB). Se han bloqueado nuevas subidas para evitar costes."
            : "Error al subir las imágenes a Cloudflare R2.");
        throw new Error(errorMsg);
      }
    }

    allResults.push(...resultsForChunk);
    if (onChunkUploaded) {
      await onChunkUploaded(resultsForChunk, chunkIndices);
    }
  }

  return allResults;
}

/**
 * Deletes photos from Cloudflare R2 and cleans up legacy Supabase Storage references.
 */
export async function deleteStoragePhotos(options: {
  paths: string[];
  session: any;
  supabase: any;
}): Promise<void> {
  const { paths, session, supabase } = options;
  if (!paths || paths.length === 0) return;

  if (session?.access_token) {
    try {
      await fetch("/api/photos/delete", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ paths }),
      });
    } catch (err) {
      console.warn("Fallo en /api/photos/delete:", err);
    }
  }

  try {
    await supabase.storage.from("summit-photos").remove(paths);
  } catch {
    // Ignore if not present in Supabase Storage
  }
}
