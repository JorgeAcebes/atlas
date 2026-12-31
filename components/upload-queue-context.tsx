"use client";

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Check, AlertCircle, RefreshCw, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { precompressPhotoFile } from "@/lib/image-utils";
import { seedPhotoServiceWorkerCache } from "@/lib/image-preloader";
import { getPhotoDisplayUrl, uploadPhotoBlobsBatch } from "@/lib/photo-client";
import { SIGNED_OUT_EVENT } from "@/lib/events";
import { formatOfflineAwareError } from "@/lib/offline-utils";
import type { SummitPhoto } from "@/components/tracker/types";

export interface QueuedPhotoItem {
  tempId: string;
  tempUrl: string;
  file: File | Blob;
  fileName: string;
  shotAt: string;
}

export interface EnqueuePhotoUploadJob {
  items: QueuedPhotoItem[];
  summitId: string;
  expectedSummitId: string;
  takenOn: string;
  userId: string;
  session: any;
  onComplete: (result: { inserted: SummitPhoto[]; replacedTempIds: string[] }) => void;
  onDiscardFailed?: (tempIds: string[]) => void;
}

interface UploadJobState {
  id: string;
  totalCount: number;
  uploadedCount: number;
  status: "uploading" | "done" | "error";
  exiting?: boolean;
  errorMessage?: string;
  job: EnqueuePhotoUploadJob;
}

interface NoticeToastState {
  id: string;
  message: string;
  exiting: boolean;
}

interface UploadQueueContextValue {
  enqueuePhotoUpload: (job: EnqueuePhotoUploadJob) => void;
  hasActiveUploads: boolean;
  showToast: (message: string, durationMs?: number) => void;
  clearToast: () => void;
}

const UploadQueueContext = createContext<UploadQueueContextValue>({
  enqueuePhotoUpload: () => {},
  hasActiveUploads: false,
  showToast: () => {},
  clearToast: () => {},
});

