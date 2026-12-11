import { BlockedError, HttpError, type Page } from "./http.js";
import {
  COMPANY_BADGES,
  COMPANY_STAGES,
  type Filters,
  type NormalizedInput,
  type SearchPlan,
} from "./input.js";
import type { Seen } from "./state.js";
import {
  badge,
  companySize,
  companyUrl,
  isBlockPage,
  jobUrl,
  listingUrl,
  parseCompensation,
  parseListingPage,
  REMOTE,
  slugify,
  workplace,
  type RawJob,
  type RawStartup,
  type Search,
} from "./wellfound.js";

export interface JobResult {
  jobId: string;
  title: string | null;
  role: string | null;
  jobUrl: string;
  jobType: string | null;
  postedAt: string | null;
  locations: string[];
  remote: boolean;
  workplace: string | null;
  remoteLocations: string[];
  compensation: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  equityMin: number | null;
  equityMax: number | null;
  hasEquity: boolean | null;
  yearsExperienceMin: number | null;
  yearsExperienceMax: number | null;
  description?: string | null;
  companyId: string;
  companyName: string | null;
  companySlug: string | null;
  companyUrl: string | null;
  companyLogoUrl: string | null;
  companySize: string | null;
  companyStage: string | null;
  companyOneLiner: string | null;
  companyBadges: string[];
  searchRole: string | null;
  searchLocation: string | null;
  searchUrl: string;
  scrapedAt: string;
}

/** One company with matching jobs ("companies" output mode). */
export interface CompanyResult {
  companyId: string;
  companyName: string | null;
  companySlug: string | null;
  companyUrl: string | null;
  companyLogoUrl: string | null;
  companySize: string | null;
  companyStage: string | null;
  companyOneLiner: string | null;
  companyBadges: string[];
  /** Matching open jobs found in this run (after filters and dedupe). */
  matchingJobs: number;
  /** Up to MAX_COMPANY_JOBS of the matching jobs' titles and URLs. */
  jobTitles: string[];
  jobUrls: string[];
  /** Locations of the matching jobs (Wellfound shows no company HQ). */
  jobLocations: string[];
  /** Whether any matching job is remote. */
  hasRemoteJobs: boolean;
  /** Newest matching job's posted date (ISO 8601 UTC). */
  latestJobPostedAt: string | null;
  /** Highest salary (`salaryMax`, else `salaryMin`) among matching jobs, in `salaryCurrency`. */
  maxSalary: number | null;
  salaryCurrency: string | null;
  /** Searches (role @ location) whose pages listed the matching jobs. */
  searches: string[];
  /** Listing page where the company was first found. */
  searchUrl: string;
  scrapedAt: string;
}

export const MAX_COMPANY_JOBS = 5;

export interface RunDeps {
  /** GET a URL (throws on HTTP errors/blocks). */
  get: (url: string) => Promise<Page>;
  /** Push one item and charge for it. Return `false` to stop (budget). */
  emit: (item: JobResult) => Promise<boolean>;
  /** "companies" mode: push one company and charge for it (default: emit nothing). */
  emitCompany?: (item: CompanyResult) => Promise<boolean>;
  log?: (msg: string) => void;
  now?: () => Date;
  /** onlyNew mode: skip previously returned jobs (by jobId), record new ones. */
  seen?: Seen;
}

export interface SearchStats {
  search: string;
  pages: number;
  jobs: number;
  /** Jobs that did not match the filters (not charged). */
  filtered: number;
  totalJobs: number | null;
  /** blocked: no jobs because Wellfound blocked the requests (Cloudflare). */
  status: "done" | "failed" | "blocked" | "empty" | "stopped";
  error?: string;
}

export interface RunStats {
  pages: number;
  /** Items pushed (and charged): jobs, or companies in "companies" mode. */
  emitted: number;
  /** "companies" mode: matching jobs behind the emitted companies. */
  matchedJobs?: number;
  duplicates: number;
  /** onlyNew: jobs already returned by an earlier run (not charged). */
  skippedSeen: number;
  /** Jobs that did not match the filters (not charged). */
  filtered: number;
  searches: SearchStats[];
  /** blocked: every search was blocked and nothing was returned. */
  stopReason: "done" | "maxJobs" | "budget" | "blocked";
}

const errMsg = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).slice(0, 600);

export const describeSearch = (s: Search) =>
  [s.role, s.location].filter(Boolean).join(" @ ");

const str = (v: unknown) =>
  typeof v === "string" && v.trim() ? v.trim() : null;
