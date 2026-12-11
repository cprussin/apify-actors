import { parseGlovoUrl, slugify, type Place } from "./glovo.js";

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  city?: string | null;
  countryCode?: string | null;
  lang?: string | null;
  categories?: (string | null)[] | string | null;
  storeUrls?: (string | { url?: string } | null)[] | string | null;
  includeMenu?: boolean;
  includeCuisineFilters?: boolean;
  maxStores?: number | string;
  proxyConfiguration?: Record<string, unknown>;
}

/** A category to list: resolved (`category` = "comida_1") or by name. */
export interface CategoryPlan {
  place: Place;
  /** "comida_1" / "food_1", or null when it must be looked up by `name`. */
  category: string | null;
  /** Name to look up on the city page ("groceries"), when `category` is null. */
  name: string | null;
  /** Cuisine filter (`?type=`), from a category URL. */
  type: string | null;
}

export interface NormalizedInput {
  place: Place | null;
  categories: CategoryPlan[];
  /** List every category of the city (no categories and no store URLs given). */
  allCategories: boolean;
  storeUrls: { place: Place; slug: string; url: string }[];
  includeMenu: boolean;
  includeCuisineFilters: boolean;
  maxStores: number;
  warnings: string[];
}

export const MAX_STORES = 5000;
export const MAX_STORE_URLS = 5000;
export const LANGS = ["en", "es", "it", "pt", "pl", "ro", "fr", "ca", "uk"];

export const DEFAULT_INPUT = {
  city: "madrid",
  countryCode: "es",
  lang: "en",
  maxStores: 10,
  includeMenu: true,
  includeCuisineFilters: true,
} satisfies RawInput;

export class InputError extends Error {}

const list = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\n,]/) : [])
    .map((x) =>
      typeof x === "string"
        ? x.trim()
        : x && typeof x === "object" && typeof x.url === "string"
          ? x.url.trim()
          : "",
    )
    .filter(Boolean);

const toInt = (v: unknown, name: string, def: number): number => {
  if (v === undefined || v === null || v === "") return def;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new InputError(`${name} must be a number.`);
  return Math.floor(n);
};

export function normalizeInput(
  raw: RawInput | null | undefined,
): NormalizedInput {
  const r: RawInput = { ...DEFAULT_INPUT, ...(raw ?? {}) };
  const warnings: string[] = [];

  const city = slugify(String(r.city ?? ""));
  const countryCode = String(r.countryCode ?? "")
    .trim()
    .toLowerCase();
  const lang =
    String(r.lang ?? "")
      .trim()
      .toLowerCase() || "en";
  if (countryCode && !/^[a-z]{2}$/.test(countryCode))
    throw new InputError(
      `countryCode "${r.countryCode}" must be a 2-letter code such as es, it, pt, pl or ro.`,
    );
  if (!/^[a-z]{2}$/.test(lang))
    throw new InputError(
      `lang "${r.lang}" must be a 2-letter code such as en.`,
    );
  const place: Place | null =
    city && countryCode ? { lang, countryCode, city } : null;

  const categories: CategoryPlan[] = [];
  const storeUrls: NormalizedInput["storeUrls"] = [];
  const seenCat = new Set<string>();
  const seenStore = new Set<string>();
  const addStore = (p: Place, slug: string, url: string) => {
    if (seenStore.has(url)) return;
    seenStore.add(url);
    storeUrls.push({ place: p, slug, url });
  };
  const addCat = (c: CategoryPlan) => {
    const key = JSON.stringify(c);
    if (seenCat.has(key)) return;
    seenCat.add(key);
    categories.push(c);
  };

  for (const u of list(r.storeUrls)) {
    const parsed = parseGlovoUrl(u);
    if (parsed?.kind === "store")
      addStore(parsed.place, parsed.slug, parsed.url);
    else if (parsed?.kind === "category")
      addCat({
        place: parsed.place,
        category: parsed.category,
        name: null,
        type: parsed.type,
      });
    else
      warnings.push(
        `Skipped store URL "${u}": not a Glovo store page like https://glovoapp.com/es/es/madrid/stores/casa-carola-madrid.`,
      );
  }

  let allCategories = false;
  const cats = list(r.categories);
  for (const c of cats) {
    if (/glovoapp\.com/i.test(c)) {
      const parsed = parseGlovoUrl(c);
      if (parsed?.kind === "category")
        addCat({
          place: parsed.place,
          category: parsed.category,
          name: null,
          type: parsed.type,
        });
      else if (parsed?.kind === "store")
        addStore(parsed.place, parsed.slug, parsed.url);
      else if (parsed?.kind === "city") {
        warnings.push(
          `Category "${c}" is a city page; listing all its categories.`,
        );
        addCat({ place: parsed.place, category: null, name: "*", type: null });
      } else warnings.push(`Skipped category "${c}": not a Glovo URL.`);
      continue;
    }
    if (!place) {
      warnings.push(
        `Skipped category "${c}": set city and countryCode (or use a category URL).`,
      );
      continue;
    }
    const s = c.trim().toLowerCase();
    if (/^[a-z0-9-]+_\d+$/.test(s))
      addCat({ place, category: s, name: null, type: null });
    else if (/^\d+$/.test(s))
      addCat({ place, category: `c_${s}`, name: null, type: null });
    else if (slugify(s))
      addCat({ place, category: null, name: slugify(s), type: null });
    else warnings.push(`Skipped category "${c}": no letters or digits.`);
  }

  if (!categories.length && !storeUrls.length) {
    if (!place)
      throw new InputError(
        [
          ...warnings,
          "Set city and countryCode (e.g. madrid / es), or give store URLs.",
        ].join(" "),
      );
    // No categories given: every category of the city.
    allCategories = true;
    addCat({ place, category: null, name: "*", type: null });
  }

  if (storeUrls.length > MAX_STORE_URLS) {
    warnings.push(
      `At most ${MAX_STORE_URLS} store URLs per run; using the first ${MAX_STORE_URLS}.`,
    );
    storeUrls.length = MAX_STORE_URLS;
  }

  let maxStores = toInt(r.maxStores, "maxStores", DEFAULT_INPUT.maxStores);
  if (maxStores < 1 || maxStores > MAX_STORES) {
    const clamped = Math.min(MAX_STORES, Math.max(1, maxStores));
    warnings.push(
      `maxStores ${maxStores} is out of range (1-${MAX_STORES}); using ${clamped}.`,
    );
    maxStores = clamped;
  }

  return {
    place,
    categories,
    allCategories,
    storeUrls,
    includeMenu: r.includeMenu !== false,
    includeCuisineFilters: r.includeCuisineFilters !== false,
    maxStores,
    warnings,
  };
}
