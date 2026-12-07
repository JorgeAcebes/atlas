"use client";

import Link from "next/link";
import { IconLogo } from "@/components/icons";
import { AtlasLoader } from "@/components/shared/atlas-loader";

export default function ProfileLoading() {
  return (
    <main className="profile-loading-page" aria-busy="true" aria-label="Cargando perfil">
      <header className="topbar">
        <Link className="brand" href="/">
          <IconLogo className="brand-icon" />
          <span>
            <b>Atlas</b>
          </span>
        </Link>
      </header>

      <AtlasLoader fullPage label="Cargando perfil…" />
    </main>
  );
}
