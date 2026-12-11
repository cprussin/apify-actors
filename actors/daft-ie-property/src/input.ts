import { areaSlug, parseStartUrl, searchUrl, type Section } from "./daft.js";

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  areas?: (string | null)[] | string;
  searchType?: string | null;
  startUrls?: (string | { url?: string } | null)[];
  minPrice?: number | string | null;
  maxPrice?: number | string | null;
  minBeds?: number | string | null;
  maxBeds?: number | string | null;
  maxItems?: number | string;
  includeDetails?: boolean;
  proxyConfiguration?: Record<string, unknown>;
}

export interface SearchPlan {
  /** Page 1 URL (filters included). */
  url: string;
  section: Section;
}

export interface NormalizedInput {
  searches: SearchPlan[];
  listingUrls: { url: string; id: string }[];
  maxItems: number;
  includeDetails: boolean;
  warnings: string[];
}

export const MAX_ITEMS = 10_000;
export const MAX_SEARCHES = 100;

export const DEFAULT_INPUT = {
  areas: ["dublin"],
  searchType: "sale",
  maxItems: 20,
  includeDetails: false,
} satisfies RawInput;

export class InputError extends Error {}

const toInt = (v: unknown, name: string): number | null => {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new InputError(`${name} must be a number.`);
  const i = Math.floor(n);
  return i > 0 ? i : null;
};

const list = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\n;]/) : [])
    .map((x) => (typeof x === "string" ? x.trim() : ""))
    .filter(Boolean);

function section(v: unknown): Section {
  const s = String(v ?? "sale")
    .trim()
    .toLowerCase();
  if (["sale", "buy", "for-sale", "property-for-sale"].includes(s))
    return "sale";
  if (
    ["rent", "to-rent", "for-rent", "letting", "property-for-rent"].includes(s)
  )
    return "rent";
  throw new InputError(`searchType "${String(v)}" must be sale or rent.`);
}

export function normalizeInput(
  raw: RawInput | null | undefined,
): NormalizedInput {
  const given = raw ?? {};
  const startUrls = list(
    (Array.isArray(given.startUrls) ? given.startUrls : []).map((u) =>
      typeof u === "string" ? u : (u?.url ?? ""),
    ),
  );
  const hasOwn = list(given.areas).length > 0 || startUrls.length > 0;
  const r: RawInput = hasOwn
    ? { ...DEFAULT_INPUT, areas: [], ...given }
    : { ...DEFAULT_INPUT, ...given, areas: DEFAULT_INPUT.areas };
  const sec = section(r.searchType);
  const warnings: string[] = [];
  let minPrice = toInt(r.minPrice, "minPrice");
  let maxPrice = toInt(r.maxPrice, "maxPrice");
  if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) {
    warnings.push("minPrice is above maxPrice; swapped them.");
    [minPrice, maxPrice] = [maxPrice, minPrice];
  }
  let minBeds = toInt(r.minBeds, "minBeds");
  let maxBeds = toInt(r.maxBeds, "maxBeds");
  if (minBeds !== null && maxBeds !== null && minBeds > maxBeds) {
    warnings.push("minBeds is above maxBeds; swapped them.");
    [minBeds, maxBeds] = [maxBeds, minBeds];
  }

  const searches: SearchPlan[] = [];
  const listingUrls: { url: string; id: string }[] = [];
  const seen = new Set<string>();
  const addUrl = (u: string, where: string) => {
    const p = parseStartUrl(u);
    if (!p) {
      warnings.push(
        `Skipped ${where} "${u}": not a Daft.ie search page (https://www.daft.ie/property-for-sale/dublin) or listing page (https://www.daft.ie/for-sale/<address>/<id>).`,
      );
      return;
    }
    if (seen.has(p.url)) return;
    seen.add(p.url);
    if (p.kind === "listing") listingUrls.push({ url: p.url, id: p.id });
    else searches.push({ url: p.url, section: p.section });
  };
  for (const u of startUrls) addUrl(u, "start URL");
  for (const a of list(r.areas)) {
    if (/daft\.ie/i.test(a)) {
      addUrl(a, "area");
      continue;
    }
    const area = areaSlug(a);
    if (!area) {
      warnings.push(`Skipped area "${a}": not an area slug.`);
      continue;
    }
    const url = searchUrl({
      section: sec,
      area,
      minPrice,
      maxPrice,
      minBeds,
      maxBeds,
    });
    if (seen.has(url)) continue;
    seen.add(url);
    searches.push({ url, section: sec });
  }
  if (!searches.length && !listingUrls.length)
    throw new InputError(
      [...warnings, 'Add at least one area, e.g. areas: ["dublin"].'].join(" "),
    );
  if (searches.length > MAX_SEARCHES) {
    warnings.push(
      `At most ${MAX_SEARCHES} searches per run; using the first ${MAX_SEARCHES}.`,
    );
    searches.length = MAX_SEARCHES;
  }
  let maxItems = toInt(r.maxItems, "maxItems") ?? DEFAULT_INPUT.maxItems;
  if (maxItems > MAX_ITEMS) {
    warnings.push(
      `maxItems ${maxItems} is above ${MAX_ITEMS}; using ${MAX_ITEMS}.`,
    );
    maxItems = MAX_ITEMS;
  }
  return {
    searches,
    listingUrls,
    maxItems,
    includeDetails: r.includeDetails === true,
    warnings,
  };
}
