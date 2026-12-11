import { fold, regionCode } from "./codebooks.js";

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  regions?: (string | null)[] | string | null;
  iscoCodes?: (string | null)[] | string | null;
  keywords?: (string | null)[] | string | null;
  minSalary?: number | string | null;
  changedSince?: string | null;
  foreignerEligibleOnly?: boolean | null;
  maxItems?: number | string | null;
}

export interface NormalizedInput {
  /** Kraj codes ("19"). */
  regions: string[];
  /** CZ-ISCO code prefixes. */
  iscoCodes: string[];
  /** Folded (lowercase, no accents) keywords; any must match. */
  keywords: string[];
  /** CZK per month. */
  minSalary?: number;
  /** ISO 8601 UTC; vacancies changed at or after it. */
  changedSince?: string;
  foreignerEligibleOnly: boolean;
  maxItems: number;
  warnings: string[];
}

export const MAX_ITEMS = 50_000;
export const DEFAULT_MAX_ITEMS = 1000;

export class InputError extends Error {}

const list = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\n;,]/) : [])
    .map((x) => (typeof x === "string" ? x.trim() : ""))
    .filter(Boolean);

const UNITS: Record<string, number> = {
  h: 3_600_000,
  hour: 3_600_000,
  hours: 3_600_000,
  d: 86_400_000,
  day: 86_400_000,
  days: 86_400_000,
  w: 7 * 86_400_000,
  week: 7 * 86_400_000,
  weeks: 7 * 86_400_000,
};

/**
 * "2026-10-30", "2026-10-30T08:00", an ISO time with offset, or a relative
 * "3 days" / "12 hours" / "1w" before `now`. Plain dates and times without
 * an offset are Czech time (Europe/Prague). Returns ISO UTC or null.
 */
export function parseSince(v: string, now: Date): string | null {
  const s = v.trim().toLowerCase();
  const rel = /^(\d+(?:\.\d+)?)\s*([a-z]+)$/.exec(s);
  if (rel) {
    const unit = UNITS[rel[2]!];
    return unit
      ? new Date(now.getTime() - Number(rel[1]) * unit).toISOString()
      : null;
  }
  const m =
    /^(\d{4}-\d{2}-\d{2})(?:[t ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(z|[+-]\d{2}:?\d{2})?)?$/.exec(
      s,
    );
  if (!m) return null;
  const local = `${m[1]}T${m[2] ?? "00"}:${m[3] ?? "00"}:${m[4] ?? "00"}`;
  const check = new Date(`${m[1]}T00:00:00Z`);
  if (
    Number.isNaN(check.getTime()) ||
    check.toISOString().slice(0, 10) !== m[1]
  )
    return null;
  if (m[5]) {
    const d = new Date(local + (m[5] === "z" ? "Z" : m[5].toUpperCase()));
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return pragueToUtc(local).toISOString();
}

/** Local Europe/Prague wall time → UTC instant. */
function pragueToUtc(local: string): Date {
  const asUtc = new Date(`${local}Z`);
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Prague",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const offset = (d: Date): number => {
    const p = Object.fromEntries(
      fmt.formatToParts(d).map((x) => [x.type, x.value]),
    );
    const wall = Date.UTC(
      Number(p.year),
      Number(p.month) - 1,
      Number(p.day),
      Number(p.hour),
      Number(p.minute),
      Number(p.second),
    );
    return wall - d.getTime();
  };
  const guess = new Date(asUtc.getTime() - offset(asUtc));
  return new Date(asUtc.getTime() - offset(guess));
}

export function normalizeInput(
  raw: RawInput | null | undefined,
  now: Date = new Date(),
): NormalizedInput {
  const r = raw ?? {};
  const warnings: string[] = [];

  const regions: string[] = [];
  const givenRegions = list(r.regions);
  for (const v of givenRegions) {
    const c = regionCode(v);
    if (!c) warnings.push(`Skipped unknown region "${v}".`);
    else if (!regions.includes(c)) regions.push(c);
  }
  if (givenRegions.length && !regions.length)
    throw new InputError(
      `${warnings.join(" ")} Use region codes (19 = Praha, 116 = Jihomoravský kraj), NUTS 3 codes (CZ064) or names.`,
    );

  const iscoCodes: string[] = [];
  const givenIsco = list(r.iscoCodes);
  for (const v of givenIsco) {
    const c = v.replace(/^czisco\//i, "").replace(/\s/g, "");
    if (!/^\d{1,5}$/.test(c))
      warnings.push(`Skipped CZ-ISCO code "${v}" (use 1-5 digits).`);
    else if (!iscoCodes.includes(c)) iscoCodes.push(c);
  }
  if (givenIsco.length && !iscoCodes.length)
    throw new InputError(
      `${warnings.join(" ")} Use CZ-ISCO codes or prefixes, e.g. 5141 or 93.`,
    );

  let minSalary: number | undefined;
  if (r.minSalary !== undefined && r.minSalary !== null && r.minSalary !== "") {
    const n = Number(r.minSalary);
    if (!Number.isFinite(n))
      throw new InputError("minSalary must be a number.");
    if (n > 0) minSalary = n;
  }

  let changedSince: string | undefined;
  const cs = typeof r.changedSince === "string" ? r.changedSince : "";
  if (cs.trim()) {
    const d = parseSince(cs, now);
    if (!d)
      throw new InputError(
        `changedSince "${cs}" is not a date: use YYYY-MM-DD, YYYY-MM-DDTHH:MM or a relative time like "2 days" or "12 hours".`,
      );
    changedSince = d;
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

  return {
    regions,
    iscoCodes,
    keywords: list(r.keywords).map(fold),
    ...(minSalary !== undefined ? { minSalary } : {}),
    ...(changedSince ? { changedSince } : {}),
    foreignerEligibleOnly: r.foreignerEligibleOnly === true,
    maxItems,
    warnings,
  };
}
