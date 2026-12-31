"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { countries } from "@/data/countries";
import { getIconComponent } from "@/components/icons";
import { LocationSearch } from "@/components/location-search";
import { CompanionSelector } from "@/components/companion-selector";
import { ConfirmModal } from "@/components/confirm-modal";
import { getLinkPlaceholders } from "@/lib/link-utils";
import { precompressPhotoFile } from "@/lib/image-utils";
import { getPhotoDisplayUrl } from "@/lib/photo-client";
import type { CompanionProfile } from "@/lib/companions";
import { IconCamera, IconClose } from "./tracker-icons";
import type { SelectedItem, SummitPhoto } from "./types";

export interface RecordFormDraft {
  originalAchievedOn: string | null;
  editingExpRecordId: string | null;
  climbDate: string | null;
  climbEndDate: string | null;
  isDateUnknown: boolean;
  isEndDateEnabled: boolean;
  isDateModified: boolean;
  notes: string;
  link: string;
  linkName: string;
  link2: string;
  linkName2: string;
  showSecondLink: boolean;
  locationName: string;
  selectedLatLng: { lat: number; lng: number } | null;
  selectedCompanions: CompanionProfile[];
  companionStatuses: Record<string, "pending" | "accepted" | "rejected" | "separated">;
  currentTripGroupId: string | null;
  originalTripDates: { start: string; end?: string | null } | null;
  files: File[];
  deletedRecordPhotoIds: string[];
}

export interface RecordSavePayload {
  climbDate: string | null;
  climbEndDate: string | null;
  isDateUnknown: boolean;
  isEndDateEnabled: boolean;
  originalAchievedOn: string | null;
  editingExpRecordId: string | null;
  notes: string;
  link: string;
  linkName: string;
  link2: string;
  linkName2: string;
  locationName: string;
  selectedLatLng: { lat: number; lng: number } | null;
  selectedCompanions: CompanionProfile[];
  companionStatuses: Record<string, "pending" | "accepted" | "rejected" | "separated">;
  currentTripGroupId: string | null;
  originalTripDates: { start: string; end?: string | null } | null;
  files: File[];
  deletedRecordPhotoIds: string[];
}

interface RecordFormModalProps {
  selected: SelectedItem;
  isPeaks: boolean;
  isExp: boolean;
  fromStats: boolean;
  saving: boolean;
  initialDraft: RecordFormDraft;
  photos: SummitPhoto[];
  selectedPhotosForEdit: string[];
  onRemoveGalleryPhoto: (photoId: string) => void;
  onNotice: (msg: string) => void;
  onPickLocationOnMap: (draftSnapshot: RecordFormDraft) => void;
  onSave: (payload: RecordSavePayload) => void;
  onDelete: (editingExpRecordId: string | null, originalAchievedOn: string | null) => void;
  onClose: () => void;
}

const countriesIdSet = new Set(countries.map((c) => c.id));

function toLocalIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseDateValue(dateStr: string | null): Date | null {
  if (!dateStr || dateStr === "1900-01-01") return null;
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
    ? new Date(`${dateStr}T12:00:00`)
    : new Date(dateStr);
  return isNaN(parsed.getTime()) ? null : parsed;
}

