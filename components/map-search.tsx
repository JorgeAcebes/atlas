"use client";

import { useEffect, useRef, useState } from "react";
import { useMap } from "react-leaflet";
import * as L from "leaflet";

import {
  rankMapSearchItems,
  type RankedSearchResult,
  type SearchItem,
} from "@/lib/map-search-utils";

export { rankMapSearchItems };
export type { RankedSearchResult, SearchItem };

type Props = {
  items: SearchItem[];
  /** Called once the map has finished moving to the selected result. */
  onSelect: (item: SearchItem) => void;
  placeholder?: string;
  offsetDown?: boolean;
};

export function MapSearchControl({ items, onSelect, placeholder = "Buscar...", offsetDown = false }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<RankedSearchResult[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const map = useMap();
  const divRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchRequestRef = useRef(0);

  useEffect(() => {
    if (divRef.current) {
      L.DomEvent.disableClickPropagation(divRef.current);
      L.DomEvent.disableScrollPropagation(divRef.current);
    }
  }, []);

  useEffect(() => {
    if (expanded && inputRef.current) {
      inputRef.current.focus();
    }
  }, [expanded]);

  useEffect(() => {
    setResults(rankMapSearchItems(items, query, 8));
    setActiveIndex(-1);
  }, [query, items]);

  const selectItem = (item: SearchItem) => {
    // The scan belongs to the destination, not the click. Listening before
    // starting the flight makes the callback work for both flyTo variants.
    const requestId = ++searchRequestRef.current;
    const notifyArrival = () => {
      // A later result may have interrupted this flight. Its moveend event
      // still arrives, but it must not start an additional scan.
      if (searchRequestRef.current !== requestId) return;
      // Breve margen de un frame tras moveend para que el canvas quede asentado
      setTimeout(() => {
        if (searchRequestRef.current === requestId) {
          onSelect(item);
        }
      }, 100);
    };
    const targetBounds = item.bounds ?? item.getBounds?.();
    if (targetBounds) {
      map.once("moveend", notifyArrival);
      map.flyToBounds(targetBounds, { padding: [20, 20], maxZoom: 10, duration: 0.8 });
    } else if (item.coordinates) {
      map.once("moveend", notifyArrival);
      map.flyTo(item.coordinates, 10, { duration: 0.8 });
    } else {
      onSelect(item);
    }
    inputRef.current?.blur();
    setExpanded(false);
    setQuery("");
    setResults([]);
  };

  return (
    <div 
      ref={divRef} 
      className={`leaflet-control leaflet-bar map-search-control ${offsetDown ? "map-search-control--offset" : ""}`} 
      style={{ 
        position: "absolute", 
        zIndex: 1001, 
        background: "white", 
        borderRadius: expanded ? 8 : "50%", 
        boxShadow: "0 2px 10px rgba(0,0,0,0.15)", 
        overflow: "hidden", 
        pointerEvents: "auto", 
        display: "flex", 
        flexDirection: "column", 
        width: expanded ? 260 : 36, 
        height: expanded ? "auto" : 36, 
        transition: "width 0.2s, border-radius 0.2s" 
      }}
    >
      <div 
        style={{ 
          display: "flex", 
          alignItems: "center", 
          padding: expanded ? "6px 10px" : "0", 
          justifyContent: expanded ? "flex-start" : "center",
          height: expanded ? "auto" : "100%",
          background: expanded ? "#f8f9fa" : "white", 
          borderBottom: results.length ? "1px solid #eaeaea" : "none", 
          cursor: expanded ? "default" : "pointer" 
        }} 
      >
        <button
          type="button"
          aria-label={expanded ? "Cerrar búsqueda" : "Buscar en el mapa"}
          aria-expanded={expanded}
          onClick={(e) => {
            e.stopPropagation();
            if (expanded) {
              setExpanded(false);
              setQuery("");
              setResults([]);
              setActiveIndex(-1);
            } else {
              setExpanded(true);
            }
          }}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            border: "none",
            background: "transparent",
            padding: 0,
            width: expanded ? 22 : "100%",
            height: expanded ? 22 : "100%",
            color: "#666",
            flexShrink: 0,
            cursor: "pointer",
          }}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            {expanded ? (
              <g>
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </g>
            ) : (
              <g>
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </g>
            )}
          </svg>
        </button>
        {expanded && (
          <input 
            ref={inputRef}
            type="text" 
            role="combobox"
            aria-label={placeholder}
            aria-expanded={results.length > 0}
            aria-controls="map-search-listbox"
            aria-autocomplete="list"
            aria-activedescendant={
              activeIndex >= 0 && results[activeIndex]
                ? `map-search-option-${activeIndex}`
                : undefined
            }
            enterKeyHint="search"
            placeholder={placeholder} 
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "ArrowDown") {
                e.preventDefault();
                if (results.length > 0) {
                  setActiveIndex((prev) => (prev + 1) % results.length);
                }
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                if (results.length > 0) {
                  setActiveIndex((prev) => (prev <= 0 ? results.length - 1 : prev - 1));
                }
              } else if (e.key === "Enter") {
                e.preventDefault();
                if (results.length > 0) {
                  const chosen = activeIndex >= 0 ? results[activeIndex] : results[0];
                  selectItem(chosen.item);
                } else {
                  inputRef.current?.blur();
                }
              } else if (e.key === "Escape") {
                e.preventDefault();
                inputRef.current?.blur();
                setExpanded(false);
                setQuery("");
                setResults([]);
                setActiveIndex(-1);
              }
            }}
            onFocus={() => {
              if (window.innerWidth <= 768) {
                const mapEl = document.querySelector(".map-section .map") || document.querySelector("#mapa");
                if (mapEl) {
                  const topbarHeight = document.querySelector(".topbar")?.getBoundingClientRect().height ?? 60;
                  const desiredTop = topbarHeight + 12;
                  const rect = mapEl.getBoundingClientRect();
                  if (rect.top > desiredTop + 20 || rect.top < desiredTop - 8) {
                    const targetScrollY = Math.max(0, window.scrollY + rect.top - desiredTop);
                    window.scrollTo({ top: targetScrollY, behavior: "smooth" });
                  }
                }
              }
            }}
            style={{ border: "none", outline: "none", padding: "4px 8px", width: "100%", background: "transparent", color: "#1f2937", fontSize: 14 }}
          />
        )}
      </div>
      {expanded && results.length > 0 && (
        <ul
          id="map-search-listbox"
          role="listbox"
          aria-label="Resultados de búsqueda en el mapa"
          style={{ listStyle: "none", margin: 0, padding: 0, maxHeight: 250, overflowY: "auto" }}
        >
          {results.map(({ item, matchedByKeywordOnly }, i) => (
            <li 
              key={item.id || i} 
              id={`map-search-option-${i}`}
              role="option"
              aria-selected={i === activeIndex}
              style={{
                padding: "10px 14px",
                cursor: "pointer",
                background: i === activeIndex ? "#f0f4f8" : "transparent",
                borderBottom: i < results.length - 1 ? "1px solid #f0f0f0" : "none",
                transition: "background 0.1s",
              }}
              onMouseEnter={() => setActiveIndex(i)}
              onMouseLeave={() => setActiveIndex(-1)}
              onClick={() => selectItem(item)}
            >
              <div style={{ fontSize: 13, fontWeight: 500, color: "#333" }}>{item.name}</div>
              {item.nameLocal && item.nameLocal !== item.name ? (
                <div style={{ fontSize: 11, color: "#777", marginTop: 2 }}>{item.nameLocal}</div>
              ) : matchedByKeywordOnly && item.type === "country" && item.keywords ? (
                <div style={{ fontSize: 11, color: "#777", marginTop: 2 }}>Capital: {item.keywords}</div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
