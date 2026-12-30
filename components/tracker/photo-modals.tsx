"use client";

import React, { useEffect } from "react";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import { Check } from "lucide-react";
import { formatDate } from "@/lib/date-utils";
import { closeSingleHashModal } from "@/lib/modal-history";
import { IconClose, IconFolderMove, IconTrash } from "./tracker-icons";
import type { Ascent, SelectedItem, SummitPhoto } from "./types";

const PhotoLightbox = dynamic(
  () => import("@/components/photo-lightbox").then((m) => m.PhotoLightbox),
  { ssr: false }
);
const PhotoEditor = dynamic(
  () => import("@/components/photo-editor"),
  { ssr: false }
);

interface PhotoModalsProps {
  lightboxPhoto: SummitPhoto | null;
  currentPhotoGroup: SummitPhoto[];
  lightboxIndex: number;
  activeSelected: SelectedItem | null;
  isReadOnly: boolean;
  saving: boolean;
  recordOpen?: boolean;
  lightboxCaptionModalOpen: boolean;
  setLightboxCaptionModalOpen: (open: boolean) => void;
  lightboxNewCaption: string;
  setLightboxNewCaption: (val: string) => void;
  selectedPhotosForEdit: string[];
  setSelectedPhotosForEdit: React.Dispatch<React.SetStateAction<string[]>>;
  assignToRecordModalOpen: boolean;
  setAssignToRecordModalOpen: (open: boolean) => void;
  selectedAscents: Ascent[];
  editorPhoto: SummitPhoto | null;
  onIndexChange: (photo: SummitPhoto) => void;
  onOpenEditor: (photo: SummitPhoto) => void;
  onOpenCaptionModal: (photo: SummitPhoto) => void;
  onSaveCaption: () => void;
  onDeletePhoto: (photo: SummitPhoto) => void;
  onOpenAssignModal: () => void;
  onAssignPhotosToRecord: (targetDate: string) => void;
  onOpenNewRecordFromAssign: () => void;
  onBatchDeletePhotos: () => void;
  onSaveEditedPhoto: (blob: Blob) => void;
}

