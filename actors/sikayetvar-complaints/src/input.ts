import { MAX_PAGES, PAGE_SIZE } from "./parse.js";

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  brands?: string[];
  maxComplaintsPerBrand?: number;
  mode?: string;
  sinceDate?: string;
  includeDetails?: boolean;
}

export type Mode = "history" | "newSince";

export interface NormalizedInput {
  /** Brand slugs, deduplicated. */
  brands: string[];
  maxComplaintsPerBrand: number;
  mode: Mode;
  /** newSince: only complaints published at or after this instant. */
  since: Date | null;
  includeDetails: boolean;
}

export const DEFAULT_INPUT = {
  brands: ["turkcell"],
  maxComplaintsPerBrand: 20,
  mode: "history",
  includeDetails: true,
} satisfies RawInput;

export const MAX_PER_BRAND = PAGE_SIZE * MAX_PAGES;
export const MAX_BRANDS = 200;
const DAY_MS = 86_400_000;

export class InputError extends Error {}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,99}$/;
/** First path segments that are site sections, not brands. */
const RESERVED = new Set([
  "sikayet",
  "sikayetler",
  "uye",
  "member",
  "liste",
  "tum-markalar",
  "payment",
  "pay",
  "webview",
  "other",
  "misc",
  "health",
  "en",
  "de",
  "ru",
  "es",
]);

/**
 * Accepts a brand slug ("turkcell") or any sikayetvar.com URL of the brand
 * ("https://www.sikayetvar.com/turkcell?page=2",
 * "https://www.sikayetvar.com/turkcell/some-complaint") and returns the slug.
 */
export function parseBrand(value: string): string {
  const raw = value.trim();
  if (!raw) throw new InputError("Empty brand.");
  let slug = raw;
  if (/sikayetvar\.com/i.test(raw) || raw.includes("/")) {
    let u: URL;
    try {
      u = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
    } catch {
      throw new InputError(`"${value}" is not a Şikayetvar brand or URL.`);
    }
    if (!/(^|\.)sikayetvar\.com$/i.test(u.hostname))
      throw new InputError(`"${value}" is not a sikayetvar.com URL.`);
    slug = u.pathname.split("/").filter(Boolean)[0] ?? "";
  }
  slug = slug.toLowerCase();
  if (!SLUG_RE.test(slug) || RESERVED.has(slug))
    throw new InputError(
      `"${value}" is not a Şikayetvar brand. Use the brand's slug from its page URL, e.g. "turkcell" for https://www.sikayetvar.com/turkcell.`,
    );
  return slug;
}

/** YYYY-MM-DD (start of that day, Turkey time) or a full ISO date-time. */
export function parseSince(value: string): Date {
  const s = value.trim();
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s)
    ? new Date(`${s}T00:00:00+03:00`)
    : new Date(s);
  if (!/^\d{4}-\d{2}-\d{2}/.test(s) || Number.isNaN(d.getTime()))
    throw new InputError(
      `sinceDate "${value}" is not a date. Use YYYY-MM-DD or an ISO date-time.`,
    );
  return d;
}

export function normalizeInput(
  raw: RawInput | null | undefined,
  now: Date = new Date(),
): NormalizedInput {
  const r = { ...DEFAULT_INPUT, ...(raw ?? {}) };
  const list = Array.isArray(r.brands) ? r.brands : [];
  const brands = [
    ...new Set(list.filter((b) => typeof b === "string").map(parseBrand)),
  ];
  if (!brands.length) throw new InputError("Add at least one brand.");
  if (brands.length > MAX_BRANDS)
    throw new InputError(`At most ${MAX_BRANDS} brands per run.`);
  const max = Number(r.maxComplaintsPerBrand);
  if (!Number.isInteger(max) || max < 1 || max > MAX_PER_BRAND)
    throw new InputError(
      `maxComplaintsPerBrand must be 1–${MAX_PER_BRAND} (Şikayetvar lists 200 pages of 24 per brand).`,
    );
  if (r.mode !== "history" && r.mode !== "newSince")
    throw new InputError(`mode must be "history" or "newSince".`);
  let since: Date | null = null;
  if (r.mode === "newSince")
    since = r.sinceDate?.trim()
      ? parseSince(r.sinceDate)
      : new Date(now.getTime() - DAY_MS);
  return {
    brands,
    maxComplaintsPerBrand: max,
    mode: r.mode,
    since,
    includeDetails: r.includeDetails !== false,
  };
}
