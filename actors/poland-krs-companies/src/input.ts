import { padKrs, type Register } from "./krs.js";

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  krsNumbers?: (string | number | null)[] | string | null;
  changedFrom?: string | null;
  changedTo?: string | null;
  hourFrom?: number | string | null;
  hourTo?: number | string | null;
  newlyRegisteredOnly?: boolean | null;
  register?: string | null;
  maxItems?: number | string | null;
}

export interface NormalizedInput {
  /** 10-digit KRS numbers to look up. */
  krsNumbers: string[];
  /** Bulletin days, YYYY-MM-DD, oldest first (empty = no delta). */
  dates: string[];
  hours?: { from: number; to: number };
  newlyRegisteredOnly: boolean;
  /** Registers to try, in order. */
  registers: Register[];
  maxItems: number;
  warnings: string[];
}

export const MAX_ITEMS = 50_000;
export const MAX_DAYS = 93;

export const DEFAULT_INPUT = { maxItems: 100 } satisfies RawInput;

export class InputError extends Error {}

const list = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\s;,]+/) : [])
    .map((x) =>
      typeof x === "string" ? x.trim() : typeof x === "number" ? String(x) : "",
    )
    .filter(Boolean);

/** YYYY-MM-DD (a date-time keeps its date part); null when invalid. */
export function normalizeDate(v: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ].*)?$/.exec(v.trim());
  if (!m) return null;
  const d = new Date(`${m[1]}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== m[1])
    return null;
  return m[1]!;
}

/** Inclusive list of days from `from` to `to`. */
export function dayRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (
    let t = Date.parse(`${from}T00:00:00Z`);
    t <= Date.parse(`${to}T00:00:00Z`);
    t += 86_400_000
  )
    out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

function hour(v: unknown, name: string): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 23)
    throw new InputError(`${name} must be a whole hour from 0 to 23.`);
  return n;
}

export function normalizeInput(
  raw: RawInput | null | undefined,
  today: string = new Date().toISOString().slice(0, 10),
): NormalizedInput {
  const r = raw ?? {};
  const warnings: string[] = [];

  const krsNumbers: string[] = [];
  for (const v of list(r.krsNumbers)) {
    const k = padKrs(v);
    if (!k) warnings.push(`Skipped "${v}": not a KRS number.`);
    else if (!krsNumbers.includes(k)) krsNumbers.push(k);
  }

  const date = (v: unknown, name: string): string | undefined => {
    const s = typeof v === "string" ? v.trim() : "";
    if (!s) return undefined;
    const d = normalizeDate(s);
    if (!d)
      throw new InputError(`${name} "${s}" is not a date: use YYYY-MM-DD.`);
    return d;
  };
  const from = date(r.changedFrom, "changedFrom");
  let to = date(r.changedTo, "changedTo");
  let dates: string[] = [];
  if (to && !from)
    throw new InputError("Set changedFrom as well as changedTo.");
  if (from) {
    to ??= from > today ? from : today;
    if (to < from)
      throw new InputError(`changedTo ${to} is before changedFrom ${from}.`);
    dates = dayRange(from, to);
    if (dates.length > MAX_DAYS)
      throw new InputError(
        `Date range is ${dates.length} days; use at most ${MAX_DAYS} per run.`,
      );
  }

  const hFrom = hour(r.hourFrom, "hourFrom");
  const hTo = hour(r.hourTo, "hourTo");
  let hours: { from: number; to: number } | undefined;
  if (hFrom !== undefined || hTo !== undefined) {
    hours = { from: hFrom ?? 0, to: hTo ?? 23 };
    if (hours.to < hours.from)
      throw new InputError("hourTo must not be before hourFrom.");
    if (hours.from === 0 && hours.to === 23) hours = undefined;
  }

  if (!krsNumbers.length && !dates.length)
    throw new InputError(
      warnings.length
        ? `${warnings.join(" ")} Give KRS numbers (e.g. 0000019193) or changedFrom.`
        : "Give KRS numbers to look up, or changedFrom for the changed-companies feed.",
    );

  const reg = (r.register ?? "").toString().trim().toUpperCase();
  const registers: Register[] =
    reg === "P" ? ["P"] : reg === "S" ? ["S"] : ["P", "S"];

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
    krsNumbers,
    dates,
    ...(hours ? { hours } : {}),
    newlyRegisteredOnly: r.newlyRegisteredOnly === true && dates.length > 0,
    registers,
    maxItems,
    warnings,
  };
}
