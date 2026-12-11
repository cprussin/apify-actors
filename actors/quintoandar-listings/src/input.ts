import {
  locationSlug,
  parseStartUrl,
  type Business,
  type StartUrl,
} from "./quintoandar.js";

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  locations?: (string | null)[] | string;
  startUrls?: (string | { url?: string } | null)[];
  businessType?: string | null;
  includeNeighbourhoods?: boolean;
  minPrice?: number | string | null;
  maxPrice?: number | string | null;
  minBedrooms?: number | string | null;
  maxItems?: number | string;
  includeDetails?: boolean;
  proxyConfiguration?: Record<string, unknown>;
}

export interface SearchPlan {
  business: Business;
  location: string;
}

export interface NormalizedInput {
  business: Business;
  searches: SearchPlan[];
  listings: { id: string; business: Business }[];
  includeNeighbourhoods: boolean;
  minPrice: number | null;
  maxPrice: number | null;
  minBedrooms: number | null;
  maxItems: number;
  includeDetails: boolean;
  warnings: string[];
}

export const MAX_ITEMS = 10_000;
export const MAX_SEARCHES = 100;

export const DEFAULT_INPUT = {
  locations: ["sao-paulo-sp-brasil"],
  businessType: "rent",
  maxItems: 20,
  includeDetails: true,
  includeNeighbourhoods: true,
} satisfies RawInput;

export class InputError extends Error {}

const toInt = (v: unknown, name: string): number | null => {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new InputError(`${name} must be a number.`);
  return Math.floor(n);
};

const list = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\n;]/) : [])
    .map((x) => (typeof x === "string" ? x.trim() : ""))
    .filter(Boolean);

function business(v: unknown): Business {
  const s = String(v ?? "rent")
    .trim()
    .toLowerCase();
  if (["rent", "alugar", "aluguel", "rental"].includes(s)) return "rent";
  if (["buy", "comprar", "sale", "venda", "compra"].includes(s)) return "buy";
  throw new InputError(`businessType "${String(v)}" must be rent or buy.`);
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
  const hasOwn = list(given.locations).length > 0 || startUrls.length > 0;
  const r: RawInput = hasOwn
    ? { ...DEFAULT_INPUT, locations: [], ...given }
    : { ...DEFAULT_INPUT, ...given, locations: DEFAULT_INPUT.locations };
  const biz = business(r.businessType);
  const warnings: string[] = [];
  const searches: SearchPlan[] = [];
  const listings: { id: string; business: Business }[] = [];
  const seen = new Set<string>();
  const add = (s: StartUrl) => {
    if (s.kind === "listing") {
      const key = `l:${s.id}`;
      if (seen.has(key)) return;
      seen.add(key);
      listings.push({ id: s.id, business: s.business ?? biz });
    } else {
      const key = `s:${s.business}:${s.location}`;
      if (seen.has(key)) return;
      seen.add(key);
      searches.push({ business: s.business, location: s.location });
    }
  };

  for (const u of startUrls) {
    const p = parseStartUrl(u);
    if (p) add(p);
    else
      warnings.push(
        `Skipped start URL "${u}": not a QuintoAndar search page (https://www.quintoandar.com.br/alugar/imovel/<location>) or listing page (https://www.quintoandar.com.br/imovel/<id>).`,
      );
  }
  for (const l of list(r.locations)) {
    if (/quintoandar\.com\.br/i.test(l)) {
      const p = parseStartUrl(l);
      if (p) add(p);
      else warnings.push(`Skipped location "${l}": not a QuintoAndar URL.`);
      continue;
    }
    const slug = locationSlug(l);
    if (!slug) {
      warnings.push(`Skipped location "${l}": not a location slug.`);
      continue;
    }
    add({ kind: "search", business: biz, location: slug });
  }
  if (!searches.length && !listings.length)
    throw new InputError(
      [
        ...warnings,
        'Add at least one location, e.g. locations: ["sao-paulo-sp-brasil"].',
      ].join(" "),
    );
  if (searches.length > MAX_SEARCHES) {
    warnings.push(
      `At most ${MAX_SEARCHES} locations per run; using the first ${MAX_SEARCHES}.`,
    );
    searches.length = MAX_SEARCHES;
  }

  let minPrice = toInt(r.minPrice, "minPrice");
  let maxPrice = toInt(r.maxPrice, "maxPrice");
  if (minPrice !== null && minPrice <= 0) minPrice = null;
  if (maxPrice !== null && maxPrice <= 0) maxPrice = null;
  if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) {
    warnings.push(`minPrice is above maxPrice; swapped them.`);
    [minPrice, maxPrice] = [maxPrice, minPrice];
  }
  let minBedrooms = toInt(r.minBedrooms, "minBedrooms");
  if (minBedrooms !== null && minBedrooms <= 0) minBedrooms = null;

  let maxItems = toInt(r.maxItems, "maxItems") ?? DEFAULT_INPUT.maxItems;
  if (maxItems < 1 || maxItems > MAX_ITEMS) {
    const clamped = Math.min(MAX_ITEMS, Math.max(1, maxItems));
    warnings.push(
      `maxItems ${maxItems} is out of range (1-${MAX_ITEMS}); using ${clamped}.`,
    );
    maxItems = clamped;
  }
  return {
    business: biz,
    searches,
    listings,
    includeNeighbourhoods: r.includeNeighbourhoods !== false,
    minPrice,
    maxPrice,
    minBedrooms,
    maxItems,
    includeDetails: r.includeDetails !== false,
    warnings,
  };
}