const num = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const strs = (v: unknown) =>
  Array.isArray(v) ? v.map(str).filter((x): x is string => !!x) : [];

export function toResult(
  job: RawJob,
  startup: RawStartup,
  search: Search,
  url: string,
  scrapedAt: string,
  includeDescription = true,
): JobResult {
  const comp = parseCompensation(job.compensation);
  const slug = str(startup.slug);
  const stage = badge(startup, "COMPANY_STAGE_BADGE");
  const live = num(job.liveStartAt);
  const result: JobResult = {
    jobId: String(job.id),
    title: str(job.title),
    role: str(job.primaryRoleTitle),
    jobUrl: jobUrl(job),
    jobType: str(job.jobType),
    postedAt: live ? new Date(live * 1000).toISOString() : null,
    locations: strs(job.locationNames),
    remote: job.remote === true,
    workplace: workplace(job),
    remoteLocations: strs(job.acceptedRemoteLocationNames),
    compensation: str(job.compensation),
    ...comp,
    yearsExperienceMin: num(job.yearsExperienceMin),
    yearsExperienceMax: num(job.yearsExperienceMax),
    companyId: String(startup.id),
    companyName: str(startup.name),
    companySlug: slug,
    companyUrl: slug ? companyUrl(slug) : null,
    companyLogoUrl: str(startup.logoUrl),
    companySize: companySize(startup.companySize),
    companyStage: str(stage?.label),
    companyOneLiner: str(startup.highConcept),
    companyBadges: (startup.badges ?? [])
      .filter((b) => b.name !== "COMPANY_STAGE_BADGE")
      .map((b) => str(b.label))
      .filter((x): x is string => !!x),
    searchRole: search.role,
    searchLocation: search.location,
    searchUrl: url,
    scrapedAt,
  };
  if (includeDescription) result.description = str(job.description);
  return result;
}

/** Start a company item from its first matching job. */
function newCompany(item: JobResult): CompanyResult {
  return {
    companyId: item.companyId,
    companyName: item.companyName,
    companySlug: item.companySlug,
    companyUrl: item.companyUrl,
    companyLogoUrl: item.companyLogoUrl,
    companySize: item.companySize,
    companyStage: item.companyStage,
    companyOneLiner: item.companyOneLiner,
    companyBadges: item.companyBadges,
    matchingJobs: 0,
    jobTitles: [],
    jobUrls: [],
    jobLocations: [],
    hasRemoteJobs: false,
    latestJobPostedAt: null,
    maxSalary: null,
    salaryCurrency: null,
    searches: [],
    searchUrl: item.searchUrl,
    scrapedAt: item.scrapedAt,
  };
}

/** Add one matching job to its company's item. */
export function addJob(c: CompanyResult, item: JobResult): void {
  c.matchingJobs += 1;
  if (c.jobUrls.length < MAX_COMPANY_JOBS) {
    c.jobUrls.push(item.jobUrl);
    if (item.title && !c.jobTitles.includes(item.title))
      c.jobTitles.push(item.title);
  }
  for (const l of item.locations)
    if (!c.jobLocations.includes(l)) c.jobLocations.push(l);
  if (item.remote) c.hasRemoteJobs = true;
  if (
    item.postedAt &&
    (!c.latestJobPostedAt || item.postedAt > c.latestJobPostedAt)
  )
    c.latestJobPostedAt = item.postedAt;
  const top = item.salaryMax ?? item.salaryMin;
  // Compare salaries only in one currency (the first one seen).
  if (
    top !== null &&
    (c.salaryCurrency === null || c.salaryCurrency === item.salaryCurrency) &&
    (c.maxSalary === null || top > c.maxSalary)
  ) {
    c.maxSalary = top;
    c.salaryCurrency = item.salaryCurrency;
  }
  const search = describeSearch({
    role: item.searchRole,
    location: item.searchLocation,
  });
  if (!c.searches.includes(search)) c.searches.push(search);
}

const DAY_MS = 86_400_000;

/**
 * Does a job match the filters? `description` is the job's description,
 * matched by `keywords` even when it is left out of the output.
 */
/** Is the job's company `c` (a lowercase name, slug or name to slugify)? */
function isCompany(item: JobResult, c: string): boolean {
  const slug = item.companySlug?.toLowerCase();
  return (
    item.companyName?.toLowerCase() === c ||
    (!!slug && (slug === c || slug === slugify(c)))
  );
}

