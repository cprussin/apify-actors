import {
  BASE_URL,
  PAGE_SIZE,
  departmentOf,
  isBlockPage,
  parseDetailPage,
  parseSearchPage,
  publishedDate,
  searchUrl,
  titleMatches,
  type Card,
  type Detail,
  type SalaryPeriod,
} from "./ft.js";
import { HttpError, type Page } from "./http.js";
import type { NormalizedInput } from "./input.js";
import { Robots } from "./robots.js";

export interface JobResult {
  id: string;
  title: string | null;
  employer: string | null;
  contractType: string | null;
  workTime: string | null;
  workingHours: string | null;
  salary: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryPeriod: SalaryPeriod | null;
  location: string | null;
  department: string | null;
  postalCode: string | null;
  communeCode: string | null;
  sector: string | null;
  occupation: string | null;
  descriptionSnippet: string | null;
  publishedText: string | null;
  publishedDate: string | null;
  source: string | null;
  url: string;
  searchLocation: string;
  scrapedAt: string;
}

export interface RunDeps {
  get: (url: string) => Promise<Page>;
  /** Push and charge one item. Return `false` to stop (budget). */
  emit: (item: JobResult) => Promise<boolean>;
  onRobots?: (allowed: (url: string) => boolean) => void;
  log?: (msg: string) => void;
  now?: () => Date;
  detailConcurrency?: number;
  robotsAgent?: string;
}

export interface SearchStats {
  location: string;
  pages: number;
  offers: number;
  totalResults: number | null;
  status: "done" | "failed" | "empty" | "stopped";
  error?: string;
}

export interface RunStats {
  pages: number;
  detailPages: number;
  detailErrors: number;
  emitted: number;
  filteredOut: number;
  duplicates: number;
  searches: SearchStats[];
  stopReason: "done" | "maxItems" | "budget";
}

/** France Travail serves at most ~1,100 offers per search; safety cap. */
export const MAX_START = 3000;

const errMsg = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).slice(0, 300);

export class RobotsError extends Error {}

export async function loadRobots(
  get: (url: string) => Promise<Page>,
  agent: string,
): Promise<(url: string) => boolean> {
  let txt: string;
  try {
    txt = (await get(`${BASE_URL}/robots.txt`)).html;
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) return () => true;
    throw new RobotsError(
      `Could not verify robots.txt (${errMsg(e)}); not crawling.`,
    );
  }
  const rules = [Robots.parse(txt, "*"), Robots.parse(txt, agent)];
  return (url) => {
    const u = new URL(url);
    if (u.origin !== BASE_URL) return true;
    return rules.every((r) => r.isAllowed(u.pathname + u.search));
  };
}

export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return out;
}

export function toResult(
  c: Card,
  d: Detail | null,
  opts: { searchLocation: string; now: Date },
): JobResult {
  const location = d?.location ?? c.location;
  const publishedText = c.publishedText ?? d?.publishedText ?? null;
  return {
    id: c.id,
    title: c.title ?? d?.title ?? null,
    employer: c.employer,
    contractType: c.contractType ?? d?.contractType ?? null,
    workTime: c.workTime,
    workingHours: d?.workingHours ?? null,
    salary: d?.salary ?? null,
    salaryMin: d?.salaryMin ?? null,
    salaryMax: d?.salaryMax ?? null,
    salaryPeriod: d?.salaryPeriod ?? null,
    location,
    department: departmentOf(location),
    postalCode: d?.postalCode ?? null,
    communeCode: d?.communeCode ?? null,
    sector: d?.sector ?? null,
    occupation: d?.occupation ?? null,
    descriptionSnippet: c.descriptionSnippet,
    publishedText,
    publishedDate: publishedDate(publishedText, opts.now),
    source: c.source,
    url: c.url,
    searchLocation: opts.searchLocation,
    scrapedAt: opts.now.toISOString(),
  };
}

