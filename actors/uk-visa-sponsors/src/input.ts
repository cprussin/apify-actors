import { createHash } from "node:crypto";

export const MODES = ["search", "changes"] as const;
export type Mode = (typeof MODES)[number];
export const CHANGE_TYPES = [
  "added",
  "removed",
  "ratingChanged",
  "routesChanged",
] as const;
export type ChangeType = (typeof CHANGE_TYPES)[number];

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  mode?: string | null;
  organisationName?: string | null;
  towns?: (string | null)[] | string | null;
  counties?: (string | null)[] | string | null;
  routes?: (string | null)[] | string | null;
  ratings?: (string | null)[] | string | null;
  changeTypes?: (string | null)[] | string | null;
  maxItems?: number | string | null;
}

export interface Filters {
  /** Lower-case words that must all appear in the organisation name. */
  nameWords: string[];
  /** Lower-case exact town/city names. */
  towns: string[];
  /** Lower-case exact county names. */
  counties: string[];
  /** Lower-case route substrings. */
  routes: string[];
  /** Lower-case exact ratings. */
  ratings: string[];
}

export interface NormalizedInput {
  mode: Mode;
  filters: Filters;
  changeTypes: ChangeType[];
  maxItems: number;
  warnings: string[];
}

export const MAX_ITEMS = 200_000;
export const DEFAULT_MAX_ITEMS = 1000;
export const DEFAULT_CHANGE_TYPES: ChangeType[] = [
  "added",
  "removed",
  "ratingChanged",
];

export class InputError extends Error {}

const fold = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

const list = (v: unknown): string[] => [
  ...new Set(
    (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\n;]/) : [])
      .map((x) => (typeof x === "string" ? fold(x) : ""))
      .filter(Boolean),
  ),
];

export function normalizeInput(
  raw: RawInput | null | undefined,
): NormalizedInput {
  const r = raw ?? {};
  const warnings: string[] = [];
  const mode = (r.mode ?? "search") as Mode;
  if (!MODES.includes(mode))
    throw new InputError(`mode must be one of ${MODES.join(", ")}.`);

  const filters: Filters = {
    nameWords:
      typeof r.organisationName === "string"
        ? fold(r.organisationName).split(" ").filter(Boolean)
        : [],
    towns: list(r.towns),
    counties: list(r.counties),
    routes: list(r.routes),
    ratings: list(r.ratings),
  };

  let changeTypes = DEFAULT_CHANGE_TYPES;
  const given = list(r.changeTypes);
  if (given.length) {
    changeTypes = CHANGE_TYPES.filter((t) => given.includes(t.toLowerCase()));
    for (const g of given)
      if (!CHANGE_TYPES.some((t) => t.toLowerCase() === g))
        warnings.push(`Skipped unknown change type "${g}".`);
    if (!changeTypes.length)
      throw new InputError(
        `changeTypes must be some of ${CHANGE_TYPES.join(", ")}.`,
      );
  }

  let maxItems = DEFAULT_MAX_ITEMS;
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
  return { mode, filters, changeTypes, maxItems, warnings };
}

/** Short hash of the filters: each filter set keeps its own diff snapshot. */
export function filtersHash(f: Filters): string {
  const sorted = Object.fromEntries(
    Object.entries(f).map(([k, v]) => [k, [...v].sort()]),
  );
  return createHash("sha256")
    .update(JSON.stringify(sorted))
    .digest("hex")
    .slice(0, 16);
}
