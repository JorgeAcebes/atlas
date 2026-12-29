import { predefinedCategories, type SubItem } from "@/data/experiences";

export interface CollectiveExperienceRecordRow {
  id: string;
  lat: number | null;
  lng: number | null;
  location_name: string | null;
  user_id: string;
  experience_id: string;
  sub_item_id?: string | null;
  is_wishlist?: boolean | null;
}

export interface CollectiveProfileRow {
  id: string;
  username?: string | null;
  avatar_url?: string | null;
  is_public?: boolean | null;
  is_test?: boolean | null;
}

export interface CollectiveHiddenItemRow {
  user_id: string;
  item_id: string;
  item_type: string;
}

export interface CollectiveCustomExperienceRow {
  id: string;
  user_id: string;
  name: string;
  category_id?: string | null;
  static_category_id?: string | null;
  icon_name?: string | null;
  sub_items?: SubItem[] | null;
}

export interface CollectiveCustomCategoryRow {
  id: string;
  user_id: string;
  icon_name?: string | null;
}

export interface ResolvedCollectiveExperienceMarker extends CollectiveExperienceRecordRow {
  lat: number;
  lng: number;
  profiles: CollectiveProfileRow;
  resolvedName: string;
  resolvedIconName: string;
}

interface PredefinedExperienceEntry {
  categoryId: string;
  iconName: string;
  name: string;
  subItemsById: Map<string, SubItem>;
}

const predefinedCategoryIconById = new Map<string, string>();
const predefinedExperienceById = new Map<string, PredefinedExperienceEntry>();

for (const cat of predefinedCategories) {
  predefinedCategoryIconById.set(cat.id, cat.iconName || "star");
  for (const exp of cat.experiences) {
    const subItemsById = new Map<string, SubItem>();
    if (Array.isArray(exp.subItems)) {
      for (const s of exp.subItems) {
        subItemsById.set(s.id, s);
      }
    }
    predefinedExperienceById.set(exp.id, {
      categoryId: cat.id,
      iconName: cat.iconName || "star",
      name: exp.name,
      subItemsById,
    });
  }
}

export function resolveCollectiveExperienceMarkers({
  records,
  profilesMap,
  hiddenItems = [],
  customExperiences = [],
  customCategories = [],
}: {
  records: CollectiveExperienceRecordRow[];
  profilesMap: Map<string, CollectiveProfileRow>;
  hiddenItems?: CollectiveHiddenItemRow[];
  customExperiences?: CollectiveCustomExperienceRow[];
  customCategories?: CollectiveCustomCategoryRow[];
}): ResolvedCollectiveExperienceMarker[] {
  const hiddenExperienceIdsByUser = new Map<string, Set<string>>();
  const hiddenCategoryIdsByUser = new Map<string, Set<string>>();

  for (const h of hiddenItems) {
    if (!h?.user_id || !h?.item_id) continue;
    const targetMap =
      h.item_type === "category"
        ? hiddenCategoryIdsByUser
        : h.item_type === "experience"
          ? hiddenExperienceIdsByUser
          : null;
    if (!targetMap) continue;
    let set = targetMap.get(h.user_id);
    if (!set) {
      set = new Set();
      targetMap.set(h.user_id, set);
    }
    set.add(h.item_id);
  }

  const customExpByKey = new Map<string, CollectiveCustomExperienceRow>();
  for (const ce of customExperiences) {
    if (!ce?.user_id || !ce?.id) continue;
    customExpByKey.set(`${ce.user_id}::${ce.id}`, ce);
  }

  const customCatByKey = new Map<string, CollectiveCustomCategoryRow>();
  for (const cc of customCategories) {
    if (!cc?.user_id || !cc?.id) continue;
    customCatByKey.set(`${cc.user_id}::${cc.id}`, cc);
  }

  const resolved: ResolvedCollectiveExperienceMarker[] = [];

  for (const marker of records) {
    const profile = profilesMap.get(marker.user_id);
    if (!profile) continue;
    if (marker.is_wishlist === true) continue;
    if (
      typeof marker.lat !== "number" ||
      typeof marker.lng !== "number" ||
      !Number.isFinite(marker.lat) ||
      !Number.isFinite(marker.lng)
    ) {
      continue;
    }

    const hiddenExps = hiddenExperienceIdsByUser.get(marker.user_id);
    if (hiddenExps?.has(marker.experience_id)) continue;

    const hiddenCats = hiddenCategoryIdsByUser.get(marker.user_id);
    const exp = predefinedExperienceById.get(marker.experience_id);

    let resolvedIconName = "star";
    let resolvedName = marker.location_name || "Experiencia";

    if (exp) {
      if (hiddenCats?.has(exp.categoryId)) continue;
      resolvedIconName = exp.iconName;
      const subItem = marker.sub_item_id ? exp.subItemsById.get(marker.sub_item_id) : undefined;
      resolvedName = subItem?.name || exp?.name || marker.location_name || "Experiencia";
    } else {
      const ce = customExpByKey.get(`${marker.user_id}::${marker.experience_id}`);
      if (!ce) {
        // Orphaned record whose experience was deleted/removed — never display as ghost marker.
        continue;
      }

      if (ce.static_category_id) {
        if (hiddenCats?.has(ce.static_category_id)) continue;
        resolvedIconName = predefinedCategoryIconById.get(ce.static_category_id) || "star";
      } else if (ce.category_id) {
        if (hiddenCats?.has(ce.category_id)) continue;
        const cc = customCatByKey.get(`${marker.user_id}::${ce.category_id}`);
        resolvedIconName = cc?.icon_name || ce.icon_name || "star";
      } else {
        resolvedIconName = ce.icon_name || "star";
      }

      const subItem =
        marker.sub_item_id && Array.isArray(ce.sub_items)
          ? ce.sub_items.find((s) => s.id === marker.sub_item_id)
          : undefined;
      resolvedName = subItem?.name || ce.name || marker.location_name || "Experiencia";
    }

    resolved.push({
      ...marker,
      lat: marker.lat,
      lng: marker.lng,
      profiles: profile,
      resolvedName,
      resolvedIconName,
    });
  }

  return resolved;
}
