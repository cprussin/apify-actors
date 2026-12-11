import {
  agencyCountries,
  AGENCY_CODES,
  COUNTRIES,
  INDICATOR_KEYS,
  type Agency,
  type Country,
} from "./indicators.js";
import { addDays, validDate } from "./time.js";

export type Mode = "calendar" | "changes";
export type OutputFormat = "dataset" | "datasetAndIcs";

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  mode?: string | null;
  countries?: (string | null)[] | string | null;
  agencies?: (string | null)[] | string | null;
  indicators?: (string | null)[] | string | null;
  includeOtherReleases?: boolean | null;
  dateFrom?: string | null;
  dateTo?: string | null;
  outputFormat?: string | null;
  stateKey?: string | null;
  maxItems?: number | string | null;
}

export interface NormalizedInput {
  mode: Mode;
  countries: Country[];
  agencies: Agency[];
  indicators: string[];
  includeOtherReleases: boolean;
  /** Inclusive window of local release dates. */
  dateFrom: string;
  dateTo: string;
  outputFormat: OutputFormat;
  stateKey: string;
  maxItems: number;
  warnings: string[];
}

export const DEFAULT_DAYS = 30;
export const MAX_DAYS = 400;
export const MAX_ITEMS = 20_000;
export const DEFAULT_MAX_ITEMS = 1000;

export class InputError extends Error {}

const list = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\n;,]+/) : [])
    .map((x) => (typeof x === "string" ? x.trim() : ""))
    .filter(Boolean);

const COUNTRY_ALIASES: Record<string, Country> = {
  UK: "GB",
  USA: "US",
  CAN: "CA",
  AUS: "AU",
  EZ: "EA",
  EUROZONE: "EA",
  EA20: "EA",
  EA21: "EA",
  EU27: "EU",
};

export function normalizeInput(
  raw: RawInput | null | undefined,
  today: string,
): NormalizedInput {
  const r = raw ?? {};
  const warnings: string[] = [];

  const mode = ((r.mode ?? "calendar").toString().trim() || "calendar") as Mode;
  if (mode !== "calendar" && mode !== "changes")
    throw new InputError(`mode "${mode}" is not one of calendar, changes.`);

  const countries: Country[] = [];
  for (const c of list(r.countries)) {
    const u = c.toUpperCase();
    const k = (COUNTRY_ALIASES[u] ?? u) as Country;
    if (!COUNTRIES.includes(k))
      warnings.push(`Unknown country "${c}" ignored.`);
    else if (!countries.includes(k)) countries.push(k);
  }

  const agencies: Agency[] = [];
  for (const a of list(r.agencies)) {
    const k = AGENCY_CODES.find((x) => x === a.toUpperCase());
    if (!k) warnings.push(`Unknown agency "${a}" ignored.`);
    else if (!agencies.includes(k)) agencies.push(k);
  }
  if (countries.length && agencies.length) {
    const off = agencies.filter(
      (a) => !agencyCountries(a).some((c) => countries.includes(c)),
    );
    if (off.length)
      warnings.push(
        `Agencies ${off.join(", ")} are outside the selected countries; nothing from them will match.`,
      );
  }

  const indicators: string[] = [];
  for (const i of list(r.indicators)) {
    const k = i.toLowerCase();
    if (!INDICATOR_KEYS.includes(k))
      warnings.push(`Unknown indicator "${i}" ignored.`);
    else if (!indicators.includes(k)) indicators.push(k);
  }
  if (list(r.indicators).length && !indicators.length)
    throw new InputError(
      `No known indicator in "indicators". Known keys: ${INDICATOR_KEYS.join(", ")}.`,
    );

  if (
    countries.includes("EU") &&
    !countries.includes("EA") &&
    (indicators.length || r.includeOtherReleases !== true)
  )
    warnings.push(
      "Eurostat euro indicators (HICP, GDP, unemployment...) are listed under EA; EU rows are the other Eurostat releases, output only with Include other releases.",
    );

  const date = (v: unknown, name: string): string | undefined => {
    const s = typeof v === "string" ? v.trim() : "";
    if (!s) return undefined;
    const m = /^(\d{4}-\d{2}-\d{2})(?:[T ].*)?$/.exec(s);
    if (!m || !validDate(m[1]!))
      throw new InputError(`${name} "${s}" is not a date: use YYYY-MM-DD.`);
    return m[1]!;
  };
  const dateFrom = date(r.dateFrom, "dateFrom") ?? today;
  const dateTo = date(r.dateTo, "dateTo") ?? addDays(dateFrom, DEFAULT_DAYS);
  if (dateTo < dateFrom)
    throw new InputError(`dateTo ${dateTo} is before dateFrom ${dateFrom}.`);
  if (Date.parse(dateTo) - Date.parse(dateFrom) > MAX_DAYS * 86_400_000)
    throw new InputError(`The date window is limited to ${MAX_DAYS} days.`);
  if (mode === "changes" && dateFrom < today)
    warnings.push(
      "Changes mode compares upcoming releases; past dates in the window are ignored.",
    );

  const of = (r.outputFormat ?? "dataset").toString().trim() || "dataset";
  if (of !== "dataset" && of !== "datasetAndIcs")
    throw new InputError(
      `outputFormat "${of}" is not one of dataset, datasetAndIcs.`,
    );

  const stateKey =
    (r.stateKey ?? "")
      .toString()
      .trim()
      .replace(/[^A-Za-z0-9_-]/g, "-") || "default";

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

  return {
    mode,
    countries,
    agencies,
    indicators,
    includeOtherReleases: r.includeOtherReleases === true,
    dateFrom,
    dateTo,
    outputFormat: of,
    stateKey,
    maxItems,
    warnings,
  };
}
