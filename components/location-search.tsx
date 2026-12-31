import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Search, MapPin } from 'lucide-react';
import { isBrowserOffline, isNetworkError, OFFLINE_INLINE_MESSAGE } from '@/lib/offline-utils';

export type SearchResult = {
  place_id: number;
  lat: string;
  lon: string;
  display_name: string;
  name: string;
  type: string;
};

type Props = {
  value: string;
  onChange: (val: string) => void;
  onSelect: (lat: number, lng: number, name: string) => void;
  placeholder?: string;
  className?: string;
  style?: React.CSSProperties;
  autoFocus?: boolean;
};

export function LocationSearch({ value, onChange, onSelect, placeholder = "Buscar ubicación...", className = "", style, autoFocus }: Props) {
  const [results, setResults] = useState<SearchResult[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const lastSelectedRef = useRef<string>(value);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const inFlightQueryRef = useRef<string | null>(null);
  const pendingEnterSelectRef = useRef<boolean>(false);

  const cancelPendingRequest = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    inFlightQueryRef.current = null;
    pendingEnterSelectRef.current = false;
  }, []);

  const selectResult = useCallback((result: SearchResult) => {
    const lat = parseFloat(result.lat);
    const lng = parseFloat(result.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const name = result.name || result.display_name.split(',')[0];
    cancelPendingRequest();
    lastSelectedRef.current = name;
    onChange(name);
    setResults([]);
    setIsOpen(false);
    setIsLoading(false);
    setSearchError(null);
    onSelect(lat, lng, name);
    inputRef.current?.blur();
  }, [cancelPendingRequest, onChange, onSelect]);

  const runSearch = useCallback(async (trimmed: string, selectFirstOnResolve = false) => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;
    inFlightQueryRef.current = trimmed;
    if (selectFirstOnResolve) {
      pendingEnterSelectRef.current = true;
    }
    setIsLoading(true);
    setSearchError(null);
    try {
      const res = await fetch(`/api/geocoding?q=${encodeURIComponent(trimmed)}`, {
        signal: controller.signal,
      });
      if (!res.ok) {
        if (controller.signal.aborted) return;
        pendingEnterSelectRef.current = false;
        setResults([]);
        setSearchError(
          isBrowserOffline()
            ? OFFLINE_INLINE_MESSAGE
            : "No se pudo buscar la ubicación. Inténtalo de nuevo."
        );
        setIsOpen(true);
        return;
      }
      const data = await res.json();
      if (controller.signal.aborted) return;
      if (Array.isArray(data)) {
        const shouldAutoSelect = selectFirstOnResolve || pendingEnterSelectRef.current;
        pendingEnterSelectRef.current = false;
        if (shouldAutoSelect && data.length > 0) {
          selectResult(data[0]);
          return;
        }
        setResults(data);
        setSearchError(null);
        setIsOpen(true);
      } else {
        pendingEnterSelectRef.current = false;
        setResults([]);
        setSearchError("No se pudo buscar la ubicación. Inténtalo de nuevo.");
        setIsOpen(true);
      }
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") return;
      console.error("Error searching location:", err);
      pendingEnterSelectRef.current = false;
      setResults([]);
      setSearchError(
        isNetworkError(err)
          ? OFFLINE_INLINE_MESSAGE
          : "No se pudo buscar la ubicación. Inténtalo de nuevo."
      );
      setIsOpen(true);
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        inFlightQueryRef.current = null;
      }
      if (!controller.signal.aborted) {
        setIsLoading(false);
      }
    }
  }, [selectResult]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    const trimmed = value.trim();
    if (!trimmed) {
      lastSelectedRef.current = "";
    }
    if (trimmed.length < 3 || value === lastSelectedRef.current) {
      cancelPendingRequest();
      setResults([]);
      setSearchError(null);
      setIsLoading(false);
      return;
    }

    pendingEnterSelectRef.current = false;
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      void runSearch(trimmed, false);
    }, 450);

    return () => {
      cancelPendingRequest();
    };
  }, [value, cancelPendingRequest, runSearch]);

  return (
    <div ref={wrapperRef} style={{ position: 'relative', width: '100%', zIndex: 50, ...style }} className={className}>
      <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
        <Search style={{ position: 'absolute', left: 12, color: 'var(--muted)', width: 18, height: 18 }} />
        <input
          ref={inputRef}
          type="text"
          enterKeyHint="search"
          autoFocus={autoFocus}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => { if (results.length > 0) setIsOpen(true); }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              if (results.length > 0) {
                selectResult(results[0]);
              } else {
                const trimmed = value.trim();
                if (trimmed.length >= 2) {
                  if (inFlightQueryRef.current === trimmed) {
                    pendingEnterSelectRef.current = true;
                  } else {
                    if (debounceTimerRef.current) {
                      clearTimeout(debounceTimerRef.current);
                      debounceTimerRef.current = null;
                    }
                    void runSearch(trimmed, true);
                  }
                }
              }
            } else if (e.key === 'Escape') {
              e.stopPropagation();
              setIsOpen(false);
            }
          }}
          placeholder={placeholder}
          style={{
            width: '100%',
            padding: '10px 12px 10px 40px',
            borderRadius: '8px',
            border: '1px solid var(--line)',
            background: 'var(--sand)',
            color: 'var(--ink)',
            outline: 'none',
          }}
        />
        {isLoading && (
          <div style={{ position: 'absolute', right: 12, width: 16, height: 16, border: '2px solid var(--line)', borderTopColor: 'var(--pine)', borderRadius: '50%', animation: 'spin 1s linear infinite' }} />
        )}
      </div>

      {isOpen && searchError && results.length === 0 && (
        <div
          role="alert"
          style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            right: 0,
            marginTop: 4,
            padding: '10px 12px',
            background: 'var(--paper)',
            border: '1px solid var(--line)',
            borderRadius: 8,
            boxShadow: '0 4px 12px rgba(0,0,0,0.18)',
            color: 'var(--danger, #a34f3d)',
            fontSize: '0.85rem',
            zIndex: 9999,
          }}
        >
          {searchError}
        </div>
      )}

      {isOpen && results.length > 0 && (
        <div style={{
          position: 'absolute',
          top: '100%',
          left: 0,
          right: 0,
          marginTop: 4,
          background: 'var(--paper)',
          border: '1px solid var(--line)',
          borderRadius: 8,
          boxShadow: '0 4px 12px rgba(0,0,0,0.18)',
          zIndex: 9999,
          maxHeight: 250,
          overflowY: 'auto'
        }}>
          {results.map((result) => (
            <button
              key={result.place_id}
              type="button"
              style={{
                width: '100%',
                padding: '12px 16px',
                display: 'flex',
                alignItems: 'flex-start',
                gap: 12,
                background: 'transparent',
                border: 'none',
                borderBottom: '1px solid var(--line)',
                textAlign: 'left',
                cursor: 'pointer',
                color: 'var(--ink)'
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--sand)')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
              onClick={() => selectResult(result)}
            >
              <MapPin style={{ width: 16, height: 16, color: 'var(--pine)', marginTop: 2, flexShrink: 0 }} />
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <span style={{ fontWeight: 500, fontSize: 14 }}>{result.name || result.display_name.split(',')[0]}</span>
                <span style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
                  {result.display_name}
                </span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