export function UploadQueueProvider({ children }: { children: React.ReactNode }) {
  const [jobs, setJobs] = useState<UploadJobState[]>([]);
  const [notices, setNotices] = useState<NoticeToastState[]>([]);
  const mountedRef = useRef(true);
  const sessionGenRef = useRef(0);
  const dismissTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noticeExitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleSignedOutClear = useCallback(() => {
    sessionGenRef.current += 1;
    Object.values(dismissTimersRef.current).forEach(clearTimeout);
    dismissTimersRef.current = {};
    setJobs((prev) => {
      prev.forEach((jobState) => {
        jobState.job.items.forEach((item) => {
          if (item.tempUrl.startsWith("blob:")) {
            try {
              URL.revokeObjectURL(item.tempUrl);
            } catch {
              /* ignore */
            }
          }
        });
      });
      return [];
    });
    setNotices([]);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    window.addEventListener(SIGNED_OUT_EVENT, handleSignedOutClear);
    return () => {
      mountedRef.current = false;
      window.removeEventListener(SIGNED_OUT_EVENT, handleSignedOutClear);
      Object.values(dismissTimersRef.current).forEach(clearTimeout);
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
      if (noticeExitTimerRef.current) clearTimeout(noticeExitTimerRef.current);
    };
  }, [handleSignedOutClear]);

  const clearToast = useCallback(() => {
    if (noticeTimerRef.current) {
      clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
    if (noticeExitTimerRef.current) {
      clearTimeout(noticeExitTimerRef.current);
      noticeExitTimerRef.current = null;
    }
    setNotices((prev) => prev.map((n) => ({ ...n, exiting: true })));
    noticeExitTimerRef.current = setTimeout(() => {
      if (mountedRef.current) {
        setNotices([]);
      }
      noticeExitTimerRef.current = null;
    }, 200);
  }, []);

  const showToast = useCallback((message: string, durationMs?: number) => {
    const trimmed = message.trim();
    if (!trimmed) {
      clearToast();
      return;
    }
    const effectiveDuration = durationMs ?? (trimmed.length > 60 ? 4500 : 3500);
    if (noticeTimerRef.current) {
      clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
    if (noticeExitTimerRef.current) {
      clearTimeout(noticeExitTimerRef.current);
      noticeExitTimerRef.current = null;
    }
    const id =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `notice-${Date.now()}-${Math.random()}`;
    setNotices([{ id, message: trimmed, exiting: false }]);
    noticeTimerRef.current = setTimeout(() => {
      noticeTimerRef.current = null;
      if (!mountedRef.current) return;
      setNotices((prev) => prev.map((n) => (n.id === id ? { ...n, exiting: true } : n)));
      noticeExitTimerRef.current = setTimeout(() => {
        if (mountedRef.current) {
          setNotices((prev) => prev.filter((n) => n.id !== id));
        }
        noticeExitTimerRef.current = null;
      }, 200);
    }, effectiveDuration);
  }, [clearToast]);

  const hasActiveUploads = jobs.some((j) => j.status === "uploading");

  // Guard strictly while an upload batch is actively in flight so users don't accidentally drop photos
  useEffect(() => {
    if (!hasActiveUploads || typeof window === "undefined") return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasActiveUploads]);

  const executeJob = useCallback(async (jobId: string, job: EnqueuePhotoUploadJob) => {
    const mySessionGen = sessionGenRef.current;
    try {
      if (!supabase) {
        throw new Error("Cliente Supabase no disponible.");
      }

      const validItems = job.items.filter(
        (item) => !item.file.type || item.file.type.startsWith("image/")
      );
      if (validItems.length === 0) {
        if (mountedRef.current) {
          setJobs((prev) => prev.filter((j) => j.id !== jobId));
        }
        return;
      }

      const compressedBlobs = await Promise.all(
        validItems.map((item) => precompressPhotoFile(item.file))
      );

      if (mountedRef.current) {
        setJobs((prev) =>
          prev.map((j) =>
            j.id === jobId ? { ...j, uploadedCount: Math.max(0, Math.floor(validItems.length / 2)) } : j
          )
        );
      }

      const { data: freshSessionData } = await supabase.auth.getSession();
      const freshSession = freshSessionData?.session || job.session;
      if (sessionGenRef.current !== mySessionGen) return;
      const completedTempIds = new Set<string>();
      await uploadPhotoBlobsBatch({
        items: validItems.map((item, idx) => ({
          blob: compressedBlobs[idx],
          fileName: item.fileName,
          shotAt: item.shotAt,
        })),
        summitId: job.summitId,
        session: freshSession,
        commit: {
          expectedSummitId: job.expectedSummitId,
          takenOn: job.takenOn,
        },
        onChunkUploaded: async (chunkResults, chunkIndices) => {
          const chunkItems = chunkIndices.map((idx) => validItems[idx]);
          const chunkBlobs = chunkIndices.map((idx) => compressedBlobs[idx]);
          if (sessionGenRef.current !== mySessionGen) {
            chunkItems.forEach((item) => {
              if (item.tempUrl.startsWith("blob:")) {
                try {
                  URL.revokeObjectURL(item.tempUrl);
                } catch {
                  /* ignore */
                }
              }
            });
            return;
          }

          const missingIndices: number[] = [];
          const mergedByPos: Array<SummitPhoto | null> = chunkResults.map((res, idx) => {
            if (res.insertedPhoto && res.insertedPhoto.id) {
              return res.insertedPhoto as SummitPhoto;
            }
            missingIndices.push(idx);
            return null;
          });

          if (missingIndices.length > 0) {
            const rowsToInsert = missingIndices.map((idx) => {
              const res = chunkResults[idx];
              return {
                user_id: job.userId,
                summit_id: job.expectedSummitId,
                storage_path: res.storagePath,
                public_url: res.publicUrl,
                file_size: res.fileSize,
                taken_on: job.takenOn,
                shot_at: chunkItems[idx].shotAt,
              };
            });

            const { data: insertedData, error: dbError } = await supabase!
              .from("summit_photos")
              .insert(rowsToInsert)
              .select();

            if (dbError || !insertedData) {
              throw new Error(
                dbError?.message || "No se pudieron guardar las fotos en la base de datos."
              );
            }
            missingIndices.forEach((pos, i) => {
              if (insertedData[i]) {
                mergedByPos[pos] = insertedData[i] as SummitPhoto;
              }
            });
          }

          const insertedPhotos = mergedByPos.filter((row): row is SummitPhoto => Boolean(row));

          await Promise.all(
            insertedPhotos.map((row, idx) => {
              const blob = chunkBlobs[idx];
              const displayUrl = getPhotoDisplayUrl(row.public_url, row.storage_path);
              return blob && displayUrl
                ? seedPhotoServiceWorkerCache(displayUrl, blob)
                : Promise.resolve();
            })
          );

          const chunkTempIds = chunkItems.map((item) => item.tempId);
          chunkTempIds.forEach((id) => completedTempIds.add(id));

          if (sessionGenRef.current === mySessionGen) {
            job.onComplete({
              inserted: insertedPhotos,
              replacedTempIds: chunkTempIds,
            });
          }

          setTimeout(() => {
            chunkItems.forEach((item) => {
              if (item.tempUrl.startsWith("blob:")) {
                try {
                  URL.revokeObjectURL(item.tempUrl);
                } catch {
                  /* ignore */
                }
              }
            });
          }, 400);

          if (mountedRef.current) {
            setJobs((prev) =>
              prev.map((j) => {
                if (j.id !== jobId) return j;
                const remainingItems = j.job.items.filter(
                  (it) => !completedTempIds.has(it.tempId)
                );
                return {
                  ...j,
                  uploadedCount: j.totalCount - remainingItems.length,
                  job: {
                    ...j.job,
                    items: remainingItems,
                  },
                };
              })
            );
          }
        },
      });

      if (mountedRef.current) {
        setJobs((prev) =>
          prev.map((j) =>
            j.id === jobId ? { ...j, status: "done", uploadedCount: j.totalCount } : j
          )
        );
        if (dismissTimersRef.current[jobId]) clearTimeout(dismissTimersRef.current[jobId]);
        dismissTimersRef.current[jobId] = setTimeout(() => {
          if (mountedRef.current) {
            setJobs((prev) => prev.map((j) => (j.id === jobId ? { ...j, exiting: true } : j)));
          }
          dismissTimersRef.current[jobId] = setTimeout(() => {
            if (mountedRef.current) {
              setJobs((prev) => prev.filter((j) => j.id !== jobId));
            }
            delete dismissTimersRef.current[jobId];
          }, 210);
        }, 2500);
      }
    } catch (err: any) {
      if (mountedRef.current) {
        setJobs((prev) =>
          prev.map((j) =>
            j.id === jobId
              ? {
                  ...j,
                  status: "error",
                  errorMessage: formatOfflineAwareError(err, "Error al subir las fotos."),
                }
              : j
          )
        );
      }
    }
  }, []);

  const enqueuePhotoUpload = useCallback(
    (job: EnqueuePhotoUploadJob) => {
      if (!job.items || job.items.length === 0) return;
      const id =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random()}`;
      setJobs((prev) => [
        ...prev,
        {
          id,
          totalCount: job.items.length,
          uploadedCount: 0,
          status: "uploading",
          job,
        },
      ]);
      void executeJob(id, job);
    },
    [executeJob]
  );

  const handleRetry = (jobState: UploadJobState) => {
    setJobs((prev) =>
      prev.map((j) =>
        j.id === jobState.id
          ? { ...j, status: "uploading", uploadedCount: 0, errorMessage: undefined }
          : j
      )
    );
    void executeJob(jobState.id, jobState.job);
  };

  const handleDismiss = (jobState: UploadJobState) => {
    if (jobState.status === "error") {
      jobState.job.onDiscardFailed?.(jobState.job.items.map((item) => item.tempId));
      jobState.job.items.forEach((item) => {
        if (item.tempUrl.startsWith("blob:")) {
          try {
            URL.revokeObjectURL(item.tempUrl);
          } catch {
            /* ignore */
          }
        }
      });
    }
    if (dismissTimersRef.current[jobState.id]) {
      clearTimeout(dismissTimersRef.current[jobState.id]);
      delete dismissTimersRef.current[jobState.id];
    }
    setJobs((prev) => prev.filter((j) => j.id !== jobState.id));
  };

  return (
    <UploadQueueContext.Provider value={{ enqueuePhotoUpload, hasActiveUploads, showToast, clearToast }}>
      {children}
      {(jobs.length > 0 || notices.length > 0) && (
        <div className="upload-queue-stack" role="status" aria-live="polite">
          {jobs.map((jobState) => (
            <div
              key={jobState.id}
              className={`upload-queue-toast upload-queue-toast--${jobState.status}${
                jobState.exiting ? " upload-queue-toast--exiting" : ""
              }`}
            >
              {jobState.status === "uploading" && (
                <>
                  <span className="upload-queue-spinner" aria-hidden="true" />
                  <span className="upload-queue-text">
                    {jobState.totalCount === 1
                      ? "Subiendo foto en segundo plano..."
                      : `Subiendo ${jobState.totalCount} fotos (${jobState.uploadedCount}/${jobState.totalCount})...`}
                  </span>
                </>
              )}
              {jobState.status === "done" && (
                <>
                  <Check size={15} className="upload-queue-icon-done" aria-hidden="true" />
                  <span className="upload-queue-text">
                    {jobState.totalCount === 1 ? "Foto subida" : "Fotos subidas"}
                  </span>
                </>
              )}
              {jobState.status === "error" && (
                <>
                  <AlertCircle size={15} className="upload-queue-icon-err" aria-hidden="true" />
                  <span className="upload-queue-text" title={jobState.errorMessage}>
                    {jobState.errorMessage || "Error al subir fotos"}
                  </span>
                  <button
                    type="button"
                    className="upload-queue-btn"
                    onClick={() => handleRetry(jobState)}
                    title="Reintentar subida"
                  >
                    <RefreshCw size={13} />
                    Reintentar
                  </button>
                  <button
                    type="button"
                    className="upload-queue-close"
                    onClick={() => handleDismiss(jobState)}
                    aria-label="Cerrar aviso"
                    title="Cerrar"
                  >
                    <X size={14} />
                  </button>
                </>
              )}
            </div>
          ))}
          {notices.map((notice) => (
            <div
              key={notice.id}
              className={`upload-queue-toast upload-queue-toast--notice${
                notice.exiting ? " upload-queue-toast--exiting" : ""
              }`}
            >
              <span className="upload-queue-text upload-queue-text--notice">{notice.message}</span>
            </div>
          ))}
        </div>
      )}
    </UploadQueueContext.Provider>
  );
}

export function useUploadQueue() {
  return useContext(UploadQueueContext);
}

export function useToast() {
  const { showToast, clearToast } = useContext(UploadQueueContext);
  return { showToast, clearToast };
}
