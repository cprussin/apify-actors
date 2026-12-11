import { STATE_CODES, type StateCode } from "./adapters/index.js";
import type { SearchFilters } from "./adapters/types.js";

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  states?: string[];
  licenseStatus?: string;
  licenseTypes?: string[];
  cities?: string[];
  zipCodes?: string[];
  issuedAfter?: string;
  maxItems?: number;
  includeRaw?: boolean;
}

export interface NormalizedInput extends SearchFilters {
  states: StateCode[];
  maxItems: number;
  includeRaw: boolean;
}

export const DEFAULT_MAX_ITEMS = 100;
export const MAX_ITEMS_CAP = 100_000;

export class InputError extends Error {}

const cleanList = (values: unknown, name: string): string[] => {
  if (values === undefined || values === null) return [];
  if (typeof values === "string") values = values.split(",");
  if (!Array.isArray(values)) throw new InputError(`${name} must be an array.`);
  const out = new Set<string>();
  for (const v of values) {
    if (typeof v !== "string" && typeof v !== "number") continue;
    const s = String(v).trim().replace(/\s+/g, " ").toUpperCase();
    if (s) out.add(s);
  }
  return [...out];
};

export function normalizeInput(
  raw: RawInput | null | undefined,
): NormalizedInput {
  const r: RawInput = raw ?? {};

  const states = cleanList(r.states, "states");
  for (const s of states) {
    if (!(STATE_CODES as readonly string[]).includes(s)) {
      throw new InputError(
        `Unsupported state "${s}". Supported: ${STATE_CODES.join(", ")}.`,
      );
    }
  }

  const status = (r.licenseStatus ?? "active").toString().toLowerCase();
  if (status !== "active" && status !== "all") {
    throw new InputError(`licenseStatus must be "active" or "all".`);
  }

  const zipCodes = cleanList(r.zipCodes, "zipCodes");
  for (const z of zipCodes) {
    if (!/^\d{3,5}$/.test(z)) {
      throw new InputError(
        `ZIP code "${z}" must be 3 to 5 digits (a prefix is allowed).`,
      );
    }
  }

  let issuedAfter: string | undefined;
  if (r.issuedAfter !== undefined && r.issuedAfter !== null) {
    const s = String(r.issuedAfter).trim().slice(0, 10);
    if (s) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) {
        throw new InputError(
          "issuedAfter must be a date in YYYY-MM-DD format.",
        );
      }
      issuedAfter = s;
    }
  }

  const max = Math.floor(Number(r.maxItems ?? DEFAULT_MAX_ITEMS));
  if (!Number.isFinite(max) || max < 1) {
    throw new InputError("maxItems must be a number >= 1.");
  }

  return {
    states: (states.length ? states : [...STATE_CODES]) as StateCode[],
    activeOnly: status === "active",
    licenseTypes: cleanList(r.licenseTypes, "licenseTypes"),
    cities: cleanList(r.cities, "cities"),
    zipCodes,
    issuedAfter,
    maxItems: Math.min(max, MAX_ITEMS_CAP),
    includeRaw: r.includeRaw === true,
  };
}
