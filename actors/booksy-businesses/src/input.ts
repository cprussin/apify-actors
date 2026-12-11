import {
  COUNTRIES,
  LOCALES,
  parseBusinessUrl,
  parseListingUrl,
  slugify,
  type BusinessUrl,
  type ListingUrl,
} from "./booksy.js";

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  country?: string | null;
  category?: string | null;
  city?: string | null;
  businessUrls?: (string | { url?: string } | null)[] | string | null;
  includeServices?: boolean;
  includeUnclaimed?: boolean;
  maxItems?: number | string;
  proxyConfiguration?: Record<string, unknown>;
}

export interface NormalizedInput {
  country: string;
  locale: string;
  /** Category slug as in Booksy URLs ("barber-shop"), or null. */
  category: string | null;
  /** City slug ("new-york-city"), or "<id>_<slug>" ("30067_new-york-city"). */
  city: string | null;
  businessUrls: BusinessUrl[];
  listingUrls: ListingUrl[];
  includeServices: boolean;
  includeUnclaimed: boolean;
  maxItems: number;
  warnings: string[];
}

export const MAX_ITEMS = 10_000;

export const DEFAULT_INPUT = {
  country: "us",
  maxItems: 20,
  includeServices: true,
  includeUnclaimed: false,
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
  const country = String(r.country ?? "us")
    .trim()
    .toLowerCase();
  const locale = LOCALES[country];
  if (!locale)
    throw new InputError(
      `country "${r.country}" is not supported. Use one of: ${COUNTRIES.join(", ")}.`,
    );

  const businessUrls: BusinessUrl[] = [];
  const listingUrls: ListingUrl[] = [];
  for (const u of list(r.businessUrls)) {
    const b = parseBusinessUrl(u);
    const l = b ? null : parseListingUrl(u);
    if (b) {
      if (!businessUrls.some((x) => x.id === b.id)) businessUrls.push(b);
    } else if (l) {
      if (!listingUrls.some((x) => x.url === l.url)) listingUrls.push(l);
    } else
      warnings.push(
        `Skipped URL "${u}": not a Booksy business page (https://booksy.com/en-us/123_name_category_456_city) or category page (https://booksy.com/en-us/s/barber-shop/30067_new-york-city).`,
      );
  }

  const category = slugify(String(r.category ?? "")) || null;
  const cityRaw = String(r.city ?? "")
    .trim()
    .toLowerCase();
  const city = /^\d+_[a-z0-9-]+$/.test(cityRaw)
    ? cityRaw
    : slugify(cityRaw) || null;

  let maxItems = toInt(r.maxItems, "maxItems", DEFAULT_INPUT.maxItems);
  if (maxItems < 1 || maxItems > MAX_ITEMS) {
    const clamped = Math.min(MAX_ITEMS, Math.max(1, maxItems));
    warnings.push(
      `maxItems ${maxItems} is out of range (1-${MAX_ITEMS}); using ${clamped}.`,
    );
    maxItems = clamped;
  }

  return {
    country,
    locale,
    category,
    city,
    businessUrls,
    listingUrls,
    includeServices: r.includeServices !== false,
    includeUnclaimed: r.includeUnclaimed === true,
    maxItems,
    warnings,
  };
}
