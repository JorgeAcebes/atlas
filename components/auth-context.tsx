"use client";

import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { getPhotoDisplayUrl } from "@/lib/photo-client";
import { preloadSocialConnections } from "@/lib/social-cache";
import { emitSignedOut, purgeLocalAtlasUserStorage } from "@/lib/events";

export type UserProfile = {
  id: string;
  username: string;
  avatar_url: string | null;
  is_public: boolean;
  enable_experiences?: boolean;
  enable_peaks?: boolean;
  enable_countries?: boolean;
  share_photos?: boolean;
  share_notes?: boolean;
  is_test?: boolean;
};

type AuthContextType = {
  session: Session | null;
  user: User | null;
  profile: UserProfile | null;
  loading: boolean;
  setProfile: React.Dispatch<React.SetStateAction<UserProfile | null>>;
  refreshProfile: (customSession?: Session | null, force?: boolean) => Promise<void>;
  signOut: () => Promise<void>;
};

// Global in-memory cache to ensure session & profile survive across ANY page navigation or component mount
let globalSession: Session | null = null;
let globalProfile: UserProfile | null = null;
let isAuthInitialized = false;

function getStoredProfile(): UserProfile | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem("app_user_profile");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.avatar_url) {
        parsed.avatar_url = getPhotoDisplayUrl(parsed.avatar_url);
      }
      return parsed;
    }
  } catch {
    // ignore
  }
  return null;
}

/** Persist a minimal session snapshot so full-page refresh starts with non-null session */
function persistSessionSnapshot(s: Session | null) {
  if (typeof window === "undefined") return;
  try {
    if (s) {
      localStorage.setItem("app_user_session", JSON.stringify({
        user: { id: s.user.id, email: s.user.email },
        expires_at: s.expires_at,
      }));
    } else {
      localStorage.removeItem("app_user_session");
    }
  } catch { /* ignore */ }
}

function getStoredSession(): Session | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem("app_user_session");
    if (raw) return JSON.parse(raw) as Session;
    const profileRaw = localStorage.getItem("app_user_profile");
    if (profileRaw) {
      const p = JSON.parse(profileRaw);
      if (p?.id) {
        return {
          user: { id: p.id, email: "" },
          access_token: "",
          refresh_token: "",
          expires_at: 0,
        } as unknown as Session;
      }
    }
  } catch { /* ignore */ }
  return null;
}

const AuthContext = createContext<AuthContextType>({
  session: null,
  user: null,
  profile: null,
  loading: true,
  setProfile: () => {},
  refreshProfile: async () => {},
  signOut: async () => {},
});

export function persistProfileCookie(p: UserProfile | null) {
  if (typeof document === "undefined") return;
  try {
    if (p) {
      const data = {
        id: p.id,
        username: p.username,
        avatar_url: p.avatar_url ? getPhotoDisplayUrl(p.avatar_url) : null,
        enable_experiences: p.enable_experiences,
        enable_peaks: p.enable_peaks,
        enable_countries: p.enable_countries,
      };
      const secureFlag = window.location.protocol === "https:" ? "; Secure" : "";
      document.cookie = `app_user_profile=${encodeURIComponent(JSON.stringify(data))}; path=/; max-age=31536000; SameSite=Lax${secureFlag}`;
    } else {
      document.cookie = "app_user_profile=; path=/; max-age=0; SameSite=Lax";
    }
  } catch { /* ignore */ }
}

