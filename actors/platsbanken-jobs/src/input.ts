import {
  CONCEPT_ID,
  municipalityId,
  occupationFieldId,
  regionId,
} from "./taxonomy.js";

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  query?: string | null;
  municipalities?: (string | null)[] | string | null;
  regions?: (string | null)[] | string | null;
  occupationFields?: (string | null)[] | string | null;
  publishedAfter?: string | null;
  maxItems?: number | string | null;
  includeDescription?: boolean | null;
}

export interface NormalizedInput {
  query: string;
  /** Taxonomy concept IDs. */
  municipalities: string[];
  regions: string[];
  occupationFields: string[];
  /** YYYY-MM-DDTHH:MM:SS, inclusive. */
  publishedAfter?: string;
  maxItems: number;
  includeDescription: boolean;
  warnings: string[];
}

export const MAX_ITEMS = 50_000;

export const DEFAULT_INPUT = {
  maxItems: 100,
  includeDescription: false,
} satisfies RawInput;

export class InputError extends Error {}

const list = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\n;,]/) : [])
    .map((x) => (typeof x === "string" ? x.trim() : ""))
    .filter(Boolean);

function resolveAll(
  values: string[],
  resolve: (v: string) => string | null,
  kind: string,
  warnings: string[],
): string[] {
  const out: string[] = [];
  for (const v of values) {
    const id = resolve(v) ?? (CONCEPT_ID.test(v) ? v : null);
    if (!id) {
      warnings.push(`Skipped unknown ${kind} "${v}".`);
      continue;
    }
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

/**
 * Normalize a date or date-time to the API's YYYY-MM-DDTHH:MM:SS. Plain
 * dates mean midnight; offsets/Z are dropped (the API uses Swedish time).
 */
export function normalizeDate(v: string): string | null {
  const m =
    /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(
      v.trim(),
    );
  if (!m) return null;
  const d = new Date(`${m[1]}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== m[1])
    return null;
  return `${m[1]}T${m[2] ?? "00"}:${m[3] ?? "00"}:${m[4] ?? "00"}`;
}

export function normalizeInput(
  raw: RawInput | null | undefined,
): NormalizedInput {
  const r = raw ?? {};
  const warnings: string[] = [];
  const municipalities = resolveAll(
    list(r.municipalities),
    municipalityId,
    "municipality",
    warnings,
  );
  const regions = resolveAll(list(r.regions), regionId, "region", warnings);
  const occupationFields = resolveAll(
    list(r.occupationFields),
    occupationFieldId,
    "occupation field",
    warnings,
  );
  const given =
    list(r.municipalities).length +
    list(r.regions).length +
    list(r.occupationFields).length;
  const resolved =
    municipalities.length + regions.length + occupationFields.length;
  if (given && !resolved)
    throw new InputError(
      `${warnings.join(" ")} Use names (Göteborg, Skåne län, Data/IT), codes (1480, 12) or taxonomy concept IDs.`,
    );

  let publishedAfter: string | undefined;
  const pa = typeof r.publishedAfter === "string" ? r.publishedAfter : "";
  if (pa.trim()) {
    const d = normalizeDate(pa);
    if (!d)
      throw new InputError(
        `publishedAfter "${pa}" is not a date: use YYYY-MM-DD or YYYY-MM-DDTHH:MM:SS.`,
      );
    publishedAfter = d;
  }

  let maxItems: number = DEFAULT_INPUT.maxItems;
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
  return {
    query: typeof r.query === "string" ? r.query.trim() : "",
    municipalities,
    regions,
    occupationFields,
    ...(publishedAfter ? { publishedAfter } : {}),
    maxItems,
    includeDescription: r.includeDescription === true,
    warnings,
  };
}
