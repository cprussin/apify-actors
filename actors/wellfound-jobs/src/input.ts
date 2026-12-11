import { parseListingUrl, REMOTE, slugify, type Search } from "./wellfound.js";

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  roles?: (string | null)[] | string;
  locations?: (string | null)[] | string;
  startUrls?: (string | { url?: string } | null)[];
  maxJobs?: number | string;
  maxPages?: number | string;
  includeDescription?: boolean;
  onlyNew?: boolean;
  remoteOnly?: boolean;
  jobTypes?: (string | null)[] | string;
  minSalary?: number | string | null;
  keywords?: (string | null)[] | string;
  excludeKeywords?: (string | null)[] | string;
  companies?: (string | null)[] | string;
  excludeCompanies?: (string | null)[] | string;
  postedWithinDays?: number | string | null;
  companyStages?: (string | null)[] | string;
  companyBadges?: (string | null)[] | string;
  outputMode?: string | null;
  proxyConfiguration?: Record<string, unknown>;
}

export interface SearchPlan extends Search {
  /** First page to fetch (from a start URL's `?page=`). */
  startPage: number;
}

/** Result filters, applied before a job is pushed (and charged). */
export interface Filters {
  /** Only jobs with `remote: true`. */
  remoteOnly: boolean;
  /** Only these `jobType` values (slugs, e.g. "full-time"); empty = all. */
  jobTypes: string[];
  /** Only jobs whose salary (max, else min) is at least this; drops jobs without a salary. */
  minSalary: number | null;
  /** Only jobs whose title or description contains any of these (lowercase). */
  keywords: string[];
  /** Drop jobs whose title or description contains any of these (lowercase). */
  excludeKeywords: string[];
  /** Only jobs at these companies (lowercase names or slugs); empty = all. */
  companies: string[];
  /** Drop jobs at these companies (lowercase names or slugs). */
  excludeCompanies: string[];
  /** Only jobs posted in the last N days; drops jobs without a posted date. */
  postedWithinDays: number | null;
  /** Only companies at one of these stages (keys of COMPANY_STAGES); empty = all. */
  companyStages: string[];
  /** Only companies with at least one of these badges (keys of COMPANY_BADGES); empty = all. */
  companyBadges: string[];
}

/** `companyStages` values -> Wellfound's stage badge label (`companyStage`). */
export const COMPANY_STAGES: Record<string, string> = {
  early: "Early Stage",
  growth: "Growth Stage",
  scale: "Scale Stage",
  public: "Public Stage",
};

/** `companyBadges` values -> Wellfound badge labels (`companyBadges`) that match. */
export const COMPANY_BADGES: Record<string, string[]> = {
  yc: ["YC Funded"],
  "top-investors": ["Top Investors"],
  "recently-funded": ["Recently funded"],
  "growing-fast": ["Growing fast"],
  "valuation-1b": ["Valuation $1B+"],
  "valuation-500m": ["Valuation $500M+", "Valuation $1B+"],
  b2b: ["B2B"],
  b2c: ["B2C"],
};

const ALIASES: Record<string, string> = {
  "early-stage": "early",
  "growth-stage": "growth",
  "scale-stage": "scale",
  "public-stage": "public",
  "y-combinator": "yc",
  "yc-funded": "yc",
  unicorn: "valuation-1b",
};

/** Slugify a list of choices and check each is one of `allowed`. */
function choices(
  v: unknown,
  name: string,
  allowed: Record<string, unknown>,
): string[] {
  const out = list(v).map((x) => {
    const slug = slugify(x);
    const k = ALIASES[slug] ?? slug;
    if (!(k in allowed))
      throw new InputError(
        `${name}: "${x}" is not supported. Use ${Object.keys(allowed).join(", ")}.`,
      );
    return k;
  });
  return [...new Set(out)];
}

/**
 * "jobs": one item per job. "companies": one item per company with matching
 * jobs (lead lists), built from the same listing pages.
 */
export type OutputMode = "jobs" | "companies";

export const OUTPUT_MODES: OutputMode[] = ["jobs", "companies"];

export interface NormalizedInput {
  searches: SearchPlan[];
  outputMode: OutputMode;
  /** Total items (jobs, or companies in "companies" mode) across all searches. */
  maxJobs: number;
  /** Max pages per search. */
  maxPages: number;
  includeDescription: boolean;
  /** Skip jobs returned by earlier runs with the same searches (monitoring). */
  onlyNew: boolean;
  filters: Filters;
  /** Ignored parts of the input (e.g. unsupported start URLs), to log. */
  warnings: string[];
}

export const MAX_JOBS = 10_000;
export const MAX_PAGES = 100;
export const MAX_SEARCHES = 200;

