import { ACT_KEYS, fold } from "./borme.js";

export type Mode = "daily" | "sinceLastRun" | "company";

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  mode?: string | null;
  dateFrom?: string | null;
  dateTo?: string | null;
  companyNames?: (string | null)[] | string | null;
  actTypes?: (string | null)[] | string | null;
  cnaePrefixes?: (string | number | null)[] | string | null;
  provinces?: (string | null)[] | string | null;
  minCapital?: number | string | null;
  stateKey?: string | null;
  maxItems?: number | string | null;
}

export interface NormalizedInput {
  mode: Mode;
  /** Days to read, YYYY-MM-DD ascending; null = latest published BORME. */
  dates: string[] | null;
  /** Normalized company-name queries (company mode). */
  companyNames: string[];
  actTypes: string[];
  cnaePrefixes: string[];
  /** Normalized province queries. */
  provinces: string[];
  minCapital: number | null;
  stateKey: string;
  maxItems: number;
  warnings: string[];
}

export const MAX_ITEMS = 100_000;
export const MAX_DAYS = 92;
export const COMPANY_DEFAULT_DAYS = 7;
export const DEFAULT_INPUT = { maxItems: 1000 } satisfies RawInput;

export class InputError extends Error {}

const list = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\n;,]+/) : [])
    .map((x) =>
      typeof x === "string" ? x.trim() : typeof x === "number" ? String(x) : "",
    )
    .filter(Boolean);

/** Upper case, accents folded, punctuation collapsed, for name matching. */
export function normName(s: string): string {
  return fold(s)
    .toUpperCase()
    .replace(/[^A-Z0-9Ñ]+/g, " ")
    .trim();
}

/** Company name without legal-form suffixes, for name queries. */
export function coreName(s: string): string {
  return normName(s)
    .replace(/\bEN LIQUIDACION$/, "")
    .replace(
      /\b(SOCIEDAD (DE RESPONSABILIDAD )?LIMITADA|SOCIEDAD ANONIMA)( (UNIPERSONAL|PROFESIONAL|LABORAL))?$/,
      "",
    )
    .replace(/\b(S ?L ?U|S ?A ?U|S ?L ?P|S ?L ?L|S ?L|S ?A)$/, "")
    .trim();
}

/** YYYY-MM-DD (a date-time keeps its date part); null when invalid. */
export function normalizeDate(v: string): string | null {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})(?:[T ].*)?$/.exec(v.trim());
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso)
    return null;
  return iso;
}

export const addDays = (date: string, n: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000)
    .toISOString()
    .slice(0, 10);

/** Inclusive list of days from `from` to `to`. */
export function dayRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** BORME is published Monday to Friday. */
export const isWeekday = (date: string): boolean => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d !== 0 && d !== 6;
};

/** Today in Madrid, YYYY-MM-DD. */
export function madridToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Madrid",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function normalizeInput(
  raw: RawInput | null | undefined,
  today: string = madridToday(),
): NormalizedInput {
  const r = raw ?? {};
  const warnings: string[] = [];

  const modeRaw = (r.mode ?? "daily").toString().trim() || "daily";
  if (!["daily", "sinceLastRun", "company"].includes(modeRaw))
    throw new InputError(
      `mode "${modeRaw}" is not one of daily, sinceLastRun, company.`,
    );
  const mode = modeRaw as Mode;

  const date = (v: unknown, name: string): string | undefined => {
    const s = typeof v === "string" ? v.trim() : "";
    if (!s) return undefined;
    const d = normalizeDate(s);
    if (!d)
      throw new InputError(`${name} "${s}" is not a date: use YYYY-MM-DD.`);
    return d;
  };
  let from = date(r.dateFrom, "dateFrom");
  let to = date(r.dateTo, "dateTo");
  let dates: string[] | null = null;
  if (mode === "sinceLastRun") {
    if (from || to)
      warnings.push(
        "dateFrom/dateTo are ignored in sinceLastRun mode (the saved state decides).",
      );
  } else {
    if (to && !from) throw new InputError("Set dateFrom as well as dateTo.");
    if (!from && mode === "company") {
      from = addDays(today, -(COMPANY_DEFAULT_DAYS - 1));
      to = today;
    }
    if (from) {
      to ??= from > today ? from : today;
      if (to < from)
        throw new InputError(`dateTo ${to} is before dateFrom ${from}.`);
      const all = dayRange(from, to);
      if (all.length > MAX_DAYS)
        throw new InputError(
          `Date range is ${all.length} days; use at most ${MAX_DAYS} per run.`,
        );
      dates = all.filter(isWeekday);
      if (!dates.length)
        throw new InputError(
          `${from}..${to} has no weekdays: BORME is published Monday to Friday.`,
        );
    }
  }

  const companyNames = [
    ...new Set(list(r.companyNames).map(coreName).filter(Boolean)),
  ];
  if (mode === "company" && !companyNames.length)
    throw new InputError(
      'Company mode needs companyNames, e.g. ["TELEFONICA"].',
    );
  if (mode !== "company" && companyNames.length)
    warnings.push("companyNames is only used in company mode; ignored.");

  const actTypes: string[] = [];
  for (const a of list(r.actTypes)) {
    const k = ACT_KEYS.find((x) => x.toLowerCase() === a.toLowerCase());
    if (!k) warnings.push(`Unknown act type "${a}" ignored.`);
    else if (!actTypes.includes(k)) actTypes.push(k);
  }

  const cnaePrefixes: string[] = [];
  for (const c of list(r.cnaePrefixes)) {
    const d = c.replace(/\D/g, "");
    if (!d || d.length > 4) warnings.push(`CNAE prefix "${c}" ignored.`);
    else if (!cnaePrefixes.includes(d)) cnaePrefixes.push(d);
  }

  const provinces = [...new Set(list(r.provinces).map(normName))].filter(
    Boolean,
  );

  let minCapital: number | null = null;
  if (
    r.minCapital !== undefined &&
    r.minCapital !== null &&
    r.minCapital !== ""
  ) {
    const n = Number(r.minCapital);
    if (!Number.isFinite(n) || n < 0)
      throw new InputError("minCapital must be a number of euros ≥ 0.");
    if (n > 0) minCapital = n;
  }

  const stateKey =
    (r.stateKey ?? "")
      .toString()
      .trim()
      .replace(/[^A-Za-z0-9_-]/g, "-") || "default";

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
    mode,
    dates,
    companyNames,
    actTypes,
    cnaePrefixes,
    provinces,
    minCapital,
    stateKey,
    maxItems,
    warnings,
  };
}
