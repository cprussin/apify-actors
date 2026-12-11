import { COUNTRY_ALPHA3, parseVenueUrl, type VenueRef } from "./wolt.js";

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  country?: string | null;
  city?: string | null;
  venueTypes?: string | null;
  venueUrls?: (string | { url?: string } | null)[];
  includeMenu?: boolean;
  maxVenues?: number | string;
  maxMenuItemsPerVenue?: number | string;
  proxyConfiguration?: Record<string, unknown>;
}

export interface NormalizedInput {
  /** Wolt country code (ISO alpha-3, lowercase), or null with only URLs. */
  country: string | null;
  /** City slug as in wolt.com/en/fin/<city>, or null with only URLs. */
  city: string | null;
  kinds: ("restaurant" | "venue")[];
  venueRefs: VenueRef[];
  includeMenu: boolean;
  maxVenues: number;
  /** 0 = whole menu. */
  maxMenuItemsPerVenue: number;
  warnings: string[];
}

export const MAX_VENUES = 5000;

export const DEFAULT_INPUT = {
  country: "fin",
  city: "helsinki",
  venueTypes: "restaurant",
  includeMenu: true,
  maxVenues: 10,
  maxMenuItemsPerVenue: 0,
} satisfies RawInput;

export class InputError extends Error {}

const toInt = (v: unknown, name: string, def: number): number => {
  if (v === undefined || v === null || v === "") return def;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new InputError(`${name} must be a number.`);
  return Math.floor(n);
};

/** "Helsinki" -> "helsinki", "Tel Aviv" -> "tel-aviv". */
export const citySlug = (s: string): string =>
  s
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

export function normalizeInput(
  raw: RawInput | null | undefined,
): NormalizedInput {
  const given = raw ?? {};
  const urls = (Array.isArray(given.venueUrls) ? given.venueUrls : [])
    .map((u) => (typeof u === "string" ? u : (u?.url ?? "")).trim())
    .filter(Boolean);
  const own = !!(given.city || given.country || urls.length);
  const r: RawInput = own
    ? { ...DEFAULT_INPUT, country: null, city: null, ...given }
    : { ...DEFAULT_INPUT, ...given };
  const warnings: string[] = [];

  const venueRefs: VenueRef[] = [];
  for (const u of urls) {
    const ref = parseVenueUrl(u);
    if (!ref) {
      warnings.push(
        `Skipped venue URL "${u}": use a page like https://wolt.com/en/fin/helsinki/restaurant/<venue>.`,
      );
      continue;
    }
    if (!venueRefs.some((v) => v.kind === ref.kind && v.slug === ref.slug))
      venueRefs.push(ref);
  }

  let country: string | null = null;
  let city: string | null = null;
  if (r.city || r.country) {
    const c = String(r.country ?? "")
      .trim()
      .toLowerCase();
    country = c.length === 2 ? (COUNTRY_ALPHA3[c] ?? null) : c || null;
    if (!country || !/^[a-z]{3}$/.test(country))
      throw new InputError(
        `country "${r.country ?? ""}" must be a Wolt country code like fin, swe, deu, isr, kaz (or fi, se, de, il, kz).`,
      );
    city = citySlug(String(r.city ?? ""));
    if (!city) throw new InputError('Add a city, e.g. city: "helsinki".');
  }
  if (!city && !venueRefs.length)
    throw new InputError(
      [
        ...warnings,
        'Add a country and city (e.g. country: "fin", city: "helsinki") or venue URLs.',
      ].join(" "),
    );

  const t = String(r.venueTypes ?? "restaurant").toLowerCase();
  const kinds: ("restaurant" | "venue")[] =
    t === "all"
      ? ["restaurant", "venue"]
      : t === "venue" || t === "stores" || t === "store"
        ? ["venue"]
        : ["restaurant"];

  let maxVenues = toInt(r.maxVenues, "maxVenues", DEFAULT_INPUT.maxVenues);
  if (maxVenues < 1 || maxVenues > MAX_VENUES) {
    const c = Math.min(MAX_VENUES, Math.max(1, maxVenues));
    warnings.push(
      `maxVenues ${maxVenues} is out of range (1-${MAX_VENUES}); using ${c}.`,
    );
    maxVenues = c;
  }
  const maxMenu = Math.max(
    0,
    toInt(r.maxMenuItemsPerVenue, "maxMenuItemsPerVenue", 0),
  );
  return {
    country,
    city,
    kinds,
    venueRefs,
    includeMenu: r.includeMenu !== false,
    maxVenues,
    maxMenuItemsPerVenue: maxMenu,
    warnings,
  };
}