export function AuthProvider({
  children,
  initialProfile = null,
}: {
  children: React.ReactNode;
  initialProfile?: UserProfile | null;
}) {
  const [initBootstrap] = useState(() => {
    const effProfile = initialProfile || globalProfile || getStoredProfile();
    let initSession: Session | null = null;
    if (globalSession) {
      initSession = globalSession;
    } else {
      const stored = getStoredSession();
      if (stored) {
        initSession = stored;
      } else if (effProfile?.id) {
        initSession = {
          user: { id: effProfile.id, email: "" },
          access_token: "",
          refresh_token: "",
          expires_at: 0,
        } as unknown as Session;
      }
    }
    return {
      effProfile,
      initSession,
      initLoading: !isAuthInitialized && !effProfile,
    };
  });

  const [profile, setProfile] = useState<UserProfile | null>(initBootstrap.effProfile);
  const [session, setSession] = useState<Session | null>(initBootstrap.initSession);
  const [loading, setLoading] = useState(initBootstrap.initLoading);
  const lastProfileRefreshRef = useRef<{ userId: string; ts: number } | null>(null);

  const refreshProfile = useCallback(async (activeSession?: Session | null, force = false) => {
    const s = activeSession !== undefined ? activeSession : globalSession;
    if (!s || !supabase) {
      return;
    }

    const now = Date.now();
    if (
      !force &&
      lastProfileRefreshRef.current &&
      lastProfileRefreshRef.current.userId === s.user.id &&
      now - lastProfileRefreshRef.current.ts < 5000
    ) {
      return;
    }
    lastProfileRefreshRef.current = { userId: s.user.id, ts: now };

    try {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, username, avatar_url, is_public, enable_experiences, enable_peaks, enable_countries, share_photos, share_notes")
        .eq("id", s.user.id)
        .single();

      if (data && !error) {
        const normalizedData = {
          ...data,
          avatar_url: data.avatar_url ? getPhotoDisplayUrl(data.avatar_url) : null,
        };
        setProfile(normalizedData);
        globalProfile = normalizedData;
        persistProfileCookie(normalizedData);
        if (typeof window !== "undefined") {
          localStorage.setItem("app_user_profile", JSON.stringify(normalizedData));
        }
      }
    } catch (err) {
      console.error("Error refreshing profile:", err);
    }
  }, []);

  const lastMediaCookieTokenRef = useRef<string | null>(null);

  const syncMediaSessionCookie = useCallback((accessToken: string | null | undefined) => {
    if (typeof window === "undefined" || !accessToken) return;
    if (lastMediaCookieTokenRef.current === accessToken) return;
    lastMediaCookieTokenRef.current = accessToken;
    fetch("/api/auth/media-session", {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    }).catch(() => {
      lastMediaCookieTokenRef.current = null;
    });
  }, []);

  const signOut = useCallback(async () => {
    const tokenBeforeSignOut = globalSession?.access_token;
    if (typeof window !== "undefined" && "serviceWorker" in navigator) {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        const sub = await reg?.pushManager?.getSubscription();
        if (sub) {
          const endpoint = sub.endpoint;
          await sub.unsubscribe().catch(() => {});
          if (tokenBeforeSignOut && endpoint) {
            await fetch("/api/push/subscribe", {
              method: "DELETE",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${tokenBeforeSignOut}`,
              },
              body: JSON.stringify({ endpoint }),
            }).catch(() => {});
          }
        }
        // Purge cached photos & authenticated HTML pages from Service Worker
        const swTarget = navigator.serviceWorker.controller || reg?.active;
        if (swTarget) {
          swTarget.postMessage({ type: "CLEAR_USER_CACHES" });
        }
      } catch {
        /* best-effort push cleanup before signOut */
      }
    }

    if (typeof window !== "undefined") {
      lastMediaCookieTokenRef.current = null;
      await fetch("/api/auth/media-session", { method: "DELETE" }).catch(() => {});
    }

    if (supabase) {
      try {
        await supabase.auth.signOut();
      } catch (err) {
        console.error("Error during signOut:", err);
      }
    }
    lastProfileRefreshRef.current = null;
    globalSession = null;
    globalProfile = null;
    setSession(null);
    setProfile(null);
    persistSessionSnapshot(null);
    persistProfileCookie(null);
    purgeLocalAtlasUserStorage();
    emitSignedOut();
  }, []);

  useEffect(() => {
    // Restore cached profile on client if not already populated
    if (!globalProfile) {
      const stored = getStoredProfile();
      if (stored) {
        globalProfile = stored;
        setProfile(stored);
        persistProfileCookie(stored);
      }
    } else {
      persistProfileCookie(globalProfile);
    }

    if (!supabase) {
      setLoading(false);
      return;
    }

    let isMounted = true;

    // Initial session load
    supabase.auth
      .getSession()
      .then(({ data: { session: initSession } }) => {
        if (!isMounted) return;
        if (initSession) {
          globalSession = initSession;
          setSession(initSession);
          persistSessionSnapshot(initSession);
          syncMediaSessionCookie(initSession.access_token);
          preloadSocialConnections(initSession.user.id);
          if (!globalProfile || globalProfile.id !== initSession.user.id) {
            refreshProfile(initSession);
          } else {
            persistProfileCookie(globalProfile);
            refreshProfile(initSession);
          }
        } else {
          // If Supabase confirms there is no session, clean up
          globalSession = null;
          setSession(null);
          persistSessionSnapshot(null);
          persistProfileCookie(null);
        }
        setLoading(false);
        isAuthInitialized = true;
      })
      .catch((err) => {
        console.warn("getSession failed:", err);
        if (!isMounted) return;
        // Preserve cached profile on transient error (Invariant 3.1)
        setLoading(false);
        isAuthInitialized = true;
      });

    // Listen for auth changes (sign in, sign out, token refresh)
    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!isMounted) return;

      if (event === "SIGNED_OUT") {
        lastProfileRefreshRef.current = null;
        globalSession = null;
        globalProfile = null;
        setSession(null);
        setProfile(null);
        persistSessionSnapshot(null);
        persistProfileCookie(null);
        purgeLocalAtlasUserStorage();
        emitSignedOut();
        return;
      }

      if (nextSession) {
        if (globalProfile && globalProfile.id !== nextSession.user.id) {
          lastProfileRefreshRef.current = null;
          globalProfile = null;
          setProfile(null);
          purgeLocalAtlasUserStorage();
        }
        globalSession = nextSession;
        setSession(nextSession);
        persistSessionSnapshot(nextSession);
        syncMediaSessionCookie(nextSession.access_token);
        preloadSocialConnections(nextSession.user.id);
        if (!globalProfile || globalProfile.id !== nextSession.user.id) {
          refreshProfile(nextSession);
        } else {
          persistProfileCookie(globalProfile);
        }
      }
    });

    return () => {
      isMounted = false;
      listener.subscription.unsubscribe();
    };
  }, [refreshProfile, syncMediaSessionCookie]);

  const authContextValue = useMemo(
    () => ({
      session,
      user: session?.user || null,
      profile,
      loading,
      setProfile,
      refreshProfile,
      signOut,
    }),
    [session, profile, loading, refreshProfile, signOut]
  );

  return (
    <AuthContext.Provider value={authContextValue}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
