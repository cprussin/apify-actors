import { createHash } from "node:crypto";

export const MODES = ["search", "newSince", "retractions"] as const;
export type Mode = (typeof MODES)[number];

/** Date field -> Crossref filter suffix (from-<x>-date / until-<x>-date). */
export const DATE_FIELDS = {
  published: "pub",
  created: "created",
  deposited: "deposit",
  indexed: "index",
} as const;
export type DateField = keyof typeof DATE_FIELDS;

export const SORTS = [
  "relevance",
  "published",
  "created",
  "deposited",
  "indexed",
  "is-referenced-by-count",
  "references-count",
] as const;

export const TYPES = [
  "journal-article",
  "book-chapter",
  "proceedings-article",
  "posted-content",
  "dataset",
  "book",
  "monograph",
  "edited-book",
  "reference-entry",
  "report",
  "dissertation",
  "peer-review",
  "component",
  "standard",
  "journal-issue",
  "other",
] as const;

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  mode?: string | null;
  query?: string | null;
  queryAuthor?: string | null;
  publisherName?: string | null;
  issns?: (string | null)[] | string | null;
  memberIds?: (string | number | null)[] | string | null;
  types?: (string | null)[] | string | null;
  funderIds?: (string | null)[] | string | null;
  fromDate?: string | null;
  untilDate?: string | null;
  dateField?: string | null;
  sort?: string | null;
  order?: string | null;
  contactEmail?: string | null;
  maxItems?: number | string | null;
}

export interface NormalizedInput {
  mode: Mode;
  query: string;
  queryAuthor: string;
  publisherName: string;
  issns: string[];
  memberIds: string[];
  types: string[];
  funderIds: string[];
  /** YYYY, YYYY-MM or YYYY-MM-DD. */
  fromDate?: string;
  untilDate?: string;
  dateField: DateField;
  sort?: (typeof SORTS)[number];
  order: "asc" | "desc";
  contactEmail?: string;
  maxItems: number;
  warnings: string[];
}

export const MAX_ITEMS = 100_000;
export const DEFAULT_MAX_ITEMS = 100;

export class InputError extends Error {}

const list = (v: unknown): string[] => [
  ...new Set(
    (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\n;,]/) : [])
      .map((x) =>
        typeof x === "string" || typeof x === "number" ? String(x).trim() : "",
      )
      .filter(Boolean),
  ),
];

/** YYYY, YYYY-MM or YYYY-MM-DD (a full ISO date-time is cut to its date). */
export function normalizeDate(v: string): string | null {
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?(?:[T ].*)?$/.exec(v.trim());
  if (!m) return null;
  const [, y, mo, d] = m;
  if (mo && (Number(mo) < 1 || Number(mo) > 12)) return null;
  if (d) {
    const iso = `${y}-${mo}-${d}`;
    const t = new Date(`${iso}T00:00:00Z`);
    if (Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== iso)
      return null;
    return iso;
  }
  return mo ? `${y}-${mo}` : y!;
}

const ISSN = /^(\d{4})-?(\d{3}[\dX])$/i;

export function normalizeInput(
  raw: RawInput | null | undefined,
): NormalizedInput {
  const r = raw ?? {};
  const warnings: string[] = [];
  const mode = (r.mode || "search") as Mode;
  if (!MODES.includes(mode))
    throw new InputError(`mode must be one of ${MODES.join(", ")}.`);

  const issns: string[] = [];
  for (const v of list(r.issns)) {
    const m = ISSN.exec(v);
    if (m) issns.push(`${m[1]}-${m[2]!.toUpperCase()}`);
    else warnings.push(`Skipped invalid ISSN "${v}".`);
  }
  const memberIds: string[] = [];
  for (const v of list(r.memberIds)) {
    if (/^\d+$/.test(v)) memberIds.push(v);
    else
      warnings.push(`Skipped invalid member ID "${v}" (use digits, e.g. 78).`);
  }
  const types: string[] = [];
  for (const v of list(r.types).map((t) => t.toLowerCase())) {
    if ((TYPES as readonly string[]).includes(v)) types.push(v);
    else warnings.push(`Skipped unknown type "${v}".`);
  }
  const funderIds: string[] = [];
  for (const v of list(r.funderIds)) {
    const id = v.replace(/^https?:\/\/(dx\.)?doi\.org\//i, "");
    if (/^10\.13039\/\S+$/.test(id)) funderIds.push(id);
    else if (/^\d+$/.test(id)) funderIds.push(`10.13039/${id}`);
    else warnings.push(`Skipped invalid funder ID "${v}".`);
  }

  const date = (name: "fromDate" | "untilDate"): string | undefined => {
    const v = typeof r[name] === "string" ? r[name].trim() : "";
    if (!v) return undefined;
    const d = normalizeDate(v);
    if (!d)
      throw new InputError(
        `${name} "${v}" is not a date: use YYYY-MM-DD, YYYY-MM or YYYY.`,
      );
    return d;
  };
  const fromDate = date("fromDate");
  const untilDate = date("untilDate");

  const defaultField: DateField = mode === "search" ? "published" : "created";
  const dateField = (r.dateField || defaultField) as DateField;
  if (!(dateField in DATE_FIELDS))
    throw new InputError(
      `dateField must be one of ${Object.keys(DATE_FIELDS).join(", ")}.`,
    );

  let sort: NormalizedInput["sort"];
  if (r.sort) {
    if (!(SORTS as readonly string[]).includes(r.sort))
      throw new InputError(`sort must be one of ${SORTS.join(", ")}.`);
    sort = r.sort as NormalizedInput["sort"];
  }
  const order = r.order === "asc" ? "asc" : "desc";

  let contactEmail: string | undefined;
  const ce = typeof r.contactEmail === "string" ? r.contactEmail.trim() : "";
  if (ce) {
    if (!/^[^\s@;()]+@[^\s@;()]+\.[^\s@;()]+$/.test(ce))
      throw new InputError(`contactEmail "${ce}" is not an email address.`);
    contactEmail = ce;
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

  const query = typeof r.query === "string" ? r.query.trim() : "";
  const queryAuthor =
    typeof r.queryAuthor === "string" ? r.queryAuthor.trim() : "";
  const publisherName =
    typeof r.publisherName === "string" ? r.publisherName.trim() : "";
  if (
    mode === "search" &&
    !query &&
    !queryAuthor &&
    !publisherName &&
    !issns.length &&
    !memberIds.length &&
    !types.length &&
    !funderIds.length &&
    !fromDate &&
    !untilDate
  )
    warnings.push(
      "No query or filter: returning works from all of Crossref (170M+).",
    );

  return {
    mode,
    query,
    queryAuthor,
    publisherName,
    issns,
    memberIds,
    types,
    funderIds,
    ...(fromDate ? { fromDate } : {}),
    ...(untilDate ? { untilDate } : {}),
    dateField,
    ...(sort ? { sort } : {}),
    order,
    ...(contactEmail ? { contactEmail } : {}),
    maxItems,
    warnings,
  };
}

/** Hash of what selects works (not dates, sort or limits): one newSince state per hash. */
export function queryHash(i: NormalizedInput): string {
  const key = {
    mode: i.mode,
    query: i.query,
    queryAuthor: i.queryAuthor,
    publisherName: i.publisherName,
    issns: [...i.issns].sort(),
    memberIds: [...i.memberIds].sort(),
    types: [...i.types].sort(),
    funderIds: [...i.funderIds].sort(),
    dateField: i.dateField,
  };
  return createHash("sha256")
    .update(JSON.stringify(key))
    .digest("hex")
    .slice(0, 16);
}