export function PhotoModals({
  lightboxPhoto,
  currentPhotoGroup,
  lightboxIndex,
  activeSelected,
  isReadOnly,
  saving,
  recordOpen = false,
  lightboxCaptionModalOpen,
  setLightboxCaptionModalOpen,
  lightboxNewCaption,
  setLightboxNewCaption,
  selectedPhotosForEdit,
  setSelectedPhotosForEdit,
  assignToRecordModalOpen,
  setAssignToRecordModalOpen,
  selectedAscents,
  editorPhoto,
  onIndexChange,
  onOpenEditor,
  onOpenCaptionModal,
  onSaveCaption,
  onDeletePhoto,
  onOpenAssignModal,
  onAssignPhotosToRecord,
  onOpenNewRecordFromAssign,
  onBatchDeletePhotos,
  onSaveEditedPhoto,
}: PhotoModalsProps) {
  useEffect(() => {
    if (!lightboxCaptionModalOpen && !assignToRecordModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      if (assignToRecordModalOpen) {
        setAssignToRecordModalOpen(false);
      } else if (lightboxCaptionModalOpen) {
        setLightboxCaptionModalOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [
    lightboxCaptionModalOpen,
    assignToRecordModalOpen,
    setAssignToRecordModalOpen,
    setLightboxCaptionModalOpen,
  ]);

  return (
    <>
      {lightboxPhoto && (
        <>
          <PhotoLightbox
            photos={currentPhotoGroup}
            currentIndex={lightboxIndex !== -1 ? lightboxIndex : 0}
            onIndexChange={(idx) => {
              if (currentPhotoGroup[idx]) onIndexChange(currentPhotoGroup[idx]);
            }}
            onClose={() => closeSingleHashModal("trackerLightbox")}
            title={activeSelected?.title || ""}
            canEdit={!isReadOnly && !lightboxPhoto.id?.startsWith("uploading-")}
            onEditPhoto={(photo) => {
              onOpenEditor(photo as any);
              window.history.pushState({ trackerEditor: true }, "", "#editor");
            }}
            onEditCaption={(photo) => onOpenCaptionModal(photo as any)}
            onDeletePhoto={(photo) => onDeletePhoto(photo as any)}
          />

          {lightboxCaptionModalOpen &&
            typeof document !== "undefined" &&
            createPortal(
              <div
                className="modal-backdrop harmonized-backdrop"
                style={{ zIndex: 100050 }}
                onClick={() => setLightboxCaptionModalOpen(false)}
                onWheel={(e) => e.stopPropagation()}
              >
                <div
                  className="record-dialog harmonized-dialog"
                  role="dialog"
                  aria-modal="true"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <h3
                      style={{
                        margin: 0,
                        fontSize: "16px",
                        fontWeight: 700,
                        fontFamily: "var(--font-display, serif)",
                      }}
                    >
                      {lightboxPhoto?.caption ? "Editar descripción" : "Añadir descripción"}
                    </h3>
                    <button
                      type="button"
                      className="harmonized-close-btn"
                      onClick={() => setLightboxCaptionModalOpen(false)}
                      aria-label="Cerrar modal"
                    >
                      <IconClose style={{ width: 17, height: 17 }} />
                    </button>
                  </div>

                  <p style={{ margin: 0, fontSize: "13px", color: "var(--muted)", textAlign: "left" }}>
                    Escribe un pie de foto o recuerdo para esta fotografía.
                  </p>

                  <textarea
                    autoFocus
                    placeholder="Añade una descripción..."
                    value={lightboxNewCaption}
                    onChange={(e) => setLightboxNewCaption(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                        e.preventDefault();
                        onSaveCaption();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        e.stopPropagation();
                        setLightboxCaptionModalOpen(false);
                      }
                    }}
                    style={{
                      width: "100%",
                      padding: "10px 12px",
                      borderRadius: "8px",
                      border: "1px solid var(--line)",
                      background: "var(--paper)",
                      minHeight: "96px",
                      resize: "vertical",
                      fontSize: "13.5px",
                      fontFamily: "inherit",
                      color: "inherit",
                      boxSizing: "border-box",
                      outline: "none",
                    }}
                  />

                  <div className="harmonized-dialog-actions">
                    <button
                      type="button"
                      className="button button--quiet confirm-dialog-btn"
                      onClick={() => setLightboxCaptionModalOpen(false)}
                      disabled={saving}
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      className="button button--green confirm-dialog-btn"
                      onClick={onSaveCaption}
                      disabled={saving}
                    >
                      {saving ? "Guardando..." : "Guardar"}
                    </button>
                  </div>
                </div>
              </div>,
              document.body
            )}
        </>
      )}

      {selectedPhotosForEdit.length > 0 && !recordOpen && (
        <div className="photo-batch-bar" role="toolbar" aria-label="Acciones de fotos seleccionadas">
          <span className="photo-batch-count">
            <span className="hide-on-mobile">Seleccionadas: </span>
            {selectedPhotosForEdit.length}
          </span>

          <button
            type="button"
            title="Asignar o mover a registro"
            onClick={onOpenAssignModal}
            className="photo-batch-action"
            style={selectedPhotosForEdit.length > 4 ? { opacity: 0.5, cursor: "not-allowed" } : {}}
          >
            <IconFolderMove style={{ width: 16, height: 16 }} />
            <span className="hide-on-mobile">Mover</span>
          </button>

          <button
            type="button"
            title="Eliminar"
            onClick={onBatchDeletePhotos}
            className="photo-batch-action danger-icon"
          >
            <IconTrash style={{ width: 16, height: 16 }} />
            <span className="hide-on-mobile">Eliminar</span>
          </button>

          <button
            type="button"
            title="Cancelar"
            onClick={() => setSelectedPhotosForEdit([])}
            className="photo-batch-action ghost"
          >
            <IconClose style={{ width: 18, height: 18 }} />
            <span className="hide-on-mobile">Cancelar</span>
          </button>
        </div>
      )}

      {assignToRecordModalOpen && (
        <div
          className="modal-backdrop harmonized-backdrop"
          style={{ zIndex: 100060 }}
          onClick={() => setAssignToRecordModalOpen(false)}
          onWheel={(e) => e.stopPropagation()}
        >
          <div
            className="auth-dialog harmonized-dialog"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
            style={{ textAlign: "left" }}
          >
            <h2 style={{ margin: 0, fontSize: "17px" }}>Asignar a registro</h2>
            <p style={{ color: "var(--muted)", fontSize: "13px", margin: 0 }}>
              Selecciona el registro al que asignar {selectedPhotosForEdit.length} foto
              {selectedPhotosForEdit.length !== 1 ? "s" : ""}:
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              {selectedAscents.length > 0 ? (
                selectedAscents.map((ascent) => (
                  <button
                    key={ascent.achieved_on}
                    type="button"
                    className="button button--outline button--wide"
                    style={{
                      textAlign: "left",
                      justifyContent: "flex-start",
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                    }}
                    onClick={() => onAssignPhotosToRecord(ascent.achieved_on)}
                    disabled={saving}
                  >
                    <Check size={14} strokeWidth={2.5} />
                    <span>{formatDate(ascent.achieved_on)}</span>
                  </button>
                ))
              ) : (
                <p style={{ color: "var(--muted)", fontSize: "13px", margin: "4px 0 8px" }}>
                  Aún no tienes registros guardados en esta ubicación.
                </p>
              )}
              <button
                type="button"
                className="button button--outline button--wide"
                style={{
                  textAlign: "left",
                  justifyContent: "flex-start",
                  borderStyle: "dashed",
                }}
                onClick={onOpenNewRecordFromAssign}
                disabled={saving}
              >
                + Crear nuevo registro
              </button>
            </div>
            <div className="harmonized-dialog-actions">
              <button
                type="button"
                className="button button--quiet confirm-dialog-btn"
                onClick={() => setAssignToRecordModalOpen(false)}
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {editorPhoto && (
        <PhotoEditor
          imageUrl={editorPhoto.public_url}
          onSave={onSaveEditedPhoto}
          onCancel={() => closeSingleHashModal("trackerEditor", lightboxPhoto ? "#lightbox" : "")}
        />
      )}
    </>
  );
}
