"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { getPhotoDisplayUrl } from "@/lib/photo-client";

export interface SelectedCollectiveSummit {
  id: string;
  name: string;
  visitors: { id: string; username: string; avatar: string }[];
  isExperience?: boolean;
}

export function CollectiveFullscreenCard({
  selectedSummit,
  isPeaks,
  scope,
  onExpand,
  onClose,
}: {
  selectedSummit: SelectedCollectiveSummit;
  isPeaks: boolean;
  scope: "all" | "following";
  onExpand: () => void;
  onClose: () => void;
}) {
  const visitors = selectedSummit.visitors;
  const count = visitors.length;
  const isExp = Boolean(selectedSummit.isExperience);
  const shownAvatars = visitors.slice(0, 3);
  const extraCount = count - shownAvatars.length;

  const avatarPalette = ["#7b52ab", "#245f52", "#c75a3a"];
  const dotColor = isExp
    ? "#cba6f7"
    : count >= 3
      ? isPeaks
        ? "#5c9b7d"
        : "#7b52ab"
      : count === 2
        ? isPeaks
          ? "#bcd4c8"
          : "#c5b3da"
        : count === 1
          ? "#c75a3a"
          : "#d2ccc4";

  const meta =
    count === 0
      ? scope === "following"
        ? isPeaks
          ? "Nadie que sigues"
          : "Sin visitas de seguidos"
        : isPeaks
          ? "Sin ascensos todavía"
          : "Sin visitantes todavía"
      : count === 1
        ? (() => {
            const handle = visitors[0]?.username?.trim();
            const base = isExp
              ? "1 persona la vivió"
              : isPeaks
                ? "1 escalador"
                : "1 visitante";
            return handle ? `${base} · @${handle}` : base;
          })()
        : isExp
          ? `${count} personas la vivieron`
          : isPeaks
            ? `${count} escaladores`
            : `${count} visitantes`;

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  return (
    <div
      className={`collective-fullscreen-card${isExp ? " collective-fullscreen-card--experience" : ""}`}
      role="dialog"
      aria-label={selectedSummit.name}
      onClick={stop}
      onMouseDown={stop}
      onTouchStart={stop}
      onWheel={stop}
    >
      <div className="collective-fullscreen-card__main">
        {count > 0 ? (
          <div className="collective-fullscreen-card__avatars" aria-hidden="true">
            {shownAvatars.map((v, idx) => {
              const initial = (v.username?.trim() || "E").charAt(0).toUpperCase();
              const bg = avatarPalette[idx % avatarPalette.length];
              return (
                <span
                  key={v.id || `${initial}-${idx}`}
                  className="collective-fullscreen-card__avatar"
                  style={{ backgroundColor: bg }}
                >
                  {v.avatar ? (
                    <img
                      src={getPhotoDisplayUrl(v.avatar, null, { width: 160 })}
                      alt=""
                    />
                  ) : (
                    initial
                  )}
                </span>
              );
            })}
            {extraCount > 0 && (
              <span className="collective-fullscreen-card__avatar collective-fullscreen-card__avatar--more">
                +{extraCount}
              </span>
            )}
          </div>
        ) : (
          <span
            className="collective-fullscreen-card__dot"
            style={{ backgroundColor: dotColor }}
            aria-hidden="true"
          />
        )}

        <div className="collective-fullscreen-card__text">
          <div className="collective-fullscreen-card__name">{selectedSummit.name}</div>
          <div className="collective-fullscreen-card__meta">{meta}</div>
        </div>
      </div>

      <div className="collective-fullscreen-card__actions">
        {count > 0 ? (
          <button
            type="button"
            className="collective-fullscreen-card__cta"
            onClick={(e) => {
              e.stopPropagation();
              onExpand();
            }}
          >
            Ver
          </button>
        ) : (
          <span className="collective-fullscreen-card__empty-pill">Sin registros</span>
        )}
        <button
          type="button"
          className="collective-fullscreen-card__close"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          aria-label="Cerrar"
          title="Cerrar"
        >
          <X size={15} strokeWidth={2.2} />
        </button>
      </div>
    </div>
  );
}

export function CollectiveVisitorsPanel({
  selectedSummit,
  isPeaks,
  scope,
  onClose,
}: {
  selectedSummit: SelectedCollectiveSummit;
  isPeaks: boolean;
  scope: "all" | "following";
  onClose: () => void;
}) {
  const router = useRouter();

  return (
    <div className="collective-visitors-panel">
      <div className="collective-visitors-header">
        <h3>{selectedSummit.name}</h3>
        <button onClick={onClose} className="collective-visitors-close" aria-label="Cerrar panel">
          <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>
      {selectedSummit.visitors.length > 0 ? (
        <>
          <p className="collective-visitors-count">
            {selectedSummit.visitors.length}{" "}
            {selectedSummit.visitors.length === 1 ? "persona ha" : "personas han"}{" "}
            {selectedSummit.isExperience
              ? "vivido esta experiencia"
              : isPeaks
                ? "ascendido esta cumbre"
                : "visitado este lugar"}
          </p>
          <ul className="collective-visitors-list">
            {selectedSummit.visitors.map((v) => {
              const username = typeof v.username === "string" ? v.username.trim() : "";
              const displayHandle = username ? `@${username}` : "@explorador";
              const avatarInitial = (username || "E").charAt(0).toUpperCase();
              const isExp = Boolean(selectedSummit.isExperience);
              const recordChallenge = isExp ? "experiences" : isPeaks ? "peaks" : "countries";
              const recordId = selectedSummit.id;
              const profileBaseUrl = username
                ? `/perfil/${encodeURIComponent(username)}?challenge=${recordChallenge}&from=ranking`
                : "";
              const recordUrlWithHash =
                username && recordId
                  ? `${profileBaseUrl}#panel=${encodeURIComponent(recordId)}`
                  : profileBaseUrl;

              const handleVisitorClick = (e: React.MouseEvent) => {
                e.stopPropagation();
                if (!username || !recordId) return;
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) {
                  return;
                }
                e.preventDefault();
                try {
                  sessionStorage.setItem("auto_open_panel", recordId);
                } catch (err) {
                  console.warn("Could not set sessionStorage:", err);
                }
                router.push(profileBaseUrl);
              };

              const avatarNode = (
                <div className="collective-visitor-avatar">
                  {v.avatar ? (
                    <img src={getPhotoDisplayUrl(v.avatar, null, { width: 160 })} alt={username || "Explorador"} />
                  ) : (
                    avatarInitial
                  )}
                </div>
              );

              return (
                <li key={v.id}>
                  {recordUrlWithHash ? (
                    <Link
                      href={recordUrlWithHash}
                      className="collective-visitor-link"
                      onClick={handleVisitorClick}
                      title={`Ver registro de ${displayHandle}`}
                    >
                      {avatarNode}
                      <span>{displayHandle}</span>
                    </Link>
                  ) : (
                    <div className="collective-visitor-link">
                      {avatarNode}
                      <span>{displayHandle}</span>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p className="collective-visitors-empty">
          {scope === "following"
            ? isPeaks
              ? "Ninguna persona a la que sigues ha ascendido esta cumbre todavía."
              : "Ninguna persona a la que sigues ha visitado este lugar todavía."
            : isPeaks
              ? "Nadie ha ascendido esta cumbre todavía."
              : "Nadie ha visitado este lugar todavía."}
        </p>
      )}
    </div>
  );
}