export const DEFAULT_INPUT = {
  roles: ["software-engineer"],
  locations: ["san-francisco"],
  maxJobs: 20,
  maxPages: 5,
  includeDescription: true,
} satisfies RawInput;

export class InputError extends Error {}

const toInt = (v: unknown, name: string, def: number): number => {
  if (v === undefined || v === null || v === "") return def;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new InputError(`${name} must be a number.`);
  return Math.floor(n);
};

/** Optional non-negative number; empty or 0 means "off" (null). */
const optNum = (v: unknown, name: string): number | null => {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0)
    throw new InputError(`${name} must be a number of 0 or more.`);
  return n || null;
};

const list = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\n,]/) : [])
    .map((x) => (typeof x === "string" ? x.trim() : ""))
    .filter(Boolean);

const lowerList = (v: unknown): string[] => [
  ...new Set(list(v).map((k) => k.toLowerCase())),
];

/** "Acme Inc", "acme-inc" or a wellfound.com/company/... URL -> lowercase. */
export function normalizeCompany(v: string): string {
  const fromUrl = /wellfound\.com\/company\/([^/?#\s]+)/i.exec(v);
  return (fromUrl ? decodeURIComponent(fromUrl[1]!) : v).trim().toLowerCase();
}

const companyList = (v: unknown): string[] => [
  ...new Set(list(v).map(normalizeCompany).filter(Boolean)),
];

const REMOTE_ALIASES = new Set([
  "remote",
  "anywhere",
  "worldwide",
  "r",
  "work-from-home",
  "wfh",
]);

/**
 * Common names that are not Wellfound slugs (Wellfound redirects or 404s
 * them), checked live against wellfound.com.
 */
const LOCATION_ALIASES: Record<string, string> = {
  nyc: "new-york",
  "new-york-city": "new-york",
  "new-york-ny": "new-york",
  sf: "san-francisco",
  "san-francisco-ca": "san-francisco",
  "bay-area": "san-francisco-bay-area",
  "sf-bay-area": "san-francisco-bay-area",
  us: "united-states",
  usa: "united-states",
  "u-s": "united-states",
  "u-s-a": "united-states",
  "united-states-of-america": "united-states",
  uk: "united-kingdom",
  "u-k": "united-kingdom",
  "great-britain": "united-kingdom",
  bengaluru: "bangalore",
  la: "los-angeles",
  dc: "washington-dc",
  "washington-d-c": "washington-dc",
  // Kept whole (not cut at the comma like "City, Region").
  "washington-dc": "washington-dc",
};

const ROLE_ALIASES: Record<string, string> = {
  "frontend-developer": "frontend-engineer",
  "fullstack-engineer": "full-stack-engineer",
  "fullstack-developer": "full-stack-developer",
  "back-end-engineer": "backend-engineer",
  "back-end-developer": "backend-developer",
  "ml-engineer": "machine-learning-engineer",
  swe: "software-engineer",
};

/** Does a role/location entry look like a URL (to read as a start URL)? */
const isUrl = (v: string) => /^https?:\/\/|(^|\.)wellfound\.com\//i.test(v);

/** "Software Engineer", "software-engineer" -> slug. */
export function normalizeRole(v: string): string {
  const slug = slugify(v);
  if (!slug) throw new InputError(`Role "${v}" is not a valid role.`);
  return ROLE_ALIASES[slug] ?? slug;
}

/**
 * "San Francisco", "new-york", "Remote" -> slug ("remote" for remote).
 * "City, Region" is searched as the city ("San Francisco, CA" ->
 * "san-francisco"), and regional remote ("Remote (US)") as remote.
 */
export function normalizeLocation(v: string): string {
  const slug = slugify(v);
  if (!slug) throw new InputError(`Location "${v}" is not a valid location.`);
  const known = (x: string) =>
    REMOTE_ALIASES.has(x) ? REMOTE : LOCATION_ALIASES[x];
  const city = v.includes(",") ? slugify(v.split(",")[0]!) : "";
  return (
    known(slug) ??
    (city ? (known(city) ?? city) : null) ??
    (/^remote-|-remote$/.test(slug) ? REMOTE : slug)
  );
}

/**
 * Normalize each entry, skipping (with a warning) ones that cannot be used,
 * and reading URLs as start URLs.
 */
function slugs(
  v: unknown,
  what: "Role" | "Location",
  normalize: (v: string) => string,
  urls: string[],
  notes: string[],
  skipped: string[],
): string[] {
  const out: string[] = [];
  for (const x of list(v)) {
    if (isUrl(x)) {
      urls.push(x);
      continue;
    }
    let slug: string;
    try {
      slug = normalize(x);
    } catch (e) {
      if (!(e instanceof InputError)) throw e;
      skipped.push(e.message);
      continue;
    }
    if (slug !== slugify(x))
      notes.push(`${what} "${x}" is searched as "${slug}".`);
    if (!out.includes(slug)) out.push(slug);
  }
  return out;
}

const key = (s: Search) => `${s.role ?? ""}|${s.location ?? ""}`;

export function normalizeInput(
  raw: RawInput | null | undefined,
): NormalizedInput {
  const given = raw ?? {};
  const startUrls = list(
    (Array.isArray(given.startUrls) ? given.startUrls : []).map((u) =>
      typeof u === "string" ? u : (u?.url ?? ""),
    ),
  );
  const hasOwnSearch =
    list(given.roles).length > 0 ||
    list(given.locations).length > 0 ||
    startUrls.length > 0;
  // Fall back to the default role/location only when nothing was given.
  const r: RawInput = hasOwnSearch
    ? { ...DEFAULT_INPUT, roles: [], locations: [], ...given }
    : { ...DEFAULT_INPUT, ...given };

  // Unusable entries are skipped (with a warning) when other searches remain.
  const notes: string[] = [];
  const warnings: string[] = [];
  const roles = slugs(
    r.roles,
    "Role",
    normalizeRole,
    startUrls,
    notes,
    warnings,
  );
  const locations = slugs(
    r.locations,
    "Location",
    normalizeLocation,
    startUrls,
    notes,
    warnings,
  );

  const searches: SearchPlan[] = [];
  const seen = new Set<string>();
  const add = (s: SearchPlan) => {
    if (seen.has(key(s))) return;
    seen.add(key(s));
    searches.push(s);
  };

  for (const u of startUrls) {
    const parsed = parseListingUrl(u);
    if (!parsed)
      warnings.push(
        `Start URL "${u}" is not a Wellfound job listing page. Use URLs like https://wellfound.com/role/l/software-engineer/san-francisco, /role/r/data-analyst (remote), /role/product-manager, /location/new-york or /remote.`,
      );
    else add({ ...parsed.search, startPage: parsed.page });
  }

  if (roles.length) {
    for (const role of roles) {
      if (!locations.length) add({ role, location: null, startPage: 1 });
      for (const location of locations) add({ role, location, startPage: 1 });
    }
  } else {
    for (const location of locations)
      add({ role: null, location, startPage: 1 });
  }

  if (!searches.length)
    throw new InputError(
      warnings[0] ??
        'Add at least one role, location or start URL, e.g. roles: ["software-engineer"], locations: ["san-francisco"].',
    );
  if (searches.length > MAX_SEARCHES)
    throw new InputError(
      `At most ${MAX_SEARCHES} searches (role x location + start URLs) per run; got ${searches.length}.`,
    );

  const maxJobs = toInt(r.maxJobs, "maxJobs", DEFAULT_INPUT.maxJobs);
  if (maxJobs < 1 || maxJobs > MAX_JOBS)
    throw new InputError(`maxJobs must be between 1 and ${MAX_JOBS}.`);
  const maxPages = toInt(r.maxPages, "maxPages", DEFAULT_INPUT.maxPages);
  if (maxPages < 1 || maxPages > MAX_PAGES)
    throw new InputError(`maxPages must be between 1 and ${MAX_PAGES}.`);

  const mode = slugify(typeof r.outputMode === "string" ? r.outputMode : "");
  const outputMode = (
    mode === "" ? "jobs" : mode === "company" ? "companies" : mode
  ) as OutputMode;
  if (!OUTPUT_MODES.includes(outputMode))
    throw new InputError(
      `outputMode: "${r.outputMode}" is not supported. Use ${OUTPUT_MODES.join(" or ")}.`,
    );

  return {
    searches,
    outputMode,
    maxJobs,
    maxPages,
    includeDescription: r.includeDescription !== false,
    onlyNew: r.onlyNew === true,
    filters: {
      remoteOnly: r.remoteOnly === true,
      jobTypes: [...new Set(list(r.jobTypes).map(slugify).filter(Boolean))],
      minSalary: optNum(r.minSalary, "minSalary"),
      keywords: lowerList(r.keywords),
      excludeKeywords: lowerList(r.excludeKeywords),
      companies: companyList(r.companies),
      excludeCompanies: companyList(r.excludeCompanies),
      postedWithinDays: optNum(r.postedWithinDays, "postedWithinDays"),
      companyStages: choices(r.companyStages, "companyStages", COMPANY_STAGES),
      companyBadges: choices(r.companyBadges, "companyBadges", COMPANY_BADGES),
    },
    warnings: [...notes, ...warnings.map((w) => `${w} Skipped.`)],
  };
}
