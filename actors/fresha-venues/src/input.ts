import { slugify, venueSlug } from "./fresha.js";

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  countryCode?: string | null;
  cityFilter?: string | null;
  venueUrls?: (string | { url?: string } | null)[] | string | null;
  maxItems?: number | string;
  proxyConfiguration?: Record<string, unknown>;
}

export interface NormalizedInput {
  /** Lowercase ISO code, or null with venue URLs only. */
  countryCode: string | null;
  /** City slug ("london"), matched against venue URLs and addresses. */
  city: string | null;
  venueSlugs: string[];
  maxItems: number;
  warnings: string[];
}

export const MAX_ITEMS = 10_000;

export const DEFAULT_INPUT = { maxItems: 20 } satisfies RawInput;

/** The input form's prefill, used when the input names nothing to scrape. */
export const EXAMPLE_INPUT = { countryCode: "gb", city: "London" };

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

export function normalizeInput(
  raw: RawInput | null | undefined,
): NormalizedInput {
  const r: RawInput = { ...DEFAULT_INPUT, ...(raw ?? {}) };
  const warnings: string[] = [];
  let cc = String(r.countryCode ?? "")
    .trim()
    .toLowerCase();
  // Fresha's sitemaps use ISO codes; "uk" is the common slip for gb.
  if (cc === "uk") cc = "gb";
  // Nothing to search (e.g. an API or agent call with {}): run the example
  // search from the input form instead of failing.
  if (!cc && !list(r.venueUrls).length) {
    cc = EXAMPLE_INPUT.countryCode;
    if (!String(r.cityFilter ?? "").trim()) r.cityFilter = EXAMPLE_INPUT.city;
    warnings.push(
      `No countryCode or venue URLs given; using the example search (${cc}, ${String(r.cityFilter)}).`,
    );
  }
  if (cc && !/^[a-z]{2}$/.test(cc))
    throw new InputError(
      `countryCode "${r.countryCode}" must be a 2-letter ISO code such as gb, us, au, ae or de.`,
    );
  const venueSlugs: string[] = [];
  for (const u of list(r.venueUrls)) {
    const s = venueSlug(u);
    if (s) {
      if (!venueSlugs.includes(s)) venueSlugs.push(s);
    } else
      warnings.push(
        `Skipped "${u}": not a Fresha venue page like https://www.fresha.com/a/the-floating-spa-birmingham-23-24-hall-street-sn4l8c7f.`,
      );
  }
  if (!cc && !venueSlugs.length)
    throw new InputError(
      [...warnings, "Set countryCode (e.g. gb) or give venue URLs."].join(" "),
    );
  const city = slugify(String(r.cityFilter ?? "")) || null;
  if (city && !cc)
    warnings.push("cityFilter applies only with countryCode; ignored.");

  const n = Number(r.maxItems ?? DEFAULT_INPUT.maxItems);
  if (!Number.isFinite(n)) throw new InputError("maxItems must be a number.");
  let maxItems = Math.floor(n);
  if (maxItems < 1 || maxItems > MAX_ITEMS) {
    const clamped = Math.min(MAX_ITEMS, Math.max(1, maxItems));
    warnings.push(
      `maxItems ${maxItems} is out of range (1-${MAX_ITEMS}); using ${clamped}.`,
    );
    maxItems = clamped;
  }
  return {
    countryCode: cc || null,
    city: cc ? city : null,
    venueSlugs,
    maxItems,
    warnings,
  };
}
