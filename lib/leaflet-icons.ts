"use client";

import L from "leaflet";

const ICON_SVG_INNER: Record<string, string> = {
  mountain: `<path d="m8 3 4 8 5-5 5 15H2L8 3z"/>`,
  tree: `<path d="m17 14 3 3.3a1 1 0 0 1-.7 1.7H4.7a1 1 0 0 1-.7-1.7L7 14h-.3a1 1 0 0 1-.7-1.7L9 9h-.2A1 1 0 0 1 8 7.3L12 3l4 4.3a1 1 0 0 1-.8 1.7H15l3 3.3a1 1 0 0 1-.7 1.7H17Z"/><path d="M12 22v-3"/>`,
  waves: `<path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/>`,
  sun: `<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>`,
  paw: `<circle cx="11" cy="4" r="2"/><circle cx="18" cy="8" r="2"/><circle cx="20" cy="16" r="2"/><path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z"/>`,
  plane: `<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>`,
  rocket: `<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>`,
  compass: `<path d="m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z"/><circle cx="12" cy="12" r="10"/>`,
  map: `<path d="M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z"/><path d="M15 5.764v15"/><path d="M9 3.236v15"/>`,
  tent: `<path d="M3.5 21 14 3"/><path d="M20.5 21 10 3"/><path d="M15.5 21 12 15l-3.5 6"/><path d="M2 21h20"/>`,
  telescope: `<path d="m10.065 12.493-6.18 1.318a.934.934 0 0 1-1.108-.702l-.537-2.15a1.07 1.07 0 0 1 .691-1.265l13.504-4.44"/><path d="m13.56 11.747 4.332-.924"/><path d="m16 21-3.105-6.21"/><path d="M16.485 5.94a2 2 0 0 1 1.455-2.425l1.09-.272a1 1 0 0 1 1.212.727l1.515 6.06a1 1 0 0 1-.727 1.213l-1.09.272a2 2 0 0 1-2.425-1.455z"/><path d="m6.158 8.633 1.114 4.456"/><path d="m8 21 3.105-6.21"/><circle cx="12" cy="13" r="2"/>`,
  home: `<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>`,
  building: `<rect width="16" height="20" x="4" y="2" rx="2" ry="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01"/><path d="M16 6h.01"/><path d="M12 6h.01"/><path d="M12 10h.01"/><path d="M12 14h.01"/><path d="M16 10h.01"/><path d="M16 14h.01"/><path d="M8 10h.01"/><path d="M8 14h.01"/>`,
  landmark: `<line x1="3" x2="21" y1="22" y2="22"/><line x1="6" x2="6" y1="18" y2="11"/><line x1="10" x2="10" y1="18" y2="11"/><line x1="14" x2="14" y1="18" y2="11"/><line x1="18" x2="18" y1="18" y2="11"/><polygon points="12 2 20 7 4 7"/>`,
  store: `<path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/><path d="M2 7h20"/><path d="M22 7v3a2 2 0 0 1-2 2a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12a2 2 0 0 1-2-2V7"/>`,
  camera: `<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>`,
  dumbbell: `<path d="M14.4 14.4 9.6 9.6"/><path d="M18.657 21.485a2 2 0 1 1-2.829-2.828l-1.767 1.768a2 2 0 1 1-2.829-2.829l6.364-6.364a2 2 0 1 1 2.829 2.829l-1.768 1.767a2 2 0 1 1 2.828 2.829z"/><path d="m21.5 21.5-1.4-1.4"/><path d="M3.9 3.9 2.5 2.5"/><path d="M6.404 12.768a2 2 0 1 1-2.829-2.829l1.768-1.767a2 2 0 1 1-2.828-2.829l2.828-2.828a2 2 0 1 1 2.829 2.828l1.767-1.768a2 2 0 1 1 2.829 2.829z"/>`,
  utensils: `<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>`,
  book: `<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>`,
  trophy: `<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>`,
  user: `<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>`,
  heart: `<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>`,
  "circle-dot": `<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="1"/>`,
  star: `<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>`,
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderExperienceInnerHtml(name: string, size = 18): string {
  if (name && /\p{Extended_Pictographic}/u.test(name)) {
    return `<span style="font-size:${size}px;line-height:1;display:inline-flex;align-items:center;justify-content:center">${escapeHtml(name)}</span>`;
  }
  const inner = ICON_SVG_INNER[name] || ICON_SVG_INNER.star;
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}

const expIconCache = new Map<string, L.DivIcon>();
const expClusterIconCache = new Map<string, L.DivIcon>();

/**
 * Pure-string DivIcon generator for clustered WorldMap experience markers.
 */
export function getExperienceClusterIcon(count: number): L.DivIcon {
  const label = count > 99 ? "99+" : String(count);
  const cached = expClusterIconCache.get(label);
  if (cached) return cached;

  const html = `<div style="width:100%;height:100%;display:flex;justify-content:center;align-items:center"><span class="summit-pin summit-pin--experience summit-pin--experience-cluster" style="display:inline-flex;justify-content:center;align-items:center;pointer-events:none">${label}</span></div>`;
  const icon = L.divIcon({
    className: "experience-hitbox experience-cluster-hitbox",
    html,
    iconSize: [40, 40],
    iconAnchor: [20, 20],
  });
  expClusterIconCache.set(label, icon);
  return icon;
}

/**
 * Pure-string DivIcon generator for experiences (zero react-dom/server runtime cost).
 */
export function getExperienceIcon(iconName: string): L.DivIcon {
  const key = iconName || "star";
  const cached = expIconCache.get(key);
  if (cached) return cached;

  const html = `<div style="width:100%;height:100%;display:flex;justify-content:center;align-items:center"><span class="summit-pin summit-pin--experience summit-pin--done" style="display:inline-flex;justify-content:center;align-items:center;pointer-events:none">${renderExperienceInnerHtml(key, 18)}</span></div>`;
  const icon = L.divIcon({
    className: "experience-hitbox",
    html,
    iconSize: [36, 36],
    iconAnchor: [18, 18],
  });
  expIconCache.set(key, icon);
  return icon;
}

const COUNTRY_TODO_SVG = '<path d="M2.7 10.3a2.41 2.41 0 0 0 0 3.41l7.59 7.59a2.41 2.41 0 0 0 3.41 0l7.59-7.59a2.41 2.41 0 0 0 0-3.41l-7.59-7.59a2.41 2.41 0 0 0-3.41 0Z"></path>';
const PEAK_TODO_SVG = '<path d="M13.73 4a2 2 0 0 0-3.46 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"></path>';
const DONE_CHECK_SVG = '<path d="M20 6 9 17l-5-5"></path>';
const WISHLIST_STAR_SVG = '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"></path>';
const DIFF_THEM_SVG = '<line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>';
const DIFF_BOTH_SVG = '<path d="M10.83 2.38a2 2 0 0 1 2.34 0l8 5.74a2 2 0 0 1 .73 2.25l-3.04 9.26a2 2 0 0 1-1.9 1.37H7.04a2 2 0 0 1-1.9-1.37L2.1 10.37a2 2 0 0 1 .73-2.25z"></path>';

function createPinSet(todoInnerSvg: string) {
  return {
    done: L.divIcon({
      className: "",
      html: `<span class="summit-pin summit-pin--done"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">${DONE_CHECK_SVG}</svg></span>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    }),
    todo: L.divIcon({
      className: "",
      html: `<span class="summit-pin"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${todoInnerSvg}</svg></span>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    }),
    wishlist: L.divIcon({
      className: "",
      html: `<span class="summit-pin summit-pin--wishlist"><svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round">${WISHLIST_STAR_SVG}</svg></span>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    }),
    diffOnlyMe: L.divIcon({
      className: "",
      html: `<span class="summit-pin summit-pin--diff-only-me"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">${DONE_CHECK_SVG}</svg></span>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    }),
    diffOnlyThem: L.divIcon({
      className: "",
      html: `<span class="summit-pin summit-pin--diff-only-them"><svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round">${DIFF_THEM_SVG}</svg></span>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    }),
    diffBoth: L.divIcon({
      className: "",
      html: `<span class="summit-pin summit-pin--diff-both"><svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${DIFF_BOTH_SVG}</svg></span>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    }),
    diffNone: L.divIcon({
      className: "",
      html: `<span class="summit-pin summit-pin--diff-none"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${todoInnerSvg}</svg></span>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    }),
  };
}

let _worldPins: ReturnType<typeof createPinSet> | null = null;
let _peakPins: ReturnType<typeof createPinSet> | null = null;
let _collectivePeakPins: Record<string, L.DivIcon> | null = null;

export function getWorldMarkerIcons() {
  if (!_worldPins) _worldPins = createPinSet(COUNTRY_TODO_SVG);
  return _worldPins;
}

export function getPeakMarkerIcons() {
  if (!_peakPins) _peakPins = createPinSet(PEAK_TODO_SVG);
  return _peakPins;
}

export function getCollectivePeakMarkerIcon(count: number): L.DivIcon {
  if (!_collectivePeakPins) {
    _collectivePeakPins = {
      threePlus: L.divIcon({
        className: "",
        html: `<span class="summit-pin" style="background: #5c9b7d; border-color: #245f52; color: white;"><svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" stroke="none">${PEAK_TODO_SVG}</svg></span>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      }),
      two: L.divIcon({
        className: "",
        html: `<span class="summit-pin" style="background: #bcd4c8; border-color: #7da894; color: #1b4332;"><svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" stroke="none">${PEAK_TODO_SVG}</svg></span>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      }),
      one: L.divIcon({
        className: "",
        html: `<span class="summit-pin" style="background: #c75a3a; border-color: #8c3a25; color: white;"><svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" stroke="none">${PEAK_TODO_SVG}</svg></span>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      }),
      zero: L.divIcon({
        className: "",
        html: `<span class="summit-pin" style="background: #f0ede8; border-color: #c4bfb6; color: #888;"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2">${PEAK_TODO_SVG}</svg></span>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      }),
    };
  }
  if (count >= 3) return _collectivePeakPins.threePlus;
  if (count === 2) return _collectivePeakPins.two;
  if (count === 1) return _collectivePeakPins.one;
  return _collectivePeakPins.zero;
}
