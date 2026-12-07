"use client";

import { useEffect, useState } from "react";

export function MobileSplashOverlay() {
  const [phase, setPhase] = useState<"visible" | "leaving" | "hidden">(() => {
    if (typeof window === "undefined") return "hidden";
    try {
      if (window.innerWidth > 768) return "hidden";
      if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return "hidden";
      if (sessionStorage.getItem("atlas_mobile_splash_seen") === "1") return "hidden";
      return "visible";
    } catch {
      return "hidden";
    }
  });

  const [isDark] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      const path = window.location.pathname;
      if (path === "/picos") return false;
      const params = new URLSearchParams(window.location.search);
      const isExpParam =
        params.get("view") === "experiences" || params.get("challenge") === "experiences";
      return isExpParam || localStorage.getItem("myExperiencesMode") === "true";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.classList.remove("atlas-splash-pending", "atlas-splash-dark");
    }
    if (phase === "hidden") return;

    try {
      sessionStorage.setItem("atlas_mobile_splash_seen", "1");
    } catch {
      /* ignore */
    }

    const leaveTimer = setTimeout(() => setPhase("leaving"), 940);
    const hideTimer = setTimeout(() => setPhase("hidden"), 1220);

    return () => {
      clearTimeout(leaveTimer);
      clearTimeout(hideTimer);
      if (typeof document !== "undefined") {
        document.documentElement.classList.remove("atlas-splash-pending", "atlas-splash-dark");
      }
    };
  }, [phase === "hidden"]);

  if (phase === "hidden") return null;

  return (
    <div
      className={`atlas-mobile-splash${isDark ? " atlas-mobile-splash--dark" : ""}${
        phase === "leaving" ? " atlas-mobile-splash--leaving" : ""
      }`}
      aria-hidden="true"
    >
      <svg
        width="68"
        height="68"
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="atlas-mobile-splash__svg"
      >
        <defs>
          <linearGradient id="splashPeakGreen" x1="8" y1="12" x2="44" y2="52" gradientUnits="userSpaceOnUse">
            <stop stopColor="#5c9b7d" />
            <stop offset="1" stopColor="#245f52" />
          </linearGradient>
          <linearGradient id="splashPeakPurple" x1="20" y1="26" x2="56" y2="60" gradientUnits="userSpaceOnUse">
            <stop stopColor="#9570c7" />
            <stop offset="1" stopColor="#5b3a8c" />
          </linearGradient>
        </defs>
        <path
          className="atlas-mobile-splash__peak-green"
          d="M8 52 L32 12 L44 32 Z"
          fill="url(#splashPeakGreen)"
        />
        <path
          className="atlas-mobile-splash__peak-purple"
          d="M20 60 L40.4 26 L56 52 Z"
          fill="url(#splashPeakPurple)"
          style={{ mixBlendMode: isDark ? "screen" : "multiply" }}
        />
      </svg>
    </div>
  );
}
