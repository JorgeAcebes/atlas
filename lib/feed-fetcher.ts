import { predefinedCategories } from "@/data/experiences";
import { isUnknownDate } from "@/lib/date-utils";
import { sortPhotosByTime } from "@/lib/image-utils";
import { compareFeedRecords } from "@/lib/feed-sort";
import { getFeedPhotoWidth } from "@/lib/network-quality";
import { getPhotoDisplayUrl } from "@/lib/photo-client";
import { supabase } from "@/lib/supabase";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const predefinedExpIndex = new Map<string, { title: string; subTitleById: Map<string, string> }>();
for (const cat of predefinedCategories) {
  for (const exp of cat.experiences) {
    const subTitleById = new Map<string, string>();
    if (exp.subItems) {
      for (const s of exp.subItems) {
        subTitleById.set(s.id, s.name);
      }
    }
    predefinedExpIndex.set(exp.id, { title: exp.name, subTitleById });
  }
}

export interface FetchFeedResult {
  items: any[];
  error: string | null;
  preloadUrls: string[];
}

export async function fetchCombinedFeed(
  limit = 200,
  options?: { userIds?: string[] }
): Promise<FetchFeedResult> {
  if (!supabase) {
    return { items: [], error: null, preloadUrls: [] };
  }

  const filterUserIds = Array.isArray(options?.userIds)
    ? Array.from(new Set(options.userIds.filter(Boolean)))
    : [];

  let ascQuery = supabase
    .from("ascents")
    .select(
      "id, user_id, summit_id, trip_group_id, created_at, achieved_on, end_date, notes, link, link_name, link_2, link_name_2, profiles!ascents_user_id_profiles_fkey(username, avatar_url, is_public, is_test, share_notes)"
    )
    .eq("is_wishlist", false)
    .or("summit_id.not.ilike.country-%,achieved_on.gt.1900-01-01");

  let expQuery = supabase
    .from("experience_records")
    .select(
      "id, user_id, experience_id, sub_item_id, trip_group_id, created_at, achieved_on, notes, link, link_name, link_2, link_name_2, location_name, profiles!experience_records_user_id_profiles_fkey(username, avatar_url, is_public, is_test, share_notes)"
    )
    .eq("is_wishlist", false);

  if (filterUserIds.length > 0) {
    ascQuery = ascQuery.in("user_id", filterUserIds);
    expQuery = expQuery.in("user_id", filterUserIds);
  }

  // Parallel base queries (eliminates sequential waterfall)
  const [ascRes, expRes, sessionRes] = await Promise.all([
    ascQuery.order("created_at", { ascending: false }).limit(limit),
    expQuery.order("created_at", { ascending: false }).limit(limit),
    typeof supabase.auth?.getSession === "function"
      ? supabase.auth.getSession().catch(() => ({ data: { session: null } }))
      : Promise.resolve({ data: { session: null } }),
  ]);
  const viewerId = sessionRes?.data?.session?.user?.id || null;

  const fetchError = ascRes.error?.message || expRes.error?.message || null;
  if (fetchError) {
    return { items: [], error: fetchError, preloadUrls: [] };
  }

  const ascents = (ascRes.data || []).filter((a: any) => {
    if (!a.profiles) return false;
    if (a.profiles?.is_test) return false;
    const summitIdLower = (a.summit_id || "").toLowerCase();
    if (summitIdLower.startsWith("region-")) return false;
    if (!a.achieved_on || isUnknownDate(a.achieved_on)) return false;
    return true;
  });

  const expRecords = (expRes.data || []).filter((e: any) => {
    if (!e.profiles) return false;
    if (e.profiles?.is_test) return false;
    if (!e.achieved_on || isUnknownDate(e.achieved_on)) return false;
    return true;
  });

  const combinedBase = [
    ...ascents.map((a: any) => ({
      ...a,
      notes: a.profiles?.share_notes === false && a.user_id !== viewerId ? null : a.notes,
      type: "ascent",
      record_date: a.achieved_on,
    })),
    ...expRecords.map((e: any) => ({
      ...e,
      notes: e.profiles?.share_notes === false && e.user_id !== viewerId ? null : e.notes,
      type: "experience",
      record_date: e.achieved_on,
    })),
  ]
    .filter((item) => item.record_date && !isNaN(new Date(item.record_date).getTime()))
    .sort(compareFeedRecords)
    .slice(0, limit);

  const customExpIds = Array.from(
    new Set(
      combinedBase
        .filter(
          (item) =>
            item.type === "experience" && item.experience_id && UUID_REGEX.test(item.experience_id)
        )
        .map((item) => item.experience_id as string)
    )
  );

  const tripGroupIds = Array.from(
    new Set(combinedBase.map((item) => item.trip_group_id).filter(Boolean) as string[])
  );

  const pairSet = new Set<string>();
  for (const item of combinedBase) {
    const baseId = item.summit_id || item.experience_id;
    if (!item.user_id || !baseId) continue;
    if (item.sub_item_id) {
      pairSet.add(`${item.user_id}|${baseId}::${item.sub_item_id}`);
    }
    pairSet.add(`${item.user_id}|${baseId}`);
  }
  const pairs = Array.from(pairSet).map((p) => {
    const [user_id, summit_id] = p.split("|");
    return { user_id, summit_id };
  });

  // Parallel enrichment queries (custom experiences + companions + photos)
  const [customExpRes, companionsRes, uniquePhotos] = await Promise.all([
    customExpIds.length > 0
      ? supabase.from("custom_experiences").select("id, name, sub_items").in("id", customExpIds)
      : Promise.resolve({ data: null }),
    tripGroupIds.length > 0
      ? supabase
          .from("record_companions")
          .select(
            `
            trip_group_id,
            status,
            inviter_id,
            companion_id,
            item_id,
            sub_item_id,
            start_date,
            end_date,
            created_at,
            updated_at,
            companion_profile:profiles!record_companions_companion_id_fkey(id, username, avatar_url, is_public, is_test),
            inviter_profile:profiles!record_companions_inviter_id_fkey(id, username, avatar_url, is_public, is_test)
          `
          )
          .in("trip_group_id", tripGroupIds)
          .eq("status", "accepted")
          .then(
            (res) => res,
            () => ({ data: null })
          )
      : Promise.resolve({ data: null }),
    fetchFeedPhotos(pairs),
  ]);

  const customExperiences: Record<string, string> = {};
  const customSubItemNames: Record<string, Record<string, string>> = {};
  if (customExpRes?.data) {
    for (const ce of customExpRes.data as any[]) {
      customExperiences[ce.id] = ce.name;
      if (Array.isArray(ce.sub_items) && ce.sub_items.length > 0) {
        const subMap: Record<string, string> = {};
        for (const sub of ce.sub_items) {
          if (sub?.id && sub?.name) {
            subMap[String(sub.id)] = String(sub.name);
          }
        }
        customSubItemNames[ce.id] = subMap;
      }
    }
  }

  const companionsByTripGroup: Record<string, any[]> = {};
  const canonicalTripGroupMap = new Map<string, string>();
  const tripGroupOrderMeta = new Map<
    string,
    { inviterId: string | null; joinedAtByUserId: Map<string, string> }
  >();

  if (companionsRes?.data) {
    const tripKeyToCanonicalGid = new Map<string, string>();
    const rowsByCanonicalGid = new Map<string, any[]>();

    for (const row of companionsRes.data as any[]) {
      const participants = [row.inviter_id, row.companion_id].sort().join(":");
      const tripKey = `${row.item_id || ""}:${row.sub_item_id || ""}:${row.start_date || ""}:${participants}`;
      if (!tripKeyToCanonicalGid.has(tripKey)) {
        tripKeyToCanonicalGid.set(tripKey, row.trip_group_id);
      }
      const canonicalGid = tripKeyToCanonicalGid.get(tripKey)!;
      canonicalTripGroupMap.set(row.trip_group_id, canonicalGid);

      const groupRows = rowsByCanonicalGid.get(canonicalGid) || [];
      groupRows.push(row);
      rowsByCanonicalGid.set(canonicalGid, groupRows);
    }

    for (const [gid, groupRows] of rowsByCanonicalGid.entries()) {
      const sortedRows = [...groupRows].sort((a, b) => {
        const tsA = a.created_at ? new Date(a.created_at).getTime() : 0;
        const tsB = b.created_at ? new Date(b.created_at).getTime() : 0;
        return tsA - tsB;
      });

      const seenCompanions = new Set<string>();
      let inviterId: string | null = null;
      const joinedAtByUserId = new Map<string, string>();

      for (const row of sortedRows) {
        if (!inviterId && row.inviter_id && !seenCompanions.has(row.inviter_id)) {
          inviterId = row.inviter_id;
        }
        if (row.companion_id) {
          seenCompanions.add(row.companion_id);
          const acceptedTs = row.updated_at || row.created_at || null;
          if (acceptedTs && !joinedAtByUserId.has(row.companion_id)) {
            joinedAtByUserId.set(row.companion_id, acceptedTs);
          }
        }
      }

      if (!inviterId && sortedRows[0]?.inviter_id) {
        inviterId = sortedRows[0].inviter_id;
      }

      tripGroupOrderMeta.set(gid, { inviterId, joinedAtByUserId });
    }

    for (const row of companionsRes.data as any[]) {
      const gid = canonicalTripGroupMap.get(row.trip_group_id) || row.trip_group_id;
      if (!companionsByTripGroup[gid]) companionsByTripGroup[gid] = [];
      const bucket = companionsByTripGroup[gid];
      if (
        row.companion_profile &&
        !row.companion_profile.is_test &&
        !bucket.some((p) => p.id === row.companion_profile.id)
      ) {
        bucket.push(row.companion_profile);
      }
      if (
        row.inviter_profile &&
        !row.inviter_profile.is_test &&
        !bucket.some((p) => p.id === row.inviter_profile.id)
      ) {
        bucket.push(row.inviter_profile);
      }
    }
  }

  const photosMap = new Map<string, any[]>();
  const photosMapBySummit = new Map<string, any[]>();
  for (const p of uniquePhotos) {
    const key = `${p.user_id}_${p.summit_id}_${p.taken_on || ""}`;
    const list = photosMap.get(key) || [];
    list.push(p);
    photosMap.set(key, list);

    const summitKey = `${p.user_id}_${p.summit_id}`;
    const sList = photosMapBySummit.get(summitKey) || [];
    sList.push(p);
    photosMapBySummit.set(summitKey, sList);
  }

  const recordCountBySummit = new Map<string, number>();
  for (const item of combinedBase) {
    const baseId = item.summit_id || item.experience_id;
    const targetId = item.sub_item_id ? `${baseId}::${item.sub_item_id}` : baseId;
    if (targetId) {
      const targetKey = `${item.user_id}_${targetId}`;
      recordCountBySummit.set(targetKey, (recordCountBySummit.get(targetKey) || 0) + 1);
    }
    if (baseId && baseId !== targetId) {
      const baseKey = `${item.user_id}_${baseId}`;
      recordCountBySummit.set(baseKey, (recordCountBySummit.get(baseKey) || 0) + 1);
    }
  }

  const combined = combinedBase
    .map((item) => {
      let enriched = item;
      if (item.type === "experience") {
        const entry = predefinedExpIndex.get(item.experience_id);
        const title = entry
          ? entry.title
          : customExperiences[item.experience_id] || item.location_name || "Experiencia";
        const subTitle = item.sub_item_id
          ? entry
            ? entry.subTitleById.get(item.sub_item_id) || ""
            : customSubItemNames[item.experience_id]?.[item.sub_item_id] || ""
          : "";
        enriched = { ...item, experience_title: title, sub_item_title: subTitle };
      }

      if (enriched.trip_group_id && canonicalTripGroupMap.has(enriched.trip_group_id)) {
        enriched.trip_group_id = canonicalTripGroupMap.get(enriched.trip_group_id);
      }
      enriched.companions = enriched.trip_group_id
        ? companionsByTripGroup[enriched.trip_group_id] || []
        : [];

      if (enriched.trip_group_id && tripGroupOrderMeta.has(enriched.trip_group_id)) {
        const meta = tripGroupOrderMeta.get(enriched.trip_group_id)!;
        enriched.trip_is_inviter = enriched.user_id === meta.inviterId;
        enriched.trip_joined_at = meta.joinedAtByUserId.get(enriched.user_id) || null;
      }

      const baseId = enriched.summit_id || enriched.experience_id;
      const targetId = enriched.sub_item_id ? `${baseId}::${enriched.sub_item_id}` : baseId;
      const recordDate = enriched.achieved_on || "";
      const recordEndDate =
        enriched.end_date && recordDate && enriched.end_date >= recordDate
          ? enriched.end_date
          : null;

      // 1. Exact start-date photo match (targetId then baseId for non-subitem records)
      let matched =
        targetId && recordDate ? photosMap.get(`${enriched.user_id}_${targetId}_${recordDate}`) : null;
      if ((!matched || matched.length === 0) && baseId && baseId !== targetId && !enriched.sub_item_id && recordDate) {
        matched = photosMap.get(`${enriched.user_id}_${baseId}_${recordDate}`);
      }

      // 2. Date-range match for multi-day trips when record has end_date > achieved_on
      //    (always merge with day-1 exact matches so later days' photos are never dropped)
      if (recordDate && recordEndDate && recordEndDate > recordDate && targetId) {
        const candidates = photosMapBySummit.get(`${enriched.user_id}_${targetId}`) || [];
        const inRange = candidates.filter(
          (p: any) => p.taken_on && p.taken_on >= recordDate && p.taken_on <= recordEndDate
        );
        if (inRange.length > 0) {
          const mergedById = new Map<string, any>();
          for (const p of [...(matched || []), ...inRange]) {
            const key = p.id || p.storage_path || `${p.taken_on}_${p.shot_at || ""}`;
            if (!mergedById.has(key)) mergedById.set(key, p);
          }
          matched = Array.from(mergedById.values());
        }
      }

      // 3. Unscoped fallback ONLY when there is at most one visit/record on this item (prevents cross-visit photo leakage)
      if ((!matched || matched.length === 0) && targetId) {
        const targetKey = `${enriched.user_id}_${targetId}`;
        if ((recordCountBySummit.get(targetKey) || 0) <= 1) {
          matched = photosMapBySummit.get(targetKey);
        }
      }
      if ((!matched || matched.length === 0) && baseId && !enriched.sub_item_id) {
        const baseKey = `${enriched.user_id}_${baseId}`;
        if ((recordCountBySummit.get(baseKey) || 0) <= 1) {
          matched = photosMapBySummit.get(baseKey);
        }
      }

      enriched.photos = sortPhotosByTime(matched || []);
      return enriched;
    })
    .sort(compareFeedRecords);

  // Collect initial grid thumbnails + author avatars for throttled idle warmup
  const preloadSet = new Set<string>();
  for (const feedItem of combined.slice(0, 15)) {
    const avatarUrl = feedItem.profiles?.avatar_url
      ? getPhotoDisplayUrl(feedItem.profiles.avatar_url, null, { width: 160 })
      : "";
    if (avatarUrl) preloadSet.add(avatarUrl);
    if (Array.isArray(feedItem.photos)) {
      const thumbWidth = getFeedPhotoWidth(feedItem.photos.length);
      for (const photo of feedItem.photos.slice(0, 4)) {
        const url = getPhotoDisplayUrl(
          photo?.public_url,
          photo?.storage_path,
          thumbWidth ? { width: thumbWidth } : undefined
        );
        if (url) preloadSet.add(url);
        if (preloadSet.size >= 18) break;
      }
    }
    if (preloadSet.size >= 18) break;
  }

  return {
    items: combined,
    error: null,
    preloadUrls: Array.from(preloadSet),
  };
}

