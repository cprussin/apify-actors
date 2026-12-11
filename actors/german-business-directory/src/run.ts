import {
  parseDoDetail,
  parseDoList,
  parseGsDetail,
  parseGsList,
  type Business,
  type ListPage,
  type Source,
} from "./directories.js";
import { HttpError, RobotsError, type Page } from "./http.js";
import type { NormalizedInput, SearchPlan } from "./input.js";

export interface BusinessResult extends Business {
  /** Whether the entry's detail page was read (billed as a detailed row). */
  hasDetails: boolean;
  searchCategory: string | null;
  searchCity: string | null;
  searchUrl: string | null;
  scrapedAt: string;
}

export type ChargeEvent = "listing" | "listing-with-details";

export interface RunDeps {
  get: (url: string) => Promise<Page>;
  /** Push one item, charging `event`. Return false to stop (budget). */
  emit: (item: BusinessResult, event: ChargeEvent) => Promise<boolean>;
  log?: (msg: string) => void;
  now?: () => Date;
  detailConcurrency?: number;
}

export interface SearchStats {
  search: string;
  pages: number;
  items: number;
  total: number | null;
  status: "done" | "failed" | "empty" | "stopped" | "notFound";
  error?: string;
}

export interface RunStats {
  pages: number;
  detailPages: number;
  detailErrors: number;
  emitted: number;
  detailed: number;
  duplicates: number;
  searches: SearchStats[];
  stopReason: "done" | "maxItems" | "budget";
}

/** Safety cap on list pages per search (Das Örtliche: 25 rows per page). */
export const MAX_PAGES = 400;

const errMsg = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).slice(0, 300);

const isGone = (e: unknown) =>
  e instanceof HttpError && (e.status === 404 || e.status === 410);

