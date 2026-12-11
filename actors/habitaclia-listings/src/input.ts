import {
  citySlug,
  provinceSlug,
  searchUrl,
  type Operation,
} from "./habitaclia.js";

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  operation?: string | null;
  province?: string | null;
  city?: (string | null)[] | string | null;
  maxItems?: number | string;
  proxyConfiguration?: Record<string, unknown>;
}

export interface SearchPlan {
  /** Page 1 URL. */
  url: string;
  province: string;
  city: string;
}

export interface NormalizedInput {
  operation: Operation;
  searches: SearchPlan[];
  maxItems: number;
  warnings: string[];
}

export const MAX_ITEMS = 10_000;
export const MAX_SEARCHES = 50;

export const DEFAULT_INPUT = {
  operation: "buy",
  province: "barcelona",
  city: "barcelona",
  maxItems: 20,
} satisfies RawInput;

export class InputError extends Error {}

const list = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\n;,]/) : [])
    .map((x) => (typeof x === "string" ? x.trim() : ""))
    .filter(Boolean);

function operation(v: unknown): Operation {
  const s = String(v ?? "buy")
    .trim()
    .toLowerCase();
  if (["buy", "sale", "comprar", "venta", "sell"].includes(s)) return "buy";
  if (["rent", "alquiler", "alquilar", "lloguer"].includes(s)) return "rent";
  throw new InputError(`operation "${String(v)}" must be buy or rent.`);
}

export function normalizeInput(
  raw: RawInput | null | undefined,
): NormalizedInput {
  const given = raw ?? {};
  const hasOwn = !!String(given.province ?? "").trim();
  const r: RawInput = hasOwn
    ? { ...DEFAULT_INPUT, ...given }
    : {
        ...DEFAULT_INPUT,
        ...given,
        province: DEFAULT_INPUT.province,
        city: list(given.city).length ? given.city : DEFAULT_INPUT.city,
      };
  const op = operation(r.operation);
  const province = provinceSlug(String(r.province ?? ""));
  if (!province)
    throw new InputError('Add a province, e.g. province: "barcelona".');
  const warnings: string[] = [];
  const cities = list(r.city);
  if (!cities.length)
    throw new InputError(
      'Add a city (or comarca) in the province, e.g. city: "barcelona".',
    );
  const searches: SearchPlan[] = [];
  for (const c of cities) {
    const city = citySlug(c, province);
    if (!city) {
      warnings.push(`Skipped city "${c}".`);
      continue;
    }
    const url = searchUrl(op, province, city);
    if (!searches.some((s) => s.url === url))
      searches.push({ url, province, city });
  }
  if (!searches.length)
    throw new InputError([...warnings, "No valid city."].join(" "));
  if (searches.length > MAX_SEARCHES) {
    warnings.push(
      `At most ${MAX_SEARCHES} cities per run; using the first ${MAX_SEARCHES}.`,
    );
    searches.length = MAX_SEARCHES;
  }
  let maxItems = DEFAULT_INPUT.maxItems;
  if (r.maxItems !== undefined && r.maxItems !== null && r.maxItems !== "") {
    const n = Math.floor(Number(r.maxItems));
    if (!Number.isFinite(n)) throw new InputError("maxItems must be a number.");
    if (n > 0) maxItems = n;
  }
  if (maxItems > MAX_ITEMS) {
    warnings.push(
      `maxItems ${maxItems} is above ${MAX_ITEMS}; using ${MAX_ITEMS}.`,
    );
    maxItems = MAX_ITEMS;
  }
  return { operation: op, searches, maxItems, warnings };
}