export async function runFranceTravail(
  input: NormalizedInput,
  deps: RunDeps,
): Promise<RunStats> {
  const log = deps.log ?? (() => {});
  const now = deps.now ?? (() => new Date());
  const concurrency = deps.detailConcurrency ?? 2;
  const stats: RunStats = {
    pages: 0,
    detailPages: 0,
    detailErrors: 0,
    emitted: 0,
    filteredOut: 0,
    duplicates: 0,
    searches: [],
    stopReason: "done",
  };
  const allowed = await loadRobots(deps.get, deps.robotsAgent ?? "*");
  deps.onRobots?.(allowed);
  const get = (url: string) => {
    if (!allowed(url))
      throw new RobotsError(`robots.txt disallows ${url}; skipped.`);
    return deps.get(url);
  };
  const seen = new Set<string>();

  const fetchDetail = async (url: string): Promise<Detail | null> => {
    stats.detailPages += 1;
    try {
      const res = await get(url);
      const d = parseDetailPage(res.html);
      if (!d) {
        if (isBlockPage(res.html)) throw new Error("Blocked (captcha page).");
        throw new Error(`No offer data at ${res.url}`);
      }
      return d;
    } catch (e) {
      stats.detailErrors += 1;
      log(`${url}: ${errMsg(e)}`);
      return null;
    }
  };

  const runSearch = async (code: string, st: SearchStats) => {
    for (let start = 0; start <= MAX_START; start += PAGE_SIZE) {
      const url = searchUrl(code, start);
      const res = await get(url);
      stats.pages += 1;
      st.pages += 1;
      const page = parseSearchPage(res.html);
      if (!page) {
        if (isBlockPage(res.html)) throw new Error("Blocked (captcha page).");
        throw new Error(`Not a France Travail search page at ${res.url}.`);
      }
      if (start === 0) st.totalResults = page.totalResults;
      const fresh = page.offers.filter((o) => {
        if (seen.has(o.id)) {
          stats.duplicates += 1;
          return false;
        }
        seen.add(o.id);
        if (!titleMatches(o.title, input.titleContains)) {
          stats.filteredOut += 1;
          return false;
        }
        return true;
      });
      const todo = fresh.slice(0, input.maxItems - stats.emitted);
      const items = await mapLimit(todo, concurrency, async (c) => {
        const d = input.includeDetails ? await fetchDetail(c.url) : null;
        return toResult(c, d, { searchLocation: code, now: now() });
      });
      for (const r of items) {
        const more = await deps.emit(r);
        stats.emitted += 1;
        st.offers += 1;
        if (!more) {
          stats.stopReason = "budget";
          return;
        }
        if (stats.emitted >= input.maxItems) {
          stats.stopReason = "maxItems";
          return;
        }
      }
      if (page.offers.length < PAGE_SIZE) return;
      if (page.totalResults !== null && start + PAGE_SIZE >= page.totalResults)
        return;
    }
  };

  for (const code of input.locations) {
    const st: SearchStats = {
      location: code,
      pages: 0,
      offers: 0,
      totalResults: null,
      status: "done",
    };
    stats.searches.push(st);
    try {
      await runSearch(code, st);
    } catch (e) {
      if (e instanceof RobotsError) throw e;
      st.status = st.offers ? "stopped" : "failed";
      st.error = errMsg(e);
      log(`${code}: ${st.error}`);
      continue;
    }
    if (!st.offers && stats.stopReason === "done") {
      st.status = "empty";
      log(
        `${code}: no offers found${input.titleContains.length ? " matching titleContains" : ""}.`,
      );
    }
    if (stats.stopReason !== "done") break;
  }
  const failed = stats.searches.filter((s) => s.status === "failed");
  if (failed.length && stats.emitted === 0)
    throw new Error(
      `All searches failed: ${[...new Set(failed.map((f) => f.error))].join("; ")}`,
    );
  return stats;
}
