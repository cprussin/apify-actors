import { locationCode } from "./ft.js";

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  locations?: (string | null)[] | string;
  titleContains?: (string | null)[] | string;
  maxItems?: number | string;
  includeDetails?: boolean;
  proxyConfiguration?: Record<string, unknown>;
}

export interface NormalizedInput {
  /** France Travail location codes, e.g. 75D, 11R. */
  locations: string[];
  titleContains: string[];
  maxItems: number;
  includeDetails: boolean;
  warnings: string[];
}

export const MAX_ITEMS = 10_000;
export const MAX_LOCATIONS = 120;

export const DEFAULT_INPUT = {
  locations: ["75"],
  maxItems: 20,
  includeDetails: true,
} satisfies RawInput;

export class InputError extends Error {}

const list = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\n;,]/) : [])
    .map((x) => (typeof x === "string" ? x.trim() : ""))
    .filter(Boolean);

export function normalizeInput(
  raw: RawInput | null | undefined,
): NormalizedInput {
  const given = raw ?? {};
  const r: RawInput = list(given.locations).length
    ? { ...DEFAULT_INPUT, ...given }
    : { ...DEFAULT_INPUT, ...given, locations: DEFAULT_INPUT.locations };
  const warnings: string[] = [];
  const locations: string[] = [];
  for (const l of list(r.locations)) {
    const code = locationCode(l);
    if (!code) {
      warnings.push(
        `Skipped location "${l}": use a department code (75, 2A, 971) or a region code with R (11R).`,
      );
      continue;
    }
    if (!locations.includes(code)) locations.push(code);
  }
  if (!locations.length)
    throw new InputError(
      [...warnings, 'Add at least one location, e.g. locations: ["75"].'].join(
        " ",
      ),
    );
  if (locations.length > MAX_LOCATIONS) {
    warnings.push(
      `At most ${MAX_LOCATIONS} locations per run; using the first ${MAX_LOCATIONS}.`,
    );
    locations.length = MAX_LOCATIONS;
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
  return {
    locations,
    titleContains: list(r.titleContains),
    maxItems,
    includeDetails: r.includeDetails !== false,
    warnings,
  };
}
