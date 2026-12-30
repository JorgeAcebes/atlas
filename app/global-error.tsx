"use client";

import { useEffect } from "react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Global error boundary captured error:", error);
  }, [error]);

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
            Ha ocurrido un contratiempo
          </h1>

          <p
            style={{
              fontSize: "0.95rem",
              lineHeight: 1.5,
              color: "#62716b",
              margin: 0,
            }}
          >
            Se ha producido un error inesperado al cargar la aplicación. Puedes
            reintentar o volver al inicio.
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
