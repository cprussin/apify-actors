import {
  BASE_URL,
  isBlockPage,
  parseSearchPage,
  searchUrl,
  type Listing,
} from "./habitaclia.js";
import { HttpError, type Page } from "./http.js";
import type { NormalizedInput, SearchPlan } from "./input.js";
import { Robots } from "./robots.js";

export interface ListingResult extends Listing {
  searchUrl: string;
  scrapedAt: string;
}

export interface RunDeps {
  get: (url: string) => Promise<Page>;
  /** Push and charge one item. Return `false` to stop (budget). */
  emit: (item: ListingResult) => Promise<boolean>;
  onRobots?: (allowed: (url: string) => boolean) => void;
  log?: (msg: string) => void;
  now?: () => Date;
  robotsAgent?: string;
}

export interface SearchStats {
  search: string;
  pages: number;
  listings: number;
  totalResults: number | null;
  status: "done" | "failed" | "empty" | "stopped";
  error?: string;
}

export interface RunStats {
  pages: number;
  emitted: number;
  duplicates: number;
  searches: SearchStats[];
  stopReason: "done" | "maxItems" | "budget";
}

/** Safety cap on result pages per search. */
export const MAX_PAGES = 400;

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

export async function runHabitaclia(
  input: NormalizedInput,
  deps: RunDeps,
): Promise<RunStats> {
  const log = deps.log ?? (() => {});
  const now = deps.now ?? (() => new Date());
  const stats: RunStats = {
    pages: 0,
    emitted: 0,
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

  const runSearch = async (s: SearchPlan, st: SearchStats) => {
    for (let p = 1; p <= MAX_PAGES; p++) {
      const url = searchUrl(input.operation, s.province, s.city, p);
      const res = await get(url);
      stats.pages += 1;
      st.pages += 1;
      const page = parseSearchPage(res.html);
      if (!page) {
        if (isBlockPage(res.html)) throw new Error("Blocked (captcha page).");
        throw new Error(`Not a Habitaclia search page at ${res.url}.`);
      }
      // Unknown cities redirect to the province page.
      const moved = new URL(res.url).pathname !== new URL(url).pathname;
      if (p === 1 && (moved || page.geography.slug !== s.city))
        throw new Error(
          `"${s.city}" is not a Habitaclia city or comarca in ${s.province} (got ${page.geography.name ?? res.url}); use the slug from a Habitaclia URL, e.g. barcelona-capital or sant-cugat-del-valles.`,
        );
      if (moved || (page.page !== null && page.page < p)) return;
      if (p === 1) st.totalResults = page.totalResults;
      const scrapedAt = now().toISOString();
      for (const l of page.listings) {
        if (seen.has(l.id)) {
          stats.duplicates += 1;
          continue;
        }
        seen.add(l.id);
        const more = await deps.emit({ ...l, searchUrl: url, scrapedAt });
        stats.emitted += 1;
        st.listings += 1;
        if (!more) {
          stats.stopReason = "budget";
          return;
        }
        if (stats.emitted >= input.maxItems) {
          stats.stopReason = "maxItems";
          return;
        }
      }
      if (!page.listings.length) return;
      if (page.totalPages !== null && p >= page.totalPages) return;
    }
  };

  for (const s of input.searches) {
    const st: SearchStats = {
      search: s.url.replace(BASE_URL, ""),
      pages: 0,
      listings: 0,
      totalResults: null,
      status: "done",
    };
    stats.searches.push(st);
    try {
      await runSearch(s, st);
    } catch (e) {
      if (e instanceof RobotsError) throw e;
      st.status = st.listings ? "stopped" : "failed";
      st.error = errMsg(e);
      log(`${st.search}: ${st.error}`);
      continue;
    }
    if (!st.listings && stats.stopReason === "done") {
      st.status = "empty";
      log(`${st.search}: no listings found.`);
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
