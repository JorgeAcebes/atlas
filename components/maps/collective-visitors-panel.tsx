"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { getPhotoDisplayUrl } from "@/lib/photo-client";

export interface SelectedCollectiveSummit {
  id: string;
  name: string;
  visitors: { id: string; username: string; avatar: string }[];
  isExperience?: boolean;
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
