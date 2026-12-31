"use client";

import { useState, useEffect, useRef } from "react";
import { supabase } from "@/lib/supabase";
import type { Session } from "@supabase/supabase-js";
import { compressImage } from "@/lib/image-utils";
import { uploadPhotoBlob, deleteStoragePhotos, getPhotoDisplayUrl } from "@/lib/photo-client";
import { lockScroll, unlockScroll } from "@/lib/scroll-lock";
import {
  formatOfflineAwareError,
  isNetworkError,
  OFFLINE_INLINE_MESSAGE,
} from "@/lib/offline-utils";
import { useAuth } from "./auth-context";
import { usePushNotifications } from "@/hooks/use-push-notifications";
import { DeleteAccountModal } from "./delete-account-modal";

type Profile = {
  id: string;
  username: string;
  avatar_url: string | null;
  is_public: boolean;
  enable_peaks?: boolean;
  enable_countries?: boolean;
  enable_experiences?: boolean;
  share_photos?: boolean;
  share_notes?: boolean;
};

export function ProfileSettings({
  session,
  onClose,
  onProfileUpdate,
}: {
  session: Session;
  onClose: () => void;
  onProfileUpdate?: (profile: any) => void;
}) {
  const { profile: cachedProfile, signOut } = useAuth();
  const initialProfile =
    cachedProfile && cachedProfile.id === session.user.id ? (cachedProfile as Profile) : null;
  const hasInitialProfileRef = useRef(Boolean(initialProfile));
  const userEditedRef = useRef(false);

  const [profile, setProfile] = useState<Profile | null>(initialProfile);
  const [username, setUsername] = useState(initialProfile?.username || "");
  const [isPublic, setIsPublic] = useState(initialProfile?.is_public ?? true);
  const [enablePeaks, setEnablePeaks] = useState(initialProfile?.enable_peaks ?? true);
  const [enableCountries, setEnableCountries] = useState(initialProfile?.enable_countries ?? true);
  const [enableExperiences, setEnableExperiences] = useState(initialProfile?.enable_experiences ?? false);
  const [sharePhotos, setSharePhotos] = useState(initialProfile?.share_photos ?? true);
  const [shareNotes, setShareNotes] = useState(initialProfile?.share_notes ?? true);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(
    initialProfile?.avatar_url ? getPhotoDisplayUrl(initialProfile.avatar_url) : null
  );
  const [loading, setLoading] = useState(!initialProfile);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const avatarObjectUrlRef = useRef<string | null>(null);

  const {
    supported: pushSupported,
    needsIosInstall: pushNeedsIosInstall,
    permission: pushPermission,
    subscribed: pushSubscribed,
    busy: pushBusy,
    error: pushError,
    togglePush,
  } = usePushNotifications();

  useEffect(() => {
    return () => {
      if (avatarObjectUrlRef.current) {
        URL.revokeObjectURL(avatarObjectUrlRef.current);
        avatarObjectUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadProfile() {
      if (!supabase) {
        if (!cancelled) setLoading(false);
        return;
      }
      const { data, error } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", session.user.id)
        .single();

      if (cancelled) return;
      if (error) {
        if (!hasInitialProfileRef.current) {
          setError(
            isNetworkError(error)
              ? OFFLINE_INLINE_MESSAGE
              : "No se pudieron cargar tus datos de perfil."
          );
        }
      } else if (data) {
        setProfile(data);
        if (!userEditedRef.current) {
          setUsername(data.username);
          setIsPublic(data.is_public);
          setEnablePeaks(data.enable_peaks ?? true);
          setEnableCountries(data.enable_countries ?? true);
          setEnableExperiences(data.enable_experiences ?? false);
          setSharePhotos(data.share_photos ?? true);
          setShareNotes(data.share_notes ?? true);
          if (data.avatar_url) {
            if (avatarObjectUrlRef.current) {
              URL.revokeObjectURL(avatarObjectUrlRef.current);
              avatarObjectUrlRef.current = null;
            }
            setAvatarPreview(getPhotoDisplayUrl(data.avatar_url));
          }
        }
      }
      setLoading(false);
    }
    loadProfile();
    return () => {
      cancelled = true;
    };
  }, [session.user.id]);

  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !showDeleteModal && !saving) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showDeleteModal, saving, onClose]);

  useEffect(() => {
    lockScroll();
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    return () => {
      unlockScroll();
    };
  }, []);

  const handleTogglePeaks = (checked: boolean) => {
    if (!checked && !enableCountries) {
      setError("Debes mantener activa al menos una modalidad (Picos o Países).");
      return;
    }
    userEditedRef.current = true;
    setError("");
    setEnablePeaks(checked);
  };

  const handleToggleCountries = (checked: boolean) => {
    if (!checked && !enablePeaks) {
      setError("Debes mantener activa al menos una modalidad (Picos o Países).");
      return;
    }
    userEditedRef.current = true;
    setError("");
    setEnableCountries(checked);
    if (!checked) {
      setEnableExperiences(false);
    }
  };

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    setSaving(true);
    setError("");
    setSuccess("");

    if (!username.match(/^[a-zA-Z0-9_]{3,20}$/)) {
      setError(
        "El nombre de usuario debe tener entre 3 y 20 caracteres y solo letras, números o guiones bajos."
      );
      setSaving(false);
      return;
    }

    if (!enablePeaks && !enableCountries) {
      setError("Debes mantener activa al menos una modalidad (Picos o Países).");
      setSaving(false);
      return;
    }

    let avatarUrl = profile?.avatar_url || null;
    if (avatarUrl) {
      avatarUrl = getPhotoDisplayUrl(avatarUrl);
    }

    let oldAvatarToDelete: string | null = null;
    let uploadedAvatarPath: string | null = null;

    try {
      if (avatarFile) {
        if (!avatarFile.type.startsWith("image/")) {
          setError("El archivo seleccionado debe ser una imagen válida.");
          return;
        }
        const compressedBlob = await compressImage(avatarFile, 256, 0.85);
        const ext = compressedBlob.type === "image/webp" ? "webp" : "jpg";

        try {
          const uploadResult = await uploadPhotoBlob({
            blob: compressedBlob,
            fileName: `avatar_${Date.now()}.${ext}`,
            summitId: "avatar",
            session,
            supabase,
          });
          uploadedAvatarPath = uploadResult.storagePath;
          const newAvatarUrl = getPhotoDisplayUrl(uploadResult.publicUrl, uploadResult.storagePath);

          if (profile?.avatar_url) {
            const cleanOldUrl = profile.avatar_url.split("?")[0];
            const prefix = `${session.user.id}/`;
            const idx = cleanOldUrl.indexOf(prefix);
            const oldStoragePath = idx !== -1 ? cleanOldUrl.slice(idx) : null;
            if (oldStoragePath && oldStoragePath !== uploadResult.storagePath) {
              oldAvatarToDelete = oldStoragePath;
            }
          }

          avatarUrl = newAvatarUrl;
        } catch (uploadErr: any) {
          setError(formatOfflineAwareError(uploadErr, "Error al subir la foto de perfil."));
          return;
        }
      }

      const updates = {
        id: session.user.id,
        username: username.toLowerCase(),
        avatar_url: avatarUrl,
        is_public: isPublic,
        enable_peaks: enablePeaks,
        enable_countries: enableCountries,
        enable_experiences: enableCountries ? enableExperiences : false,
        share_photos: sharePhotos,
        share_notes: shareNotes,
        updated_at: new Date().toISOString(),
      };

      const { error } = await supabase.from("profiles").upsert(updates);

      if (error) {
        if (uploadedAvatarPath) {
          deleteStoragePhotos({ paths: [uploadedAvatarPath], session, supabase }).catch((e) =>
            console.warn("Fallo no crítico al limpiar avatar huérfano:", e)
          );
        }
        setError(
          isNetworkError(error)
            ? OFFLINE_INLINE_MESSAGE
            : error.message.includes("unique")
              ? "Ese nombre de usuario ya está en uso."
              : error.message
        );
      } else {
        if (oldAvatarToDelete) {
          deleteStoragePhotos({ paths: [oldAvatarToDelete], session, supabase }).catch((e) =>
            console.warn("Fallo no crítico al limpiar avatar previo:", e)
          );
        }
        setSuccess("Perfil guardado correctamente.");
        if (onProfileUpdate) {
          onProfileUpdate(updates);
        }
        if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
        closeTimerRef.current = setTimeout(() => {
          closeTimerRef.current = null;
          onClose();
        }, 750);
      }
    } catch (err: any) {
      if (uploadedAvatarPath && supabase && session) {
        deleteStoragePhotos({ paths: [uploadedAvatarPath], session, supabase }).catch(() => {});
      }
      setError(formatOfflineAwareError(err, "No se pudo guardar el perfil."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div
        className="modal-backdrop"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
        onWheel={(e) => e.stopPropagation()}
        role="presentation"
      >
      <section
        className="auth-dialog"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-settings-title"
        style={{
          maxHeight: "96vh",
          overflowY: "auto",
          overscrollBehavior: "contain",
          WebkitOverflowScrolling: "touch",
          padding: "16px 18px 14px",
          maxWidth: "420px",
        }}
      >
        <button
          className="icon-button"
          aria-label="Cerrar"
          onClick={onClose}
          style={{ position: "absolute", right: "12px", top: "12px" }}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ width: 22, height: 22 }}
          >
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
        <h2
          id="profile-settings-title"
          style={{ margin: "0 0 0.45rem", textAlign: "center", fontSize: "1.2rem" }}
        >
          Perfil
        </h2>

        {loading ? (
          <p style={{ textAlign: "center", margin: "1rem 0" }}>Cargando...</p>
        ) : (
          <form
            onSubmit={saveProfile}
            style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}
          >
            {/* Avatar & Username in compact horizontal row */}
            <div style={{ display: "flex", alignItems: "center", gap: "0.85rem" }}>
              <div style={{ position: "relative", width: 54, height: 54, minWidth: 54 }}>
                <div
                  style={{
                    width: 54,
                    height: 54,
                    borderRadius: "50%",
                    background: "#ccc",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    overflow: "hidden",
                    position: "relative",
                    cursor: "pointer",
                    border: "2px solid var(--pine)",
                  }}
                >
                  {avatarPreview ? (
                    <img
                      src={getPhotoDisplayUrl(avatarPreview, null, { width: 160 })}
                      alt="Avatar"
                      style={{ width: "100%", height: "100%", objectFit: "cover" }}
                    />
                  ) : (
                    <span
                      style={{ fontSize: "1.4rem", color: "white", fontWeight: "bold" }}
                    >
                      {username.charAt(0).toUpperCase() || "?"}
                    </span>
                  )}
                  <input
                    type="file"
                    accept="image/*"
                    aria-label="Cambiar foto de perfil"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        userEditedRef.current = true;
                        if (avatarObjectUrlRef.current) {
                          URL.revokeObjectURL(avatarObjectUrlRef.current);
                        }
                        const objectUrl = URL.createObjectURL(file);
                        avatarObjectUrlRef.current = objectUrl;
                        setAvatarFile(file);
                        setAvatarPreview(objectUrl);
                      }
                    }}
                    style={{
                      position: "absolute",
                      width: "100%",
                      height: "100%",
                      opacity: 0,
                      cursor: "pointer",
                    }}
                    title="Toca para cambiar foto"
                  />
                </div>
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <label
                  htmlFor="profile-settings-username"
                  style={{
                    display: "block",
                    marginBottom: "0.2rem",
                    fontWeight: "bold",
                    fontSize: "0.8rem",
                    color: "var(--ink)",
                  }}
                >
                  Nombre de usuario
                </label>
                <div style={{ position: "relative" }}>
                  <span className="profile-settings-at">@</span>
                  <input
                    id="profile-settings-username"
                    type="text"
                    className="profile-settings-input"
                    value={username}
                    onChange={(e) => {
                      userEditedRef.current = true;
                      setUsername(e.target.value.replace(/^@/, ""));
                    }}
                    placeholder="tu_usuario"
                    required
                  />
                </div>
              </div>
            </div>

            {/* Privacidad */}
            <div className="profile-settings-group">
              <span style={{ fontWeight: "bold", fontSize: "0.8rem" }}>
                Privacidad
              </span>

              <div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                  }}
                >
                  <span style={{ fontSize: "0.82rem" }}>Perfil público</span>
                  <label className="custom-toggle">
                    <input
                      type="checkbox"
                      role="switch"
                      aria-label="Perfil público"
                      aria-checked={isPublic}
                      checked={isPublic}
                      onChange={(e) => {
                        userEditedRef.current = true;
                        setIsPublic(e.target.checked);
                      }}
                    />
                    <div className="toggle-switch"></div>
                  </label>
                </div>
                <p className="profile-settings-hint">
                  {isPublic
                    ? "Cualquiera puede ver tus fotos y notas."
                    : "Solo tus seguidores pueden ver tus fotos y notas."}
                </p>
              </div>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <span style={{ fontSize: "0.82rem" }}>Mostrar mis fotos</span>
                <label className="custom-toggle">
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label="Mostrar mis fotos"
                    aria-checked={sharePhotos}
                    checked={sharePhotos}
                    onChange={(e) => {
                      userEditedRef.current = true;
                      setSharePhotos(e.target.checked);
                    }}
                  />
                  <div className="toggle-switch"></div>
                </label>
              </div>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <span style={{ fontSize: "0.82rem" }}>Mostrar mis notas</span>
                <label className="custom-toggle">
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label="Mostrar mis notas"
                    aria-checked={shareNotes}
                    checked={shareNotes}
                    onChange={(e) => {
                      userEditedRef.current = true;
                      setShareNotes(e.target.checked);
                    }}
                  />
                  <div className="toggle-switch"></div>
                </label>
              </div>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <span style={{ fontSize: "0.82rem" }}>Notificaciones push</span>
                <label
                  className="custom-toggle"
                  style={{
                    cursor:
                      pushBusy || (!pushSupported && !pushNeedsIosInstall)
                        ? "not-allowed"
                        : "pointer",
                    opacity: !pushSupported && !pushNeedsIosInstall ? 0.55 : 1,
                  }}
                  title={
                    pushNeedsIosInstall
                      ? "Instala Atlas en la pantalla de inicio para activar notificaciones"
                      : pushPermission === "denied"
                        ? "Permiso bloqueado en ajustes del navegador"
                        : "Recibir avisos de publicaciones y registros compartidos"
                  }
                >
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label="Notificaciones push"
                    aria-checked={pushSubscribed}
                    checked={pushSubscribed}
                    disabled={pushBusy || (!pushSupported && !pushNeedsIosInstall)}
                    onChange={(e) => {
                      void togglePush(e.target.checked);
                    }}
                  />
                  <div className="toggle-switch"></div>
                </label>
              </div>
              {pushError && (
                <p role="alert" style={{ fontSize: "0.68rem", color: "var(--danger, #b91c1c)", margin: 0, lineHeight: 1.15 }}>
                  {pushError}
                </p>
              )}
            </div>

            {/* Modalidades y modos de la app */}
            <div className="profile-settings-group">
              <span style={{ fontWeight: "bold", fontSize: "0.82rem" }}>
                Modalidades de la app
              </span>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <span style={{ fontSize: "0.82rem" }}>Modo Picos</span>
                <label className="custom-toggle">
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label="Modo Picos"
                    aria-checked={enablePeaks}
                    checked={enablePeaks}
                    onChange={(e) => handleTogglePeaks(e.target.checked)}
                  />
                  <div className="toggle-switch"></div>
                </label>
              </div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <span style={{ fontSize: "0.82rem" }}>Modo Países</span>
                <label className="custom-toggle">
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label="Modo Países"
                    aria-checked={enableCountries}
                    checked={enableCountries}
                    onChange={(e) => handleToggleCountries(e.target.checked)}
                  />
                  <div className="toggle-switch"></div>
                </label>
              </div>
              {/* Opciones dependientes de Países */}
              <div
                className={`profile-settings-subcard ${!enableCountries ? "profile-settings-subcard--disabled" : ""}`}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: "0.1rem",
                  }}
                >
                  <span
                    style={{
                      fontSize: "0.68rem",
                      fontWeight: 700,
                      color: "var(--muted)",
                      textTransform: "uppercase",
                      letterSpacing: "0.5px",
                    }}
                  >
                    Opciones de Países
                  </span>
                  {!enableCountries && (
                    <span style={{ fontSize: "0.68rem", color: "var(--muted)", fontStyle: "italic" }}>
                      Requiere Modo Países
                    </span>
                  )}
                </div>

                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                  }}
                >
                  <span style={{ fontSize: "0.8rem", color: enableCountries ? "inherit" : "var(--muted)" }}>
                    Modo Experiencias
                  </span>
                  <label
                    className="custom-toggle"
                    style={{ cursor: enableCountries ? "pointer" : "not-allowed" }}
                    title={enableCountries ? undefined : "Requiere tener activo el Modo Países"}
                  >
                    <input
                      type="checkbox"
                      role="switch"
                      aria-label="Modo Experiencias"
                      aria-checked={enableCountries && enableExperiences}
                      checked={enableCountries && enableExperiences}
                      disabled={!enableCountries}
                      onChange={(e) => {
                        if (enableCountries) {
                          userEditedRef.current = true;
                          setEnableExperiences(e.target.checked);
                        }
                      }}
                    />
                    <div className="toggle-switch"></div>
                  </label>
                </div>
              </div>
            </div>

            {error && (
              <p
                role="alert"
                style={{
                  color: "var(--danger, #a34f3d)",
                  margin: 0,
                  fontSize: "0.82rem",
                  lineHeight: 1.2,
                }}
              >
                {error}
              </p>
            )}
            {success && (
              <p
                aria-live="polite"
                style={{
                  color: "var(--pine, #245f52)",
                  margin: 0,
                  fontSize: "0.82rem",
                  lineHeight: 1.2,
                }}
              >
                {success}
              </p>
            )}

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "0.1rem" }}>
              <button
                type="button"
                onClick={() => setShowDeleteModal(true)}
                style={{
                  background: "none",
                  border: "none",
                  color: "var(--danger, #a34f3d)",
                  fontSize: "0.78rem",
                  cursor: "pointer",
                  padding: "0",
                  textDecoration: "underline",
                  opacity: 0.9,
                  fontWeight: 600
                }}
              >
                Eliminar cuenta
              </button>

              <div style={{ display: "flex", gap: "0.5rem" }}>
                <button
                  type="button"
                  className="button button--outline"
                  onClick={async () => {
                    await signOut();
                    onClose();
                  }}
                  style={{
                    padding: "0.4rem 0.65rem",
                    fontSize: "0.82rem",
                  }}
                >
                  Cerrar sesión
                </button>
                <button
                  type="submit"
                  className="button button--green"
                  disabled={saving}
                  style={{
                    padding: "0.4rem 0.65rem",
                    fontSize: "0.82rem",
                  }}
                >
                  {saving ? "Guardando..." : "Guardar"}
                </button>
              </div>
            </div>
          </form>
        )}
      </section>
      </div>

      {showDeleteModal && (
        <DeleteAccountModal
          isOpen={showDeleteModal}
          username={profile?.username || username}
          onClose={() => setShowDeleteModal(false)}
        />
      )}
    </>
  );
}
