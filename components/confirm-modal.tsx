"use client";
import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { lockScroll, unlockScroll } from "@/lib/scroll-lock";

interface ConfirmModalProps {
  isOpen: boolean;
  message: string;
  onConfirm: () => void;
  onCancel: () => void;
  confirmText?: string;
  cancelText?: string;
}

export function ConfirmModal({
  isOpen,
  message,
  onConfirm,
  onCancel,
  confirmText = "Eliminar",
  cancelText = "Cancelar",
}: ConfirmModalProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    lockScroll();
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);

    return () => {
      unlockScroll();
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [isOpen, onCancel]);

  if (!isOpen || !mounted || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="modal-backdrop confirm-backdrop"
      style={{ zIndex: 100060 }}
      onClick={onCancel}
      onWheel={(e) => e.stopPropagation()}
    >
      <section
        className="record-dialog confirm-dialog"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="confirm-dialog-title">{message}</h3>
        <div className="confirm-dialog-actions">
          <button
            type="button"
            className="button button--quiet confirm-dialog-btn"
            onClick={onCancel}
          >
            {cancelText}
          </button>
          <button
            type="button"
            className="button confirm-dialog-btn"
            style={{ backgroundColor: "var(--danger, #a34f3d)", color: "#fff" }}
            onClick={onConfirm}
          >
            {confirmText}
          </button>
        </div>
      </section>
    </div>,
    document.body
  );
}