/** Detail fields win; list fields fill what the detail page lacks. */
export function merge(
  list: Business | null,
  detail: Business | null,
): Business {
  if (!list) return detail!;
  if (!detail) return list;
  const out = { ...list };
  for (const k of Object.keys(detail) as (keyof Business)[]) {
    const v = detail[k];
    if (v !== null && v !== undefined) (out as Record<string, unknown>)[k] = v;
  }
  // The list page's category is the one searched for (detail pages may name
  // a related or English category).
  out.category = list.category ?? detail.category;
  return out;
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

const parseList = (source: Source, html: string): ListPage =>
  source === "gelbeseiten" ? parseGsList(html) : parseDoList(html);

const parseDetail = (source: Source, html: string, url: string) =>
  source === "gelbeseiten" ? parseGsDetail(html) : parseDoDetail(html, url);

export async function runDirectory(
  input: NormalizedInput,
  deps: RunDeps,
): Promise<RunStats> {
  const log = deps.log ?? (() => {});
  const now = deps.now ?? (() => new Date());
  const concurrency = deps.detailConcurrency ?? 3;
  const stats: RunStats = {
    pages: 0,
    detailPages: 0,
    detailErrors: 0,
    emitted: 0,
    detailed: 0,
    duplicates: 0,
    searches: [],
    stopReason: "done",
  };
  const seen = new Set<string>();
  const key = (b: Business) => `${b.source}:${b.id ?? b.url ?? b.name}`;

  const fetchDetail = async (
    source: Source,
    url: string,
  ): Promise<Business | null> => {
    stats.detailPages += 1;
    const page = await deps.get(url);
    return parseDetail(source, page.html, page.url);
  };

  const toResult = (
    b: Business,
    hasDetails: boolean,
    s: SearchPlan | null,
    searchUrl: string | null,
  ): BusinessResult => ({
    ...b,
    hasDetails,
    searchCategory: s?.category ?? null,
    searchCity: s?.city ?? null,
    searchUrl,
    scrapedAt: now().toISOString(),
  });

  /** Emits in order; false once maxItems or the budget is reached. */
  const emitAll = async (
    items: BusinessResult[],
    st?: SearchStats,
  ): Promise<boolean> => {
    for (const item of items) {
      const more = await deps.emit(
        item,
        item.hasDetails ? "listing-with-details" : "listing",
      );
      stats.emitted += 1;
      if (item.hasDetails) stats.detailed += 1;
      if (st) st.items += 1;
      if (!more) {
        stats.stopReason = "budget";
        return false;
      }
      if (stats.emitted >= input.maxItems) {
        stats.stopReason = "maxItems";
        return false;
      }
    }
    return true;
  };

  // 1. Detail pages given as start URLs.
  for (const d of input.detailUrls) {
    if (stats.emitted >= input.maxItems) return stats;
    try {
      const b = await fetchDetail(d.source, d.url);
      if (!b) {
        log(`${d.url}: not a business entry page; skipped.`);
        continue;
      }
      if (seen.has(key(b))) continue;
      seen.add(key(b));
      if (!(await emitAll([toResult(b, true, null, null)]))) return stats;
    } catch (e) {
      stats.detailErrors += 1;
      log(`${d.url}: ${errMsg(e)}`);
    }
  }

  // 2. List searches.
  const runSearch = async (s: SearchPlan, st: SearchStats) => {
    let url: string | null = s.url;
    const visited = new Set<string>();
    for (let p = 0; url && p < MAX_PAGES && !visited.has(url); p++) {
      visited.add(url);
      const page = await deps.get(url);
      stats.pages += 1;
      st.pages += 1;
      const parsed = parseList(s.source, page.html);
      st.total ??= parsed.total;
      if (!parsed.items.length) {
        if (p === 0)
          throw new Error(`No entries on ${page.url} (not a list page?).`);
        return;
      }
      const fresh = parsed.items.filter((b) => {
        if (seen.has(key(b))) {
          stats.duplicates += 1;
          return false;
        }
        seen.add(key(b));
        return true;
      });
      const room = Math.min(
        input.maxItemsPerSearch - st.items,
        input.maxItems - stats.emitted,
      );
      const todo = fresh.slice(0, room);
      const results = await mapLimit(todo, concurrency, async (b) => {
        if (!input.includeDetails || !b.url)
          return toResult(b, false, s, page.url);
        try {
          const d = await fetchDetail(s.source, b.url);
          if (!d) throw new Error("no business data on detail page");
          return toResult(merge(b, d), true, s, page.url);
        } catch (e) {
          stats.detailErrors += 1;
          log(`${b.url}: ${errMsg(e)} (keeping list data only)`);
          return toResult(b, false, s, page.url);
        }
      });
      if (!(await emitAll(results, st))) return;
      if (st.items >= input.maxItemsPerSearch || !fresh.length) return;
      url = parsed.nextUrl;
    }
  };

  for (const s of input.searches) {
    if (stats.stopReason !== "done") break;
    const st: SearchStats = {
      search: s.url.replace(/^https:\/\/www\./, ""),
      pages: 0,
      items: 0,
      total: null,
      status: "done",
    };
    stats.searches.push(st);
    try {
      await runSearch(s, st);
    } catch (e) {
      if (!st.items && (isGone(e) || e instanceof RobotsError)) {
        st.status = "notFound";
        st.error =
          e instanceof RobotsError
            ? "no such category/city page (the site redirects to its search, which robots.txt disallows)"
            : "no such category/city page (HTTP 404/410)";
        log(
          `${st.search}: ${st.error}. Check the spelling of the category and city.`,
        );
        continue;
      }
      st.status = st.items ? "stopped" : "failed";
      st.error = errMsg(e);
      log(`${st.search}: ${st.error}`);
      continue;
    }
    if (!st.items && stats.stopReason === "done") st.status = "empty";
  }

  const failed = stats.searches.filter((s) => s.status === "failed");
  if (failed.length && stats.emitted === 0)
    throw new Error(
      `All searches failed: ${[...new Set(failed.map((f) => f.error))].join("; ")}`,
    );
  if (
    !input.searches.length &&
    input.detailUrls.length &&
    stats.emitted === 0 &&
    stats.detailErrors > 0
  )
    throw new Error("All entry pages failed.");
  return stats;
}
