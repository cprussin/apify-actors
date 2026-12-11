import { PERIOD_TYPES, type PeriodType } from "./facts.js";
import { METRIC_BY_KEY, SCREENER_METRICS } from "./metrics.js";
import {
  framePeriod,
  screenMetric,
  type ScreenFilter,
  type ScreenMetric,
} from "./screener.js";

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  mode?: string;
  companies?: string[];
  periodTypes?: string[];
  fromYear?: number | string;
  toYear?: number | string;
  metric?: string;
  customTag?: string;
  customUnit?: string;
  period?: string;
  minValue?: number | string;
  maxValue?: number | string;
  states?: string[];
  sortBy?: string;
  maxItems?: number;
}

export interface CompanyInput {
  mode: "company";
  companies: string[];
  periodTypes: PeriodType[];
  fromYear: number | null;
  toYear: number | null;
  maxItems: number;
}

export interface ScreenerInput extends ScreenFilter {
  mode: "screener";
  metric: ScreenMetric;
  /** Canonical frame period, e.g. CY2024 or CY2024Q4I. */
  period: string;
  maxItems: number;
}

export type NormalizedInput = (CompanyInput | ScreenerInput) & {
  warnings: string[];
};

export const DEFAULT_MAX_ITEMS = 100;
export const MAX_ITEMS_CAP = 100_000;
export const MAX_COMPANIES = 500;
const SORTS = ["valueDesc", "valueAsc", "name"] as const;
const UNITS = new Set(["USD", "USD/shares", "shares", "pure"]);

export class InputError extends Error {}

const cleanList = (values: unknown, name: string): string[] => {
  if (values === undefined || values === null) return [];
  if (!Array.isArray(values)) throw new InputError(`${name} must be a list.`);
  const out = new Set<string>();
  for (const v of values) {
    if (typeof v !== "string" && typeof v !== "number") continue;
    const s = String(v).trim();
    if (s) out.add(s);
  }
  return [...out];
};

const optionalNumber = (v: unknown, name: string): number | null => {
  if (v === undefined || v === null) return null;
  const s = String(v)
    .trim()
    .replace(/[,_\s]/g, "");
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) throw new InputError(`${name} must be a number.`);
  return n;
};

const optionalYear = (v: unknown, name: string): number | null => {
  const n = optionalNumber(v, name);
  if (n === null) return null;
  if (!Number.isInteger(n) || n < 2000 || n > 2100)
    throw new InputError(`${name} must be a year such as 2024.`);
  return n;
};

export function normalizeInput(
  raw: RawInput | null | undefined,
  now: Date = new Date(),
): NormalizedInput {
  const r: RawInput = raw ?? {};
  const warnings: string[] = [];
  const maxItemsRaw = optionalNumber(r.maxItems, "maxItems");
  const maxItems = Math.floor(maxItemsRaw ?? DEFAULT_MAX_ITEMS);
  if (maxItems < 1) throw new InputError("maxItems must be >= 1.");
  const capped = Math.min(maxItems, MAX_ITEMS_CAP);

  const mode = (r.mode ?? "company").trim() || "company";
  if (mode === "company") {
    const companies = cleanList(r.companies, "companies");
    if (!companies.length)
      throw new InputError(
        "Add at least one company (ticker such as AAPL, CIK, or company name).",
      );
    if (companies.length > MAX_COMPANIES)
      throw new InputError(`At most ${MAX_COMPANIES} companies per run.`);
    const types = cleanList(r.periodTypes, "periodTypes").map((t) =>
      t.toLowerCase(),
    );
    for (const t of types)
      if (!PERIOD_TYPES.includes(t as PeriodType))
        throw new InputError(
          `Unknown period type "${t}". Use annual, quarterly or ttm.`,
        );
    const fromYear = optionalYear(r.fromYear, "fromYear");
    const toYear = optionalYear(r.toYear, "toYear");
    if (fromYear !== null && toYear !== null && toYear < fromYear)
      throw new InputError("toYear must be on or after fromYear.");
    return {
      mode,
      companies,
      periodTypes: types.length ? (types as PeriodType[]) : ["annual"],
      fromYear,
      toYear,
      maxItems: capped,
      warnings,
    };
  }
  if (mode !== "screener")
    throw new InputError(`Unknown mode "${mode}". Use company or screener.`);

  let metric: ScreenMetric;
  const customTag = r.customTag?.trim();
  if (customTag) {
    if (!/^[A-Za-z][A-Za-z0-9]{1,200}$/.test(customTag))
      throw new InputError(
        `customTag "${customTag}" must be a us-gaap tag name such as Revenues.`,
      );
    const unit = r.customUnit?.trim() || "USD";
    if (!UNITS.has(unit) && !/^[A-Z]{3}$/.test(unit))
      throw new InputError(
        `customUnit must be USD, USD/shares, shares, pure or a currency code.`,
      );
    metric = { key: customTag, unit, tags: [customTag], taxonomy: "us-gaap" };
  } else {
    const key = r.metric?.trim() || "revenue";
    const def = METRIC_BY_KEY.get(key);
    if (!def || !SCREENER_METRICS.includes(def))
      throw new InputError(
        `Unknown screener metric "${key}". Use one of: ${SCREENER_METRICS.map((m) => m.key).join(", ")}.`,
      );
    metric = screenMetric(def);
  }
  const rawPeriod = r.period?.trim() || `CY${now.getUTCFullYear() - 1}`;
  // A custom tag's kind is unknown: an "I" suffix marks it as an instant.
  const instant = customTag
    ? /I$/i.test(rawPeriod)
    : METRIC_BY_KEY.get(metric.key)?.kind === "instant";
  const fp = framePeriod(rawPeriod, instant);
  if (!fp)
    throw new InputError(
      `period "${rawPeriod}" must look like CY2024 (calendar year), CY2024Q2 (quarter) or CY2024Q4I (instant).`,
    );
  if (fp.adjusted)
    warnings.push(
      `period ${rawPeriod} adjusted to ${fp.period} (${instant ? "balance-sheet values are point-in-time" : "duration metric"}).`,
    );

  const minValue = optionalNumber(r.minValue, "minValue");
  const maxValue = optionalNumber(r.maxValue, "maxValue");
  if (minValue !== null && maxValue !== null && maxValue < minValue)
    throw new InputError("maxValue must be >= minValue.");
  const states = cleanList(r.states, "states").map((s) => s.toUpperCase());
  for (const s of states)
    if (!/^[A-Z]{2}$/.test(s))
      throw new InputError(
        `State "${s}" must be a two-letter US state code, e.g. CA or NY.`,
      );
  const sortBy = (r.sortBy?.trim() || "valueDesc") as ScreenFilter["sortBy"];
  if (!SORTS.includes(sortBy))
    throw new InputError(`sortBy must be one of ${SORTS.join(", ")}.`);

  return {
    mode,
    metric,
    period: fp.period,
    minValue,
    maxValue,
    states,
    sortBy,
    maxItems: capped,
    warnings,
  };
}
