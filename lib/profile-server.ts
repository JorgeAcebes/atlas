import * as React from "react";
import { getSupabaseServerClient } from "./supabase-server";
import type {
  Ascent,
  ExperienceRecord,
  HiddenItem,
  InitialTrackerData,
  SummitPhoto,
} from "@/components/tracker/types";

export type { InitialTrackerData };

export type ServerProfile = {
  id: string;
  username: string;
  avatar_url: string | null;
  is_public: boolean;
  share_photos?: boolean | null;
  share_notes?: boolean | null;
  enable_peaks?: boolean;
  enable_countries?: boolean;
  enable_experiences?: boolean;
  is_test?: boolean | null;
};

const cacheRequest: <T extends (...args: any[]) => any>(fn: T) => T =
  typeof (React as any).cache === "function"
    ? (React as any).cache
    : (fn) => fn;

export const getServerProfileByUsername = cacheRequest(
  async (
    username: string
  ): Promise<{ profile: ServerProfile | null; error: boolean }> => {
    const supabase = getSupabaseServerClient();
    if (!supabase) return { profile: null, error: false };

    let decodedUsername = username;
    try {
      decodedUsername = decodeURIComponent(username);
    } catch {
      decodedUsername = username;
    }
    const cleanUsername = decodedUsername.trim();
    if (!cleanUsername) return { profile: null, error: false };
    const escapedLike = cleanUsername.replace(/[\\%_]/g, (ch) => `\\${ch}`);

    try {
      const { data, error } = await supabase
        .from("profiles")
        .select(
          "id, username, avatar_url, is_public, share_photos, share_notes, enable_peaks, enable_countries, enable_experiences, is_test"
        )
        .ilike("username", escapedLike)
        .maybeSingle();

      if (error) return { profile: null, error: true };
      return { profile: (data as ServerProfile | null) ?? null, error: false };
    } catch {
      return { profile: null, error: true };
    }
  }
);

export const getServerInitialProfileData = cacheRequest(
  async (
    username: string
  ): Promise<{
    profile: ServerProfile | null;
    trackerData: InitialTrackerData | null;
  }> => {
    const supabase = getSupabaseServerClient();
    if (!supabase) return { profile: null, trackerData: null };

    const { profile, error } = await getServerProfileByUsername(username);
    if (error || !profile || profile.is_test) {
      return { profile: null, trackerData: null };
    }

    const publicShell: ServerProfile = {
      id: profile.id,
      username: profile.username,
      avatar_url: profile.avatar_url,
      is_public: profile.is_public,
      enable_peaks: profile.enable_peaks,
      enable_countries: profile.enable_countries,
      enable_experiences: profile.enable_experiences,
      share_photos: profile.share_photos,
      share_notes: profile.share_notes,
    };

    // Strict privacy: never query or serialize tracker records for private profiles on SSR
    if (profile.is_public === false) {
      return { profile: publicShell, trackerData: null };
    }

    const canSharePhotos = profile.share_photos !== false;
    const canShareNotes = profile.share_notes !== false;

    try {
      const [
        ascentRes,
        photoRes,
        expRes,
        customExpRes,
        customCatRes,
        hiddenRes,
      ] = await Promise.all([
        supabase
          .from("ascents")
          .select(
            "id, summit_id, achieved_on, end_date, trip_group_id, notes, is_wishlist, link, link_name, link_2, link_name_2"
          )
          .eq("user_id", profile.id)
          .eq("is_wishlist", false)
          .order("achieved_on", { ascending: false }),
        canSharePhotos
          ? supabase
              .from("summit_photos")
              .select("id, summit_id, public_url, taken_on, caption, created_at, storage_path, shot_at")
              .eq("user_id", profile.id)
              .order("taken_on", { ascending: false })
              .order("created_at", { ascending: true })
          : Promise.resolve({ data: [], error: null }),
        supabase
          .from("experience_records")
          .select("*")
          .eq("user_id", profile.id)
          .eq("is_wishlist", false),
        supabase.from("custom_experiences").select("*").eq("user_id", profile.id),
        supabase.from("custom_experience_categories").select("*").eq("user_id", profile.id),
        supabase.from("hidden_items").select("*").eq("user_id", profile.id),
      ]);

      const rawAscents = (ascentRes.data as Ascent[]) || [];
      const sanitizedAscents: Ascent[] = canShareNotes
        ? rawAscents
        : rawAscents.map((item) => ({ ...item, notes: null }));

      const rawExpRecords = (expRes.data as ExperienceRecord[]) || [];
      const sanitizedExpRecords: ExperienceRecord[] = canShareNotes
        ? rawExpRecords
        : rawExpRecords.map((item) => ({ ...item, notes: undefined }));

      const trackerData: InitialTrackerData = {
        userId: profile.id,
        ascents: sanitizedAscents,
        photos: canSharePhotos ? ((photoRes.data as SummitPhoto[]) || []) : [],
        experienceRecords: sanitizedExpRecords,
        customExperiences: customExpRes.data || [],
        customCategories: customCatRes.data || [],
        hiddenItems: (hiddenRes.data as HiddenItem[]) || [],
      };

      return { profile: publicShell, trackerData };
    } catch {
      return { profile: publicShell, trackerData: null };
    }
  }
);