export function matchesFilters(
  item: JobResult,
  description: string | null | undefined,
  f: Filters,
  now: Date,
): boolean {
  if (f.remoteOnly && !item.remote) return false;
  if (f.jobTypes.length && !f.jobTypes.includes(item.jobType ?? ""))
    return false;
  if (f.minSalary !== null) {
    const top = item.salaryMax ?? item.salaryMin;
    if (top === null || top < f.minSalary) return false;
  }
  if (f.postedWithinDays !== null) {
    const posted = item.postedAt ? Date.parse(item.postedAt) : NaN;
    if (!(posted >= now.getTime() - f.postedWithinDays * DAY_MS)) return false;
  }
  if (
    f.companyStages.length &&
    !f.companyStages.some((k) => COMPANY_STAGES[k] === item.companyStage)
  )
    return false;
  if (f.companyBadges.length) {
    const have = new Set(item.companyBadges.map((b) => b.toLowerCase()));
    const wanted = f.companyBadges.flatMap((k) => COMPANY_BADGES[k] ?? []);
    if (!wanted.some((b) => have.has(b.toLowerCase()))) return false;
  }
  if (f.companies.length && !f.companies.some((c) => isCompany(item, c)))
    return false;
  if (f.excludeCompanies.some((c) => isCompany(item, c))) return false;
  if (f.keywords.length || f.excludeKeywords.length) {
    const text = `${item.title ?? ""}\n${description ?? ""}`.toLowerCase();
    if (f.keywords.length && !f.keywords.some((k) => text.includes(k)))
      return false;
    if (f.excludeKeywords.some((k) => text.includes(k))) return false;
  }
  return true;
}

/**
 * Why a search has no listing page: Wellfound 404s unknown slugs or
 * redirects to the broader page it has (an unknown location in
 * /role/l/{role}/{location} redirects to /role/{role}).
 */
export function noListingMessage(s: Search, redirectedTo: string | null) {
  let path = "";
  try {
    path = redirectedTo ? new URL(redirectedTo).pathname : "";
  } catch {
    // Not a URL; say nothing about it.
  }
  const role = `role "${s.role}"`;
  const location = `location "${s.location}"`;
  let what: string;
  if (!s.role) what = location;
  else if (!s.location || s.location === REMOTE) what = role;
  else if (path === `/role/${s.role}`) what = location;
  else if (path === `/location/${s.location}`) what = role;
  else what = `${role} or ${location}`;
  return (
    `Wellfound has no listing page for ${what} (${redirectedTo ? `redirected to ${redirectedTo}` : "HTTP 404"}). ` +
    "Use slugs from wellfound.com/role/... and /location/... URLs, e.g. roles software-engineer, product-manager, data-analyst, designer; locations san-francisco, new-york, london, united-states, remote."
  );
}

/** Did Wellfound answer the search we asked for (unknown slugs redirect)? */
function matches(s: Search, page: ReturnType<typeof parseListingPage>) {
  if (!page) return false;
  if ((page.role ?? null) !== s.role) return false;
  if (s.location === REMOTE) return page.remote;
  return (page.location ?? null) === s.location;
}

