"use client";

import { useEffect } from "react";
import {
  isNetworkError,
  OFFLINE_DESCRIPTION,
  OFFLINE_TITLE,
} from "@/lib/offline-utils";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const offline = isNetworkError(error);

  useEffect(() => {
    console.error("Global error boundary captured error:", error);
  }, [error]);

  useEffect(() => {
    if (!offline || typeof window === "undefined") return;
    const handleOnline = () => {
      reset();
    };
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("online", handleOnline);
    };
  }, [offline, reset]);

  return (
    <html lang="es">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          padding: "2rem 1.5rem",
          textAlign: "center",
          background: "#faf8f1",
          color: "#18342d",
          fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
          boxSizing: "border-box",
        }}
      >
        <div
          style={{
            maxWidth: "440px",
            width: "100%",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "1.25rem",
          }}
        >
          {offline ? (
            <div aria-hidden="true" style={{ display: "flex", justifyContent: "center" }}>
              <svg viewBox="0 0 140 120" width="164" height="140" fill="none">
                <g className="origami-wrap">
                  <polygon
                    points="22,42 54,32 54,88 22,98"
                    fill="#efe9d8"
                    stroke="#245f52"
                    strokeWidth="1.8"
                    strokeLinejoin="round"
                  />
                  <polygon
                    points="54,32 86,42 86,98 54,88"
                    fill="#faf8f1"
                    stroke="#245f52"
                    strokeWidth="1.8"
                    strokeLinejoin="round"
                  />
                  <polygon
                    points="86,42 118,32 118,88 86,98"
                    fill="#efe9d8"
                    stroke="#245f52"
                    strokeWidth="1.8"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M32 82 Q 46 58, 60 66 T 82 56 T 101 62"
                    stroke="#245f52"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    fill="none"
                  />
                  <circle cx="32" cy="82" r="3" fill="#8ca89c" />
                  <g>
                    <line
                      x1="97"
                      y1="57"
                      x2="107"
                      y2="67"
                      stroke="#a34f3d"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                    />
                    <line
                      x1="107"
                      y1="57"
                      x2="97"
                      y2="67"
                      stroke="#a34f3d"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                    />
                  </g>
                </g>
                <g>
                  <path
                    d="M102 49c0 0-8-8.5-8-14a8 8 0 1 1 16 0c0 5.5-8 14-8 14Z"
                    fill="#a34f3d"
                    stroke="#faf8f1"
                    strokeWidth="1.5"
                  />
                  <circle cx="102" cy="35" r="2.8" fill="#faf8f1" />
                </g>
              </svg>
            </div>
          ) : (
            <div
              style={{
                width: "72px",
                height: "72px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: "rgba(163, 79, 61, 0.1)",
                borderRadius: "50%",
                color: "#a34f3d",
              }}
            >
              <svg
                width="36"
                height="36"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
            </div>
          )}

          <h1
            style={{
              fontFamily: "Georgia, serif",
              fontSize: "1.85rem",
              fontWeight: 700,
              lineHeight: 1.25,
              margin: 0,
              color: "#18342d",
            }}
          >
            {offline ? OFFLINE_TITLE : "Ha ocurrido un contratiempo"}
          </h1>

          <p
            style={{
              fontSize: "0.95rem",
              lineHeight: 1.5,
              color: "#62716b",
              margin: 0,
            }}
          >
            {offline
              ? OFFLINE_DESCRIPTION
              : "Se ha producido un error inesperado al cargar la aplicación. Puedes reintentar o volver al inicio."}
          </p>

          <div
            style={{
              display: "flex",
              gap: "0.75rem",
              marginTop: "0.5rem",
              flexWrap: "wrap",
              justifyContent: "center",
            }}
          >
            <button
              type="button"
              onClick={() => reset()}
              style={{
                background: "#245f52",
                color: "#ffffff",
                border: "none",
                borderRadius: "3px",
                padding: "0.65rem 1.4rem",
                fontSize: "0.92rem",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Reintentar
            </button>
            <a
              href="/"
              style={{
                textDecoration: "none",
                color: "#245f52",
                border: "1px solid #245f52",
                borderRadius: "3px",
                padding: "0.65rem 1.4rem",
                fontSize: "0.92rem",
                fontWeight: 600,
                boxSizing: "border-box",
              }}
            >
              Volver al inicio
            </a>
          </div>
        </div>
      </body>
    </html>
  );
}
