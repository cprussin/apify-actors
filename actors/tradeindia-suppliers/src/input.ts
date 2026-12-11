import { categoryUrl, slugFromUrl, slugify } from "./tradeindia.js";

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  keywords?: (string | null)[] | string;
  categoriesPerKeyword?: number | string;
  startUrls?: (string | { url?: string } | null)[];
  maxItems?: number | string;
  proxyConfiguration?: Record<string, unknown>;
}

export interface NormalizedInput {
  /** Keywords to match against the sitemap's category slugs. */
  keywords: string[];
  categoriesPerKeyword: number;
  /** Category page URLs given directly. */
  categoryUrls: string[];
  maxItems: number;
  warnings: string[];
}

export const MAX_ITEMS = 10_000;
export const MAX_CATEGORIES_PER_KEYWORD = 100;

export const DEFAULT_INPUT = {
  keywords: ["basmati rice"],
  categoriesPerKeyword: 1,
  maxItems: 20,
} satisfies RawInput;

export class InputError extends Error {}

const list = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\n,]/) : [])
    .map((x) => (typeof x === "string" ? x.trim() : ""))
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
  const given = raw ?? {};
  const startUrls = list(
    (Array.isArray(given.startUrls) ? given.startUrls : []).map((u) =>
      typeof u === "string" ? u : (u?.url ?? ""),
    ),
  );
  const own = list(given.keywords).length > 0 || startUrls.length > 0;
  const r: RawInput = own
    ? { ...DEFAULT_INPUT, keywords: [], ...given }
    : { ...DEFAULT_INPUT, ...given };
  const warnings: string[] = [];

  const categoryUrls: string[] = [];
  for (const u of startUrls) {
    const slug = slugFromUrl(u);
    if (!slug) {
      warnings.push(
        `Skipped start URL "${u}": use a category page like https://www.tradeindia.com/manufacturers/basmati-rice.html (page 2+, search and supplier pages aren't supported).`,
      );
      continue;
    }
    const url = categoryUrl(slug);
    if (!categoryUrls.includes(url)) categoryUrls.push(url);
  }

  const keywords: string[] = [];
  for (const k of list(r.keywords)) {
    if (!slugify(k)) {
      warnings.push(`Ignored keyword "${k}": no letters or digits.`);
      continue;
    }
    if (!keywords.some((x) => slugify(x) === slugify(k))) keywords.push(k);
  }

  if (!keywords.length && !categoryUrls.length)
    throw new InputError(
      [
        ...warnings,
        'Add at least one keyword (e.g. keywords: ["basmati rice"]) or category URL.',
      ].join(" "),
    );

  let per = toInt(
    r.categoriesPerKeyword,
    "categoriesPerKeyword",
    DEFAULT_INPUT.categoriesPerKeyword,
  );
  if (per < 1 || per > MAX_CATEGORIES_PER_KEYWORD) {
    const c = Math.min(MAX_CATEGORIES_PER_KEYWORD, Math.max(1, per));
    warnings.push(
      `categoriesPerKeyword ${per} is out of range (1-${MAX_CATEGORIES_PER_KEYWORD}); using ${c}.`,
    );
    per = c;
  }
  let maxItems = toInt(r.maxItems, "maxItems", DEFAULT_INPUT.maxItems);
  if (maxItems < 1 || maxItems > MAX_ITEMS) {
    const c = Math.min(MAX_ITEMS, Math.max(1, maxItems));
    warnings.push(
      `maxItems ${maxItems} is out of range (1-${MAX_ITEMS}); using ${c}.`,
    );
    maxItems = c;
  }
  return {
    keywords,
    categoriesPerKeyword: per,
    categoryUrls,
    maxItems,
    warnings,
  };
}