export function RecordFormModal({
  selected,
  isPeaks,
  isExp,
  fromStats,
  saving,
  initialDraft,
  photos,
  selectedPhotosForEdit,
  onRemoveGalleryPhoto,
  onNotice,
  onPickLocationOnMap,
  onSave,
  onDelete,
  onClose,
}: RecordFormModalProps) {
  const [climbDate, setClimbDate] = useState<Date | null>(() => parseDateValue(initialDraft.climbDate));
  const [climbEndDate, setClimbEndDate] = useState<Date | null>(() =>
    parseDateValue(initialDraft.climbEndDate)
  );
  const [isDateUnknown, setIsDateUnknown] = useState(initialDraft.isDateUnknown);
  const [isEndDateEnabled, setIsEndDateEnabled] = useState(initialDraft.isEndDateEnabled);
  const [isDateModified, setIsDateModified] = useState(initialDraft.isDateModified);
  const [notes, setNotes] = useState(initialDraft.notes);
  const [link, setLink] = useState(initialDraft.link);
  const [linkName, setLinkName] = useState(initialDraft.linkName);
  const [link2, setLink2] = useState(initialDraft.link2);
  const [linkName2, setLinkName2] = useState(initialDraft.linkName2);
  const [showSecondLink, setShowSecondLink] = useState(initialDraft.showSecondLink);
  const [swapOffset, setSwapOffset] = useState(0);
  const [swapFlipCount, setSwapFlipCount] = useState(0);
  const linkRow1Ref = useRef<HTMLDivElement | null>(null);
  const linkRow2Ref = useRef<HTMLDivElement | null>(null);
  const swapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pendingPhotoRemoval, setPendingPhotoRemoval] = useState<
    | { kind: "existing"; id: string }
    | { kind: "local"; index: number }
    | { kind: "gallery"; id: string }
    | null
  >(null);
  const [pendingLinkRemoval, setPendingLinkRemoval] = useState<1 | 2 | null>(null);

  useEffect(() => {
    return () => {
      if (swapTimerRef.current) clearTimeout(swapTimerRef.current);
    };
  }, []);

  const handleSwapLinks = () => {
    if (swapOffset !== 0 || !linkRow1Ref.current || !linkRow2Ref.current) return;
    const dy =
      linkRow2Ref.current.getBoundingClientRect().top -
      linkRow1Ref.current.getBoundingClientRect().top;
    if (!dy) return;
    setSwapOffset(dy);
    setSwapFlipCount((c) => c + 1);
    swapTimerRef.current = setTimeout(() => {
      setLink(link2);
      setLinkName(linkName2);
      setLink2(link);
      setLinkName2(linkName);
      setSwapOffset(0);
      swapTimerRef.current = null;
    }, 260);
  };
  const [locationName, setLocationName] = useState(initialDraft.locationName);
  const [selectedLatLng, setSelectedLatLng] = useState(initialDraft.selectedLatLng);
  const [selectedCompanions, setSelectedCompanions] = useState<CompanionProfile[]>(
    initialDraft.selectedCompanions
  );
  const userEditedCompanionsRef = useRef(false);
  const [files, setFiles] = useState<File[]>(initialDraft.files);
  const [deletedRecordPhotoIds, setDeletedRecordPhotoIds] = useState<string[]>(
    initialDraft.deletedRecordPhotoIds
  );

  // Synchronize async companion fetches or returning from map location picker cleanly
  // without clobbering manual companion changes made before the async fetch finished.
  useEffect(() => {
    if (!userEditedCompanionsRef.current) {
      setSelectedCompanions(initialDraft.selectedCompanions);
    }
  }, [initialDraft.selectedCompanions]);

  useEffect(() => {
    if (initialDraft.selectedLatLng) setSelectedLatLng(initialDraft.selectedLatLng);
    if (initialDraft.locationName) setLocationName(initialDraft.locationName);
  }, [initialDraft.selectedLatLng, initialDraft.locationName]);

  const locationWrapperRef = useRef<HTMLDivElement | null>(null);
  const submitRef = useRef<() => void>(() => {});
  const modalKeyStateRef = useRef({
    saving: false,
    hasNestedConfirm: false,
  });
  modalKeyStateRef.current = {
    saving,
    hasNestedConfirm: Boolean(pendingPhotoRemoval) || pendingLinkRemoval !== null,
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (pendingPhotoRemoval) {
          setPendingPhotoRemoval(null);
          return;
        }
        if (pendingLinkRemoval !== null) {
          setPendingLinkRemoval(null);
          return;
        }
        onClose();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        if (!modalKeyStateRef.current.saving && !modalKeyStateRef.current.hasNestedConfirm) {
          e.preventDefault();
          submitRef.current();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, pendingPhotoRemoval, pendingLinkRemoval]);

  // Revoke preview blob URLs properly to avoid memory leaks
  const [filePreviews, setFilePreviews] = useState<string[]>([]);
  useEffect(() => {
    const urls = files.map((file) => URL.createObjectURL(file));
    setFilePreviews(urls);
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [files]);

  const isSelectedExperience = selected.itemType === "experience";
  const currentRecordSummitId = selected.sub_item_id
    ? `${selected.id}::${selected.sub_item_id}`
    : selected.id;
  const currentRecordDate = isDateUnknown
    ? "1900-01-01"
    : climbDate ? toLocalIsoDate(climbDate) : toLocalIsoDate(new Date());

  const existingRecordPhotos = useMemo(() => {
    return photos.filter((p) => {
      const matchesSummit =
        p.summit_id === currentRecordSummitId ||
        (!selected.sub_item_id && p.summit_id === selected.id) ||
        (isSelectedExperience &&
          selected.sub_item_id &&
          (p.summit_id === currentRecordSummitId || p.summit_id === selected.id));
      if (!matchesSummit) return false;
      if (deletedRecordPhotoIds.includes(p.id)) return false;

      if (initialDraft.originalAchievedOn) {
        if (p.taken_on === initialDraft.originalAchievedOn) return true;
        if (
          currentRecordDate &&
          currentRecordDate !== initialDraft.originalAchievedOn &&
          p.taken_on === currentRecordDate
        ) {
          return true;
        }
        return false;
      }
      return p.taken_on === currentRecordDate;
    });
  }, [
    photos,
    selected.id,
    selected.sub_item_id,
    isSelectedExperience,
    currentRecordSummitId,
    deletedRecordPhotoIds,
    initialDraft.originalAchievedOn,
    currentRecordDate,
  ]);

  const galleryPhotosToAdd = useMemo(() => {
    const photoMap = new Map(photos.map((p) => [p.id, p]));
    const existingSet = new Set(existingRecordPhotos.map((p) => p.id));
    return selectedPhotosForEdit
      .map((id) => photoMap.get(id))
      .filter((p): p is SummitPhoto => Boolean(p) && !existingSet.has(p!.id));
  }, [selectedPhotosForEdit, photos, existingRecordPhotos]);

  const totalModalPhotos =
    existingRecordPhotos.length + galleryPhotosToAdd.length + files.length;
  const isPhotoLimitReached = totalModalPhotos >= 4;

  const onFilesChanged = (event: React.ChangeEvent<HTMLInputElement>) => {
    const nextFiles = Array.from(event.target.files ?? []);
    const validFiles = nextFiles.filter((f) => !f.type || f.type.startsWith("image/"));
    const currentTotal =
      existingRecordPhotos.length + galleryPhotosToAdd.length + files.length;
    const remainingSlots = Math.max(0, 4 - currentTotal);

    if (currentTotal + validFiles.length > 4) {
      if (remainingSlots === 0) {
        onNotice("Máximo 4 fotos por registro. Ya has alcanzado el límite de 4 fotos.");
        event.target.value = "";
        return;
      }

      const filesToAdd = validFiles.slice(0, remainingSlots);
      filesToAdd.forEach((f) => {
        if (f.type.startsWith("image/")) {
          void precompressPhotoFile(f);
        }
      });
      setFiles((prev) => [...prev, ...filesToAdd]);
      if (!isDateUnknown && !isDateModified && filesToAdd[0]?.lastModified) {
        setClimbDate(new Date(filesToAdd[0].lastModified));
      }
      onNotice(
        remainingSlots === 4
          ? "Máximo 4 fotos por registro. Solo se pueden subir 4 fotos; se han añadido las 4 primeras seleccionadas."
          : `Máximo 4 fotos por registro. Solo se pueden subir 4 fotos; se ha${
              filesToAdd.length === 1
                ? " añadido la primera foto seleccionada"
                : `n añadido las ${filesToAdd.length} primeras fotos seleccionadas`
            }.`
      );
      event.target.value = "";
      return;
    }

    validFiles.forEach((f) => {
      if (f.type.startsWith("image/")) {
        void precompressPhotoFile(f);
      }
    });
    setFiles((prev) => [...prev, ...validFiles]);
    if (!isDateUnknown && !isDateModified && validFiles[0]?.lastModified) {
      setClimbDate(new Date(validFiles[0].lastModified));
    }
    event.target.value = "";
  };

  const buildSnapshot = (): RecordFormDraft => ({
    ...initialDraft,
    climbDate: climbDate ? toLocalIsoDate(climbDate) : null,
    climbEndDate: climbEndDate ? toLocalIsoDate(climbEndDate) : null,
    isDateUnknown,
    isEndDateEnabled,
    isDateModified,
    notes,
    link,
    linkName,
    link2,
    linkName2,
    showSecondLink,
    locationName,
    selectedLatLng,
    selectedCompanions,
    files,
    deletedRecordPhotoIds,
  });

  const handleSubmit = () => {
    if (isSelectedExperience && (!selectedLatLng || selectedLatLng.lat === undefined)) {
      onNotice("Debes situar la experiencia en el mapa o buscar una ubicación primero.");
      locationWrapperRef.current?.querySelector<HTMLInputElement>("input")?.focus();
      return;
    }

    const startIso = climbDate ? toLocalIsoDate(climbDate) : null;
    const rawEndIso = climbEndDate ? toLocalIsoDate(climbEndDate) : null;
    const clampedEndIso =
      isEndDateEnabled && !isDateUnknown && startIso && rawEndIso && rawEndIso < startIso
        ? startIso
        : rawEndIso;

    onSave({
      climbDate: startIso,
      climbEndDate: clampedEndIso,
      isDateUnknown,
      isEndDateEnabled,
      originalAchievedOn: initialDraft.originalAchievedOn,
      editingExpRecordId: initialDraft.editingExpRecordId,
      notes,
      link,
      linkName,
      link2,
      linkName2,
      locationName,
      selectedLatLng,
      selectedCompanions,
      companionStatuses: initialDraft.companionStatuses,
      currentTripGroupId: initialDraft.currentTripGroupId,
      originalTripDates: initialDraft.originalTripDates,
      files,
      deletedRecordPhotoIds,
    });
  };
  submitRef.current = handleSubmit;

  const isRecordExp = Boolean(isExp || isSelectedExperience);
  const linkPlaceholders = getLinkPlaceholders(isPeaks, isRecordExp);
  const todayIso = toLocalIsoDate(new Date());
  const yesterdayIso = toLocalIsoDate(new Date(Date.now() - 86400000));
  const maxDateIso = todayIso;
  const activeDateIso = !isDateUnknown && climbDate ? toLocalIsoDate(climbDate) : null;

  return (
    <div
      className="modal-backdrop"
      style={fromStats ? { zIndex: 10200 } : undefined}
      onWheel={(e) => e.stopPropagation()}
    >
      <section
        className="record-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="record-dialog-title"
        style={{ overscrollBehavior: "contain" }}
      >
        <button type="button" className="icon-button" onClick={onClose} aria-label="Cerrar">
          <IconClose />
        </button>
        <span className="eyebrow">
          {isPeaks
            ? "REGISTRAR ASCENSIÓN"
            : isSelectedExperience
              ? "REGISTRAR EXPERIENCIA"
              : "REGISTRAR VISITA"}
        </span>
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 4 }}>
          {isSelectedExperience && selected.iconName && (
            <span style={{ color: "var(--ink)" }}>
              {getIconComponent(selected.iconName, 26)}
            </span>
          )}
          <h2 id="record-dialog-title" style={{ margin: 0, fontSize: "1.35rem", lineHeight: "1.2" }}>
            {selected.title}
          </h2>
        </div>

        {isSelectedExperience ? (
          selected.subtitle ? <p>{selected.subtitle}</p> : null
        ) : countriesIdSet.has(selected.id) ? null : (
          <p>{selected.subtitle ? `${selected.label} · ${selected.subtitle}` : selected.label}</p>
        )}

        {isSelectedExperience && (
          <div ref={locationWrapperRef} style={{ marginBottom: 16, zIndex: 50 }}>
            <div style={{ marginBottom: 8 }}>
              <label className="field-label" style={{ display: "block", marginBottom: 4 }}>
                Ubicación
              </label>
              <LocationSearch
                value={locationName}
                onChange={setLocationName}
                onSelect={(lat, lng, name) => {
                  setSelectedLatLng({ lat, lng });
                  setLocationName(name);
                }}
                placeholder="Buscar país, región, ciudad..."
                className="notes-input"
              />
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: -4 }}>
              <button
                type="button"
                className="button button--quiet button--small"
                onClick={() => onPickLocationOnMap(buildSnapshot())}
                style={{ color: "var(--pine)", padding: "4px 8px" }}
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  style={{ width: 14, height: 14, marginRight: 6 }}
                >
                  <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                  <circle cx="12" cy="10" r="3" />
                </svg>
                Modificar ubicación
              </button>
            </div>
          </div>
        )}

        <div className="field-label" style={{ marginBottom: 18 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 8,
            }}
          >
            <span>
              {isPeaks
                ? "Fecha de la ascensión"
                : isExp
                  ? "Fecha de la experiencia"
                  : "Fecha de la visita"}
            </span>
            {!isDateUnknown && !isEndDateEnabled && (
              <button
                type="button"
                className="diff-toggle"
                style={{ fontSize: "0.85em", padding: "4px 8px", height: "auto" }}
                onClick={() => {
                  setIsEndDateEnabled(true);
                  if (!climbEndDate && climbDate) {
                    setClimbEndDate(new Date(climbDate));
                    setIsDateModified(true);
                  }
                }}
              >
                <svg
                  className="diff-toggle-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  style={{ width: 14, height: 14 }}
                >
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="16" />
                  <line x1="8" y1="12" x2="16" y2="12" />
                </svg>
                Fecha finalización
              </button>
            )}
          </div>

          {isDateUnknown ? (
            <button
              type="button"
              className="button button--outline button--wide"
              onClick={() => {
                setIsDateUnknown(false);
                setClimbDate(new Date());
                setIsDateModified(true);
              }}
            >
              Establecer fecha
            </button>
          ) : isEndDateEnabled ? (
            <div style={{ display: "flex", alignItems: "flex-end", gap: "8px", marginTop: 4 }}>
              <div style={{ display: "flex", flexDirection: "column", flex: 1, gap: 4 }}>
                <label style={{ fontSize: "0.8em", color: "var(--muted)" }}>Comienzo</label>
                <input
                  type="date"
                  value={climbDate ? toLocalIsoDate(climbDate) : ""}
                  onChange={(e) => {
                    setClimbDate(
                      e.target.value ? new Date(`${e.target.value}T12:00:00`) : new Date()
                    );
                    setIsDateModified(true);
                  }}
                  max={maxDateIso}
                  style={{ padding: "0 12px", margin: 0, height: "35px", boxSizing: "border-box" }}
                />
              </div>
              <div style={{ display: "flex", flexDirection: "column", flex: 1, gap: 4 }}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                  }}
                >
                  <label style={{ fontSize: "0.8em", color: "var(--muted)" }}>Fin</label>
                  <button
                    type="button"
                    className="button button--quiet"
                    style={{ padding: 0, height: 16, minWidth: "auto", border: "none" }}
                    onClick={() => {
                      setIsEndDateEnabled(false);
                      setClimbEndDate(null);
                    }}
                    title="Quitar fecha finalización"
                  >
                    <IconClose style={{ width: 12, height: 12 }} />
                  </button>
                </div>
                <input
                  type="date"
                  value={climbEndDate ? toLocalIsoDate(climbEndDate) : ""}
                  onChange={(e) => {
                    setClimbEndDate(
                      e.target.value ? new Date(`${e.target.value}T12:00:00`) : new Date()
                    );
                    setIsDateModified(true);
                  }}
                  min={climbDate ? toLocalIsoDate(climbDate) : ""}
                  max={maxDateIso}
                  style={{ padding: "0 12px", margin: 0, height: "35px", boxSizing: "border-box" }}
                />
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <label style={{ fontSize: "0.8em", visibility: "hidden" }}>X</label>
                <button
                  type="button"
                  className="button button--quiet"
                  onClick={() => {
                    setIsDateUnknown(true);
                    setClimbDate(null);
                    setClimbEndDate(null);
                    setIsEndDateEnabled(false);
                    setIsDateModified(true);
                  }}
                  title="Quitar fechas"
                  style={{
                    padding: 0,
                    minWidth: "auto",
                    width: "35px",
                    height: "35px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    margin: 0,
                  }}
                >
                  <IconClose style={{ width: 16, height: 16 }} />
                </button>
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", alignItems: "center", gap: "8px", marginTop: 4 }}>
              <input
                type="date"
                value={climbDate ? toLocalIsoDate(climbDate) : ""}
                onChange={(e) => {
                  setClimbDate(
                    e.target.value ? new Date(`${e.target.value}T12:00:00`) : new Date()
                  );
                  setIsDateModified(true);
                }}
                max={maxDateIso}
                style={{
                  flex: 1,
                  padding: "0 12px",
                  margin: 0,
                  height: "35px",
                  boxSizing: "border-box",
                }}
              />
              <button
                type="button"
                className="button button--quiet"
                onClick={() => {
                  setIsDateUnknown(true);
                  setClimbDate(null);
                  setIsDateModified(true);
                }}
                title="Quitar fecha"
                style={{
                  padding: 0,
                  minWidth: "auto",
                  width: "35px",
                  height: "35px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  margin: 0,
                }}
              >
                <IconClose style={{ width: 16, height: 16 }} />
              </button>
            </div>
          )}

          {!isEndDateEnabled && (
            <div className="record-date-presets" role="group" aria-label="Atajos de fecha">
              <button
                type="button"
                className={`record-date-preset-btn ${activeDateIso === todayIso ? "record-date-preset-btn--active" : ""}`}
                onClick={() => {
                  setIsDateUnknown(false);
                  setClimbDate(new Date());
                  setIsDateModified(true);
                }}
              >
                Hoy
              </button>
              <button
                type="button"
                className={`record-date-preset-btn ${activeDateIso === yesterdayIso ? "record-date-preset-btn--active" : ""}`}
                onClick={() => {
                  setIsDateUnknown(false);
                  setClimbDate(new Date(Date.now() - 86400000));
                  setIsDateModified(true);
                }}
              >
                Ayer
              </button>
              <button
                type="button"
                className={`record-date-preset-btn ${isDateUnknown ? "record-date-preset-btn--active" : ""}`}
                onClick={() => {
                  setIsDateUnknown(true);
                  setClimbDate(null);
                  setClimbEndDate(null);
                  setIsDateModified(true);
                }}
              >
                Sin fecha
              </button>
            </div>
          )}
        </div>

        <div className="field-label" style={{ marginBottom: 13 }}>
          <span>Añadir fotos</span>
          <label
            className={`file-dropzone ${isPhotoLimitReached ? "file-dropzone--disabled" : ""}`}
            style={
              isPhotoLimitReached
                ? {
                    opacity: 0.45,
                    cursor: "not-allowed",
                    borderColor: "var(--muted)",
                    background: "rgba(0, 0, 0, 0.04)",
                  }
                : undefined
            }
            title={
              isPhotoLimitReached
                ? "Máximo 4 fotos por registro. Ya has alcanzado el límite."
                : undefined
            }
            onClick={(e) => {
              if (isPhotoLimitReached) e.preventDefault();
            }}
            onDragOver={(e) => {
              if (isPhotoLimitReached) e.preventDefault();
            }}
            onDrop={(e) => {
              if (isPhotoLimitReached) {
                e.preventDefault();
                e.stopPropagation();
              }
            }}
          >
            <IconCamera />
            <span className="file-dropzone-text">
              <span className="hide-on-mobile">
                {isPhotoLimitReached
                  ? "Límite alcanzado (máx. 4 fotos)"
                  : "Sube o arrastra tus fotos aquí"}
              </span>
              <span className="show-on-mobile">
                {isPhotoLimitReached ? "Máx. 4 fotos alcanzado" : "Sube tus fotos aquí"}
              </span>
            </span>
            <input
              type="file"
              accept="image/*"
              multiple
              onChange={onFilesChanged}
              disabled={isPhotoLimitReached}
            />
          </label>
        </div>

        {(existingRecordPhotos.length > 0 || files.length > 0 || galleryPhotosToAdd.length > 0) && (
          <div
            style={{
              marginTop: "12px",
              display: "flex",
              gap: "8px",
              overflowX: "auto",
              paddingBottom: "8px",
            }}
          >
            {existingRecordPhotos.map((photo) => (
              <div key={`existing-${photo.id}`} style={{ position: "relative", display: "inline-block" }}>
                <img
                  src={getPhotoDisplayUrl(photo.public_url, photo.storage_path, { width: 160 })}
                  alt="preview guardada"
                  style={{
                    width: "48px",
                    height: "48px",
                    objectFit: "cover",
                    borderRadius: "4px",
                    border: "1px solid var(--line)",
                  }}
                />
                <button
                  type="button"
                  onClick={() => setPendingPhotoRemoval({ kind: "existing", id: photo.id })}
                  title="Quitar foto del registro"
                  style={{
                    position: "absolute",
                    top: "2px",
                    right: "2px",
                    background: "#e74c3c",
                    color: "white",
                    width: "16px",
                    height: "16px",
                    borderRadius: "50%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    border: "none",
                    cursor: "pointer",
                    padding: 0,
                    zIndex: 10,
                  }}
                >
                  <IconClose style={{ width: 10, height: 10 }} />
                </button>
              </div>
            ))}

            {files.map((_, i) => (
              <div key={`local-${i}`} style={{ position: "relative", display: "inline-block" }}>
                {filePreviews[i] && (
                  <img
                    src={filePreviews[i]}
                    alt="preview local"
                    style={{
                      width: "48px",
                      height: "48px",
                      objectFit: "cover",
                      borderRadius: "4px",
                      border: "1px solid var(--line)",
                    }}
                  />
                )}
                <button
                  type="button"
                  onClick={() => setPendingPhotoRemoval({ kind: "local", index: i })}
                  title="Quitar imagen"
                  style={{
                    position: "absolute",
                    top: "2px",
                    right: "2px",
                    background: "#e74c3c",
                    color: "white",
                    width: "16px",
                    height: "16px",
                    borderRadius: "50%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    border: "none",
                    cursor: "pointer",
                    padding: 0,
                    zIndex: 10,
                  }}
                >
                  <IconClose style={{ width: 10, height: 10 }} />
                </button>
              </div>
            ))}

            {galleryPhotosToAdd.map((p) => (
              <div key={`gallery-${p.id}`} style={{ position: "relative", display: "inline-block" }}>
                <img
                  src={getPhotoDisplayUrl(p.public_url, p.storage_path, { width: 160 })}
                  alt="preview galeria"
                  style={{
                    width: "48px",
                    height: "48px",
                    objectFit: "cover",
                    borderRadius: "4px",
                    border: "1px solid var(--line)",
                  }}
                />
                <button
                  type="button"
                  onClick={() => setPendingPhotoRemoval({ kind: "gallery", id: p.id })}
                  title="Quitar imagen"
                  style={{
                    position: "absolute",
                    top: "2px",
                    right: "2px",
                    background: "#e74c3c",
                    color: "white",
                    width: "16px",
                    height: "16px",
                    borderRadius: "50%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    border: "none",
                    cursor: "pointer",
                    padding: 0,
                    zIndex: 10,
                  }}
                >
                  <IconClose style={{ width: 10, height: 10 }} />
                </button>
              </div>
            ))}
          </div>
        )}

        {totalModalPhotos > 0 && (
          <p
            className="file-count"
            style={{
              marginTop: "4px",
              color: isPhotoLimitReached ? "var(--muted)" : "var(--sage)",
              fontSize: "12px",
            }}
          >
            {totalModalPhotos} / 4 fotos en este registro
            {files.length > 0 || galleryPhotosToAdd.length > 0
              ? ` (${files.length + galleryPhotosToAdd.length} nueva${
                  files.length + galleryPhotosToAdd.length !== 1 ? "s" : ""
                } por guardar)`
              : ""}
            .
          </p>
        )}

        <CompanionSelector
          mode={isPeaks ? "peaks" : isExp ? "experience" : "countries"}
          selectedCompanions={selectedCompanions}
          onChange={(next) => {
            userEditedCompanionsRef.current = true;
            setSelectedCompanions(next);
          }}
          existingStatuses={initialDraft.companionStatuses}
        />

        <label className="field-label" style={{ marginBottom: 12 }}>
          Notas
          <textarea
            placeholder={
              isExp
                ? "Acompañantes, sensaciones ..."
                : "Ciudades visitadas, experiencias, lo que quieras recordar..."
            }
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
          />
        </label>

        {(() => {
          const isSecondVisible = showSecondLink || Boolean(link2 || linkName2);
          const isSwapping = swapOffset !== 0;
          return (
            <div className="record-links-group">
              <div className="record-links-header">
                <span>{isSecondVisible ? "Enlaces" : "Enlace"}</span>
              </div>

              <div className="record-links-stack">
                <div
                  ref={linkRow1Ref}
                  className={`record-link-row${isSwapping ? " record-link-row--swapping" : ""}`}
                  style={{
                    transform: isSwapping ? `translateY(${swapOffset}px)` : "translateY(0)",
                    transition: isSwapping
                      ? "transform 260ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 260ms ease"
                      : "none",
                  }}
                >
                  <div className="record-link-fields">
                    <input
                      type="url"
                      placeholder="https://..."
                      aria-label="URL del primer enlace"
                      value={link}
                      onChange={(e) => {
                        const v = e.target.value;
                        setLink(v);
                        if (!v) {
                          setLinkName("");
                          if (!link2 && !linkName2) {
                            setShowSecondLink(false);
                          }
                        }
                      }}
                    />
                    <input
                      type="text"
                      placeholder={linkPlaceholders.link1}
                      aria-label="Texto del primer enlace"
                      value={linkName}
                      onChange={(e) => {
                        const v = e.target.value;
                        setLinkName(v);
                        if (!v && !link2 && !linkName2) setShowSecondLink(false);
                      }}
                      disabled={!link}
                      style={{ opacity: !link ? 0.5 : 1 }}
                      title={!link ? "Añade un enlace primero" : ""}
                    />
                  </div>
                  {(isSecondVisible || Boolean(link || linkName)) && (
                    <button
                      type="button"
                      className="record-link-remove-btn"
                      onClick={() => setPendingLinkRemoval(1)}
                      title="Quitar enlace"
                      aria-label="Quitar primer enlace"
                    >
                      <IconClose style={{ width: 12, height: 12 }} />
                    </button>
                  )}
                </div>

                {isSecondVisible && (
                  <button
                    type="button"
                    className="record-link-swap-btn"
                    onClick={handleSwapLinks}
                    disabled={isSwapping}
                    title="Intercambiar orden de enlaces"
                    aria-label="Intercambiar orden de enlaces"
                    style={{
                      transform: `translate(-50%, -50%) rotate(${swapFlipCount * 180}deg)`,
                    }}
                  >
                    ⇅
                  </button>
                )}

                {isSecondVisible && (
                  <div
                    ref={linkRow2Ref}
                    className={`record-link-row${isSwapping ? " record-link-row--swapping" : ""}`}
                    style={{
                      transform: isSwapping ? `translateY(${-swapOffset}px)` : "translateY(0)",
                      transition: isSwapping
                        ? "transform 260ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 260ms ease"
                        : "none",
                    }}
                  >
                    <div className="record-link-fields">
                      <input
                        type="url"
                        placeholder="https://..."
                        aria-label="URL del segundo enlace"
                        value={link2}
                        onChange={(e) => {
                          const v = e.target.value;
                          setLink2(v);
                          if (!v) setLinkName2("");
                        }}
                      />
                      <input
                        type="text"
                        placeholder={linkPlaceholders.link2}
                        aria-label="Texto del segundo enlace"
                        value={linkName2}
                        onChange={(e) => setLinkName2(e.target.value)}
                        disabled={!link2}
                        style={{ opacity: !link2 ? 0.5 : 1 }}
                        title={!link2 ? "Añade un enlace primero" : ""}
                      />
                    </div>
                    <button
                      type="button"
                      className="record-link-remove-btn"
                      onClick={() => setPendingLinkRemoval(2)}
                      title="Quitar enlace"
                      aria-label="Quitar segundo enlace"
                    >
                      <IconClose style={{ width: 12, height: 12 }} />
                    </button>
                  </div>
                )}
              </div>

              {Boolean(linkName.trim()) && !isSecondVisible && (
                <button
                  type="button"
                  onClick={() => setShowSecondLink(true)}
                  style={{
                    background: "none",
                    border: "none",
                    padding: "4px 0 0",
                    fontSize: "13px",
                    color: "var(--pine, #234e52)",
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    fontWeight: 500,
                    opacity: 0.85,
                  }}
                >
                  <span style={{ fontSize: "14px", fontWeight: 600 }}>+</span>
                  <span style={{ textDecoration: "underline", textUnderlineOffset: 2 }}>
                    Añadir otro enlace
                  </span>
                </button>
              )}
            </div>
          );
        })()}

        <button
          type="button"
          className={`button ${isPeaks ? "button--green" : "button--purple"} button--wide`}
          disabled={saving}
          onClick={handleSubmit}
        >
          {saving ? "Guardando…" : "Guardar en mi mapa"}
        </button>

        {initialDraft.originalAchievedOn && (
          <button
            type="button"
            className="button button--quiet button--wide"
            style={{ marginTop: 8, color: "var(--danger, #a34f3d)" }}
            disabled={saving}
            onClick={() =>
              onDelete(initialDraft.editingExpRecordId, initialDraft.originalAchievedOn)
            }
          >
            Eliminar registro
          </button>
        )}
      </section>

      <ConfirmModal
        isOpen={Boolean(pendingPhotoRemoval)}
        message="¿Seguro que quieres quitar esta foto del registro?"
        confirmText="Eliminar"
        cancelText="Cancelar"
        onCancel={() => setPendingPhotoRemoval(null)}
        onConfirm={() => {
          if (pendingPhotoRemoval?.kind === "existing") {
            setDeletedRecordPhotoIds((prev) => [...prev, pendingPhotoRemoval.id]);
          } else if (pendingPhotoRemoval?.kind === "local") {
            setFiles((prev) => prev.filter((_, idx) => idx !== pendingPhotoRemoval.index));
          } else if (pendingPhotoRemoval?.kind === "gallery") {
            onRemoveGalleryPhoto(pendingPhotoRemoval.id);
          }
          setPendingPhotoRemoval(null);
        }}
      />

      <ConfirmModal
        isOpen={pendingLinkRemoval !== null}
        message="¿Seguro que quieres quitar este enlace?"
        confirmText="Eliminar"
        cancelText="Cancelar"
        onCancel={() => setPendingLinkRemoval(null)}
        onConfirm={() => {
          if (pendingLinkRemoval === 1) {
            if (showSecondLink || link2 || linkName2) {
              setLink(link2);
              setLinkName(linkName2);
              setLink2("");
              setLinkName2("");
              setShowSecondLink(false);
            } else {
              setLink("");
              setLinkName("");
            }
          } else if (pendingLinkRemoval === 2) {
            setLink2("");
            setLinkName2("");
            setShowSecondLink(false);
          }
          setPendingLinkRemoval(null);
        }}
      />
    </div>
  );
}
