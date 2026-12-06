"use client";

import Link from "next/link";
import { IconLogo } from "@/components/icons";

export default function ProfileLoading() {
  return (
    <main className="profile-skeleton-page" aria-busy="true" aria-label="Cargando perfil">
      <header className="topbar">
        <Link className="brand" href="/">
          <IconLogo className="brand-icon" />
          <span>
            <b>Atlas</b>
          </span>
        </Link>
        <div className="profile-skeleton-shimmer profile-skeleton-pill" />
        <div className="profile-skeleton-shimmer profile-skeleton-avatar-sm" />
      </header>

      <section className="profile-skeleton-hero">
        <div className="profile-skeleton-hero-inner">
          <div className="profile-skeleton-user">
            <div className="profile-skeleton-shimmer profile-skeleton-avatar-lg" />
            <div className="profile-skeleton-user-meta">
              <div className="profile-skeleton-shimmer profile-skeleton-name" />
              <div className="profile-skeleton-shimmer profile-skeleton-follow" />
            </div>
          </div>
          <div className="profile-skeleton-stats">
            <div className="profile-skeleton-shimmer profile-skeleton-ratio" />
            <div className="profile-skeleton-shimmer profile-skeleton-bar" />
          </div>
        </div>
      </section>

      <section className="profile-skeleton-body">
        <div className="profile-skeleton-shimmer profile-skeleton-map">
          <div className="profile-skeleton-map-pill" />
          <div className="profile-skeleton-map-search" />
        </div>

        <div className="profile-skeleton-shimmer profile-skeleton-search" />

        <div className="profile-skeleton-filters">
          <div className="profile-skeleton-shimmer profile-skeleton-chip" />
          <div className="profile-skeleton-shimmer profile-skeleton-chip profile-skeleton-chip--wide" />
          <div className="profile-skeleton-shimmer profile-skeleton-chip" />
        </div>

        <div className="profile-skeleton-list">
          <div className="profile-skeleton-shimmer profile-skeleton-row" />
          <div className="profile-skeleton-shimmer profile-skeleton-row" />
          <div className="profile-skeleton-shimmer profile-skeleton-row" />
        </div>
      </section>
    </main>
  );
}
