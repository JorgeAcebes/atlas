"use client";

import { useEffect } from "react";
import Link from "next/link";
import { OFFLINE_DESCRIPTION, OFFLINE_TITLE } from "@/lib/offline-utils";

interface OfflineStateProps {
  title?: string;
  description?: string;
  onRetry?: () => void;
  retryLabel?: string;
  secondaryHref?: string;
  secondaryLabel?: string;
  compact?: boolean;
  experiencesMode?: boolean;
  autoRetryOnOnline?: boolean;
}

export function OfflineState({
  title = OFFLINE_TITLE,
  description = OFFLINE_DESCRIPTION,
  onRetry,
  retryLabel = "Reintentar",
  secondaryHref,
  secondaryLabel,
  compact = false,
  experiencesMode = false,
  autoRetryOnOnline = true,
}: OfflineStateProps) {
  useEffect(() => {
    if (!autoRetryOnOnline || !onRetry || typeof window === "undefined") return;
    const handleOnline = () => {
      onRetry();
    };
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("online", handleOnline);
    };
  }, [autoRetryOnOnline, onRetry]);

  const svgWidth = compact ? 132 : 164;
  const svgHeight = compact ? 112 : 140;
  const Heading = compact ? "h2" : "h1";

  return (
    <div
      role="alert"
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        textAlign: "center",
        padding: compact ? "2.75rem 1.5rem" : "2rem 1.5rem",
        gap: compact ? "0.9rem" : "1.1rem",
        maxWidth: "440px",
        width: "100%",
        margin: "0 auto",
      }}
    >
      <div aria-hidden="true" style={{ display: "flex", justifyContent: "center" }}>
        <svg viewBox="0 0 140 120" width={svgWidth} height={svgHeight} fill="none">
          <g className="origami-wrap">
            <polygon
              points="22,42 54,32 54,88 22,98"
              fill="var(--sand, #efe9d8)"
              stroke="var(--pine, #245f52)"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            <polygon
              points="54,32 86,42 86,98 54,88"
              fill="var(--paper, #faf8f1)"
              stroke="var(--pine, #245f52)"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            <polygon
              points="86,42 118,32 118,88 86,98"
              fill="var(--sand, #efe9d8)"
              stroke="var(--pine, #245f52)"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            <path
              d="M32 82 Q 46 58, 60 66 T 82 56 T 101 62"
              stroke="var(--pine, #245f52)"
              strokeWidth="2.2"
              strokeLinecap="round"
              fill="none"
            />
            <circle cx="32" cy="82" r="3" fill="var(--sage, #8ca89c)" />
            <g>
              <line
                x1="97"
                y1="57"
                x2="107"
                y2="67"
                stroke="var(--danger, #a34f3d)"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
              <line
                x1="107"
                y1="57"
                x2="97"
                y2="67"
                stroke="var(--danger, #a34f3d)"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
            </g>
          </g>
          <g>
            <path
              d="M102 49c0 0-8-8.5-8-14a8 8 0 1 1 16 0c0 5.5-8 14-8 14Z"
              fill="var(--danger, #a34f3d)"
              stroke="var(--paper, #faf8f1)"
              strokeWidth="1.5"
            />
            <circle cx="102" cy="35" r="2.8" fill="var(--paper, #faf8f1)" />
          </g>
        </svg>
      </div>

      <Heading
        style={{
          fontFamily: "var(--font-display, var(--font-playfair, Georgia, serif))",
          fontSize: compact ? "1.35rem" : "1.85rem",
          fontWeight: 700,
          lineHeight: 1.25,
          margin: 0,
          color: "var(--ink, #18342d)",
        }}
      >
        {title}
      </Heading>

      <p
        style={{
          fontSize: compact ? "0.9rem" : "0.95rem",
          lineHeight: 1.5,
          margin: 0,
          maxWidth: "360px",
          color: "var(--muted, #62716b)",
        }}
      >
        {description}
      </p>

      {(onRetry || (secondaryHref && secondaryLabel)) && (
        <div
          style={{
            display: "flex",
            gap: "0.75rem",
            marginTop: "0.25rem",
            flexWrap: "wrap",
            justifyContent: "center",
          }}
        >
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              style={{
                background: "var(--pine, #245f52)",
                color: experiencesMode ? "#11111b" : "#ffffff",
                border: "none",
                borderRadius: "var(--radius, 3px)",
                padding: compact ? "9px 20px" : "0.65rem 1.4rem",
                fontSize: compact ? "0.875rem" : "0.92rem",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {retryLabel}
            </button>
          )}
          {secondaryHref && secondaryLabel && (
            <Link
              href={secondaryHref}
              className="button button--outline"
              style={{
                textDecoration: "none",
                padding: compact ? "9px 20px" : "0.65rem 1.4rem",
                fontSize: compact ? "0.875rem" : "0.92rem",
              }}
            >
              {secondaryLabel}
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
