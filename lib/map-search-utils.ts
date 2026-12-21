export type SearchItem = {
  id: string;
  name: string;
  nameLocal?: string;
  keywords?: string;
  type: "peak" | "country" | "region";
  bounds?: any;
  getBounds?: () => any;
  coordinates?: [number, number];
};

export type RankedSearchResult = {
  item: SearchItem;
  matchedByKeywordOnly: boolean;
};

function normalizeSearchText(str: string): string {
  return str.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

export function rankMapSearchItems(
  items: SearchItem[],
  query: string,
  limit = 8
): RankedSearchResult[] {
  const trimmed = query.trim();
  if (!trimmed || trimmed.length < 2) return [];

  const queryNorm = normalizeSearchText(trimmed);
  const tokens = trimmed.split(/\s+/).map(normalizeSearchText).filter(Boolean);
  if (tokens.length === 0) return [];

  const ranked: Array<{ result: RankedSearchResult; tier: number }> = [];

  for (const item of items) {
    const nameNorm = normalizeSearchText(item.name);
    const nameLocalNorm = normalizeSearchText(item.nameLocal || "");
    const keywordsNorm = normalizeSearchText(item.keywords || "");

    const matchesAll = tokens.every(
      (t) => nameNorm.includes(t) || nameLocalNorm.includes(t) || keywordsNorm.includes(t)
    );
    if (!matchesAll) continue;

    const matchesName = tokens.every(
      (t) => nameNorm.includes(t) || nameLocalNorm.includes(t)
    );
    const startsWithName =
      matchesName && (nameNorm.startsWith(queryNorm) || nameLocalNorm.startsWith(queryNorm));

    const tier = startsWithName ? 0 : matchesName ? 1 : 2;
    ranked.push({
      result: { item, matchedByKeywordOnly: !matchesName },
      tier,
    });
  }

  ranked.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    return a.result.item.name.localeCompare(b.result.item.name, "es");
  });

  return ranked.slice(0, limit).map((entry) => entry.result);
}
