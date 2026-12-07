"use client";

import { useEffect, useId, useState } from "react";

export type AtlasLoaderVariant = "compass" | "sheen";

type AtlasLoaderProps = {
  label?: string;
  fullPage?: boolean;
  variant?: AtlasLoaderVariant;
};

/**
 * Indicador de carga sin skeleton que alterna aleatoriamente entre
 * "Luz en la cumbre" (logo original con destello) y "Brújula cartográfica".
 */
export function AtlasLoader({
  label = "Cargando…",
  fullPage = false,
  variant,
}: AtlasLoaderProps) {
  const uid = useId().replace(/:/g, "");
  const [picked, setPicked] = useState<AtlasLoaderVariant | null>(variant ?? null);

  useEffect(() => {
    if (variant) {
      setPicked(variant);
      return;
    }
    setPicked(Math.random() < 0.5 ? "sheen" : "compass");
  }, [variant]);

  const activeVariant = variant ?? picked;
  const containerClass = `atlas-loader ${fullPage ? "atlas-loader--page" : "atlas-loader--section"}`;

  if (!activeVariant) {
    return (
      <div
        className={containerClass}
        role="status"
        aria-live="polite"
        aria-busy="true"
        aria-label={label}
      />
    );
  }

  return (
    <div
      className={containerClass}
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={label}
    >
      {activeVariant === "sheen" ? (
        <svg
          viewBox="0 0 64 64"
          className="atlas-loader-icon"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={`atlas-g-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#5c9b7d" />
              <stop offset="100%" stopColor="#245f52" />
            </linearGradient>
            <linearGradient id={`atlas-p-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#9570c7" />
              <stop offset="100%" stopColor="#5b3a8c" />
            </linearGradient>
            <linearGradient id={`atlas-sheen-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
              <stop offset="50%" stopColor="#ffffff" stopOpacity="0.58" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
            </linearGradient>
            <clipPath id={`atlas-clip-${uid}`}>
              <path d="M8 52 L32 12 L44 32 Z" />
              <path d="M20 60 L40.4 26 L56 52 Z" />
            </clipPath>
          </defs>
          <path d="M8 52 L32 12 L44 32 Z" fill={`url(#atlas-g-${uid})`} />
          <path d="M20 60 L40.4 26 L56 52 Z" fill={`url(#atlas-p-${uid})`} />
          <g clipPath={`url(#atlas-clip-${uid})`}>
            <rect
              x="0"
              y="0"
              width="26"
              height="72"
              transform="skewX(-18)"
              fill={`url(#atlas-sheen-${uid})`}
              className="atlas-loader-sheen-beam"
            />
          </g>
        </svg>
      ) : (
        <svg
          viewBox="0 0 64 64"
          className="atlas-loader-icon"
          fill="none"
          aria-hidden="true"
        >
          <circle
            cx="32"
            cy="32"
            r="24"
            stroke="currentColor"
            strokeOpacity="0.22"
            strokeWidth="1.6"
          />
          <circle
            cx="32"
            cy="32"
            r="19"
            stroke="currentColor"
            strokeOpacity="0.12"
            strokeWidth="1"
            strokeDasharray="2 3"
          />
          <path
            d="M32 6v4M32 54v4M6 32h4M54 32h4"
            stroke="currentColor"
            strokeOpacity="0.35"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <g className="atlas-loader-compass-needle">
            <polygon points="32,14 36,32 32,29 28,32" fill="#387965" />
            <polygon points="32,50 36,32 32,35 28,32" fill="#7855ab" opacity="0.85" />
          </g>
          <circle cx="32" cy="32" r="2.3" fill="currentColor" />
        </svg>
      )}
      <span
        className={`atlas-loader-label${activeVariant === "compass" ? " atlas-loader-label--mono" : ""}`}
      >
        {label}
      </span>
    </div>
  );
}
