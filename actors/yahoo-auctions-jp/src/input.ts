import { categoryIdFrom, searchUrl, type SearchQuery } from "./yahoo.js";

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  keyword?: string | null;
  category?: string | number | null;
  minPrice?: number | string | null;
  maxPrice?: number | string | null;
  maxItems?: number | string;
  includeDetails?: boolean;
  proxyConfiguration?: Record<string, unknown>;
}

export interface NormalizedInput {
  query: SearchQuery;
  /** Search page 1 URL. */
  url: string;
  maxItems: number;
  includeDetails: boolean;
  warnings: string[];
}

export const MAX_ITEMS = 5000;

export const DEFAULT_INPUT = {
  keyword: "nintendo switch",
  maxItems: 20,
  includeDetails: false,
} satisfies RawInput;

export class InputError extends Error {}

const toInt = (v: unknown, name: string): number | null => {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new InputError(`${name} must be a number.`);
  return Math.floor(n);
};

export function normalizeInput(
  raw: RawInput | null | undefined,
): NormalizedInput {
  const given = raw ?? {};
  const hasOwn =
    (typeof given.keyword === "string" && given.keyword.trim() !== "") ||
    (given.category !== undefined &&
      given.category !== null &&
      String(given.category).trim() !== "");
  const r: RawInput = hasOwn
    ? { ...DEFAULT_INPUT, keyword: null, ...given }
    : { ...DEFAULT_INPUT, ...given, keyword: DEFAULT_INPUT.keyword };
  const warnings: string[] = [];

  const keyword =
    typeof r.keyword === "string" && r.keyword.trim()
      ? r.keyword.trim().replace(/\s+/g, " ").slice(0, 200)
      : null;
  let categoryId: string | null = null;
  if (r.category !== undefined && r.category !== null && r.category !== "") {
    categoryId = categoryIdFrom(String(r.category));
    if (!categoryId)
      throw new InputError(
        `category "${String(r.category)}" is not a Yahoo! Auctions category ID or category URL (e.g. 2084315794 or https://auctions.yahoo.co.jp/category/list/2084315794/).`,
      );
  }
  if (!keyword && !categoryId)
    throw new InputError(
      'Add a keyword (e.g. "nintendo switch") or a category.',
    );

  let minPrice = toInt(r.minPrice, "minPrice");
  let maxPrice = toInt(r.maxPrice, "maxPrice");
  if (minPrice !== null && minPrice <= 0) minPrice = null;
  if (maxPrice !== null && maxPrice <= 0) maxPrice = null;
  if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) {
    warnings.push(
      `minPrice ${minPrice} is above maxPrice ${maxPrice}; swapped them.`,
    );
    [minPrice, maxPrice] = [maxPrice, minPrice];
  }

  let maxItems = toInt(r.maxItems, "maxItems") ?? DEFAULT_INPUT.maxItems;
  if (maxItems < 1 || maxItems > MAX_ITEMS) {
    const clamped = Math.min(MAX_ITEMS, Math.max(1, maxItems));
    warnings.push(
      `maxItems ${maxItems} is out of range (1-${MAX_ITEMS}); using ${clamped}.`,
    );
    maxItems = clamped;
  }
  const query = { keyword, categoryId, minPrice, maxPrice };
  return {
    query,
    url: searchUrl(query),
    maxItems,
    includeDetails: r.includeDetails === true,
    warnings,
  };
}
