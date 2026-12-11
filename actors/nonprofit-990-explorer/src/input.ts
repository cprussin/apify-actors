import { NTEE_GROUPS, padEin } from "./propublica.js";

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  query?: string;
  eins?: string[];
  state?: string;
  nteeCategory?: string;
  subsection?: string | number;
  includeFinancials?: boolean;
  maxFilings?: number;
  minRevenue?: number;
  maxRevenue?: number;
  maxResults?: number;
}

export interface NormalizedInput {
  query: string;
  /** 9-digit EINs. */
  eins: string[];
  state?: string;
  nteeCategory?: string;
  subsection?: number;
  includeFinancials: boolean;
  maxFilings: number;
  minRevenue?: number;
  maxRevenue?: number;
  maxResults: number;
}

export const DEFAULT_INPUT = {
  includeFinancials: true,
  maxFilings: 5,
  maxResults: 50,
} satisfies RawInput;

export const MAX_RESULTS_CAP = 10_000;

export class InputError extends Error {}

const optionalNumber = (v: unknown, name: string): number | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0)
    throw new InputError(`${name} must be a non-negative number.`);
  return n;
};

export function normalizeInput(
  raw: RawInput | null | undefined,
): NormalizedInput {
  const r: RawInput = { ...DEFAULT_INPUT, ...(raw ?? {}) };
  const query = typeof r.query === "string" ? r.query.trim() : "";

  if (r.eins !== undefined && r.eins !== null && !Array.isArray(r.eins))
    throw new InputError("eins must be a list.");
  const eins = [
    ...new Set(
      (r.eins ?? [])
        .map((e) => String(e).trim())
        .filter(Boolean)
        .map((e) => {
          const digits = e.replace(/[-\s]/g, "");
          if (!/^\d{1,9}$/.test(digits))
            throw new InputError(`"${e}" is not an EIN (e.g. 53-0196605).`);
          return padEin(digits);
        }),
    ),
  ];

  const state = r.state ? String(r.state).trim().toUpperCase() : undefined;
  if (state && !/^[A-Z]{2}$/.test(state))
    throw new InputError(`state must be a two-letter code, e.g. CA.`);

  const nteeCategory = r.nteeCategory ? String(r.nteeCategory) : undefined;
  if (nteeCategory && !(nteeCategory in NTEE_GROUPS))
    throw new InputError(
      `nteeCategory must be one of ${Object.keys(NTEE_GROUPS).join(", ")}.`,
    );

  const subsection =
    r.subsection === undefined || r.subsection === null || r.subsection === ""
      ? undefined
      : Number(r.subsection);
  if (
    subsection !== undefined &&
    (!Number.isInteger(subsection) || subsection < 2 || subsection > 92)
  )
    throw new InputError(
      "subsection must be a 501(c) number such as 3 (charities) or 4, or 92 for 4947(a)(1) trusts.",
    );

  if (
    !eins.length &&
    !query &&
    !state &&
    !nteeCategory &&
    subsection === undefined
  )
    throw new InputError(
      "Give a search query, a state or category filter, or a list of EINs.",
    );

  const minRevenue = optionalNumber(r.minRevenue, "minRevenue");
  const maxRevenue = optionalNumber(r.maxRevenue, "maxRevenue");
  if (
    minRevenue !== undefined &&
    maxRevenue !== undefined &&
    maxRevenue < minRevenue
  )
    throw new InputError("maxRevenue must be >= minRevenue.");
  const includeFinancials = r.includeFinancials !== false;
  if (
    !includeFinancials &&
    (minRevenue !== undefined || maxRevenue !== undefined)
  )
    throw new InputError("Revenue filters need includeFinancials.");

  const maxFilings = Math.floor(
    optionalNumber(r.maxFilings, "maxFilings") ?? DEFAULT_INPUT.maxFilings,
  );
  const maxResults = Math.floor(
    optionalNumber(r.maxResults, "maxResults") ?? DEFAULT_INPUT.maxResults,
  );
  if (maxResults < 1) throw new InputError("maxResults must be >= 1.");

  return {
    query,
    eins,
    state,
    nteeCategory,
    subsection,
    includeFinancials,
    maxFilings: Math.min(maxFilings, 50),
    minRevenue,
    maxRevenue,
    maxResults: Math.min(maxResults, MAX_RESULTS_CAP),
  };
}