async function fetchFeedPhotos(pairs: Array<{ user_id: string; summit_id: string }>): Promise<any[]> {
  if (!supabase || pairs.length === 0) return [];

  const { data: rpcPhotos, error: rpcErr } = await supabase.rpc("get_feed_photos", { pairs });
  if (!rpcErr && Array.isArray(rpcPhotos)) {
    return rpcPhotos;
  }

  const BATCH_SIZE = 25;
  const batches: Array<{ user_id: string; summit_id: string }[]> = [];
  for (let i = 0; i < pairs.length; i += BATCH_SIZE) {
    batches.push(pairs.slice(i, i + BATCH_SIZE));
  }

  const responses = await Promise.all(
    batches.map((batch) => {
      const orFilter = batch
        .map((p) => `and(user_id.eq.${p.user_id},summit_id.eq.${p.summit_id})`)
        .join(",");
      return supabase!
        .from("summit_photos")
        .select("id, user_id, summit_id, public_url, taken_on, caption, created_at, storage_path, shot_at")
        .or(orFilter)
        .order("created_at", { ascending: true });
    })
  );

  const seenIds = new Set<string>();
  const uniquePhotos: any[] = [];
  for (const res of responses) {
    if (!res.data) continue;
    for (const p of res.data) {
      if (!seenIds.has(p.id)) {
        seenIds.add(p.id);
        uniquePhotos.push(p);
      }
    }
  }
  return uniquePhotos;
}