export async function runJobs(
  input: NormalizedInput,
  deps: RunDeps,
): Promise<RunStats> {
  const log = deps.log ?? (() => {});
  const now = deps.now ?? (() => new Date());
  const stats: RunStats = {
    pages: 0,
    emitted: 0,
    duplicates: 0,
    skippedSeen: 0,
    filtered: 0,
    searches: [],
    stopReason: "done",
  };
  const seen = new Set<string>();
  const companiesMode = input.outputMode === "companies";
  /** "companies" mode: companies by id, in the order found, with their job ids. */
  const companies = new Map<
    string,
    { item: CompanyResult; jobIds: string[] }
  >();

  const runSearch = async (s: SearchPlan, st: SearchStats) => {
    const last = s.startPage + input.maxPages - 1;
    for (let p = s.startPage; p <= last; p++) {
      const url = listingUrl(s, p);
      let res: Page;
      try {
        res = await deps.get(url);
      } catch (e) {
        if (p === s.startPage && e instanceof HttpError && e.status === 404)
          throw new Error(noListingMessage(s, null), { cause: e });
        throw e;
      }
      stats.pages += 1;
      st.pages += 1;
      const page = parseListingPage(res.html);
      if (!page) {
        if (isBlockPage(res.html)) throw new BlockedError(200, "", res.url);
        throw new Error(`Unexpected page (no job data) at ${res.url}`);
      }
      if (!matches(s, page)) throw new Error(noListingMessage(s, res.url));
      // Past the last page, Wellfound redirects to page 1.
      if (p > 1 && res.url !== url && page.page < p) {
        log(
          `${describeSearch(s)}: page ${p} is past the last page${page.pageCount ? ` (${page.pageCount})` : ""}.`,
        );
        return;
      }
      st.totalJobs ??= page.totalJobCount;
      const time = now();
      const scrapedAt = time.toISOString();
      for (const { job, startup } of page.jobs) {
        if (seen.has(job.id)) {
          stats.duplicates += 1;
          continue;
        }
        seen.add(job.id);
        const jobId = String(job.id);
        if (deps.seen?.has(jobId)) {
          deps.seen.add(jobId);
          stats.skippedSeen += 1;
          continue;
        }
        const item = toResult(
          job,
          startup,
          s,
          url,
          scrapedAt,
          input.includeDescription,
        );
        // Filtered jobs are not charged or remembered for onlyNew.
        if (!matchesFilters(item, job.description, input.filters, time)) {
          stats.filtered += 1;
          st.filtered += 1;
          continue;
        }
        if (companiesMode) {
          let c = companies.get(item.companyId);
          if (!c) {
            // Past maxJobs companies: finish the page (so the found
            // companies' counts include all of it) without adding more.
            if (companies.size >= input.maxJobs) continue;
            c = { item: newCompany(item), jobIds: [] };
            companies.set(item.companyId, c);
          }
          addJob(c.item, item);
          c.jobIds.push(jobId);
          st.jobs += 1;
          continue;
        }
        const more = await deps.emit(item);
        deps.seen?.add(jobId);
        stats.emitted += 1;
        st.jobs += 1;
        if (!more) {
          stats.stopReason = "budget";
          return;
        }
        if (stats.emitted >= input.maxJobs) {
          stats.stopReason = "maxJobs";
          return;
        }
      }
      if (companiesMode && companies.size >= input.maxJobs) {
        stats.stopReason = "maxJobs";
        return;
      }
      if (!page.jobs.length) return;
      if (page.pageCount !== null && p >= page.pageCount) return;
    }
  };

  for (const s of input.searches) {
    const st: SearchStats = {
      search: describeSearch(s),
      pages: 0,
      jobs: 0,
      filtered: 0,
      totalJobs: null,
      status: "done",
    };
    stats.searches.push(st);
    const skippedBefore = stats.skippedSeen;
    try {
      await runSearch(s, st);
    } catch (e) {
      const error = errMsg(e);
      // Jobs from earlier pages are kept; only a search with none fails.
      st.status =
        st.jobs || stats.skippedSeen > skippedBefore
          ? "stopped"
          : e instanceof BlockedError
            ? "blocked"
            : "failed";
      st.error = error;
      log(`${st.search}: ${error}`);
      continue;
    }
    if (
      !st.jobs &&
      stats.stopReason === "done" &&
      stats.skippedSeen === skippedBefore
    ) {
      st.status = "empty";
      log(
        st.filtered
          ? `${st.search}: no jobs matched the filters (${st.filtered} skipped).`
          : `${st.search}: no jobs found.`,
      );
    }
    if (stats.stopReason !== "done") break;
  }
  // "companies" mode: emit (and charge for) each company once, after every
  // search, so counts cover all pages. Jobs are remembered for onlyNew only
  // when their company was returned.
  if (companiesMode) {
    stats.matchedJobs = 0;
    for (const { item, jobIds } of companies.values()) {
      const more = deps.emitCompany ? await deps.emitCompany(item) : true;
      for (const id of jobIds) deps.seen?.add(id);
      stats.emitted += 1;
      stats.matchedJobs += item.matchingJobs;
      if (!more) {
        stats.stopReason = "budget";
        break;
      }
    }
  }
  // Partial results are fine, but never report success when every search
  // failed for a reason the user can fix (e.g. a wrong slug). A run that got
  // nothing only because Wellfound blocked it ends with stopReason "blocked"
  // (no jobs, nothing charged) and the caller says so in the status message.
  if (stats.emitted === 0 && stats.skippedSeen === 0) {
    const failed = stats.searches.filter((s) => s.status === "failed");
    if (failed.length > 0)
      throw new Error(
        `All searches failed: ${[...new Set(failed.map((f) => f.error))].join("; ")}`,
      );
    if (stats.searches.some((s) => s.status === "blocked"))
      stats.stopReason = "blocked";
  }
  return stats;
}
