import { HttpError, RobotsError, type Page } from "./http.js";
import type { NormalizedInput } from "./input.js";
import {
  categoryUrl,
  matchSlugs,
  parseCategoryPage,
  sitemapLocs,
  SITEMAP_INDEX,
  slugFromUrl,
  slugify,
  type Listing,
} from "./tradeindia.js";

export interface ListingResult extends Listing {
  /** Category page title, e.g. "Basmati Rice". */
  categoryPage: string | null;
  categoryUrl: string;
  /** Input keyword that matched the category, if any. */
  keyword: string | null;
  scrapedAt: string;
}

export interface RunDeps {
  /** GET a URL; `follow: false` makes redirects throw HttpError. */
  get: (url: string, opts?: { follow?: boolean }) => Promise<Page>;
  /** Push and charge one item. Return false to stop (budget). */
  emit: (item: ListingResult) => Promise<boolean>;
  log?: (msg: string) => void;
  now?: () => Date;
  /** Parallel sitemap requests. Default 3. */
  sitemapConcurrency?: number;
}

export interface CategoryStats {
  url: string;
  keyword: string | null;
  items: number;
  totalListings: number | null;
  status: "done" | "notFound" | "failed" | "empty" | "skipped";
  error?: string;
}

export interface RunStats {
  sitemapsRead: number;
  categoriesMatched: number;
  emitted: number;
  duplicates: number;
  /** Keywords with no matching category in the sitemaps. */
  unmatchedKeywords: string[];
  categories: CategoryStats[];
  stopReason: "done" | "maxItems" | "budget";
}

const errMsg = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).slice(0, 300);

/**
 * Find category slugs for each keyword in the manufacturers sitemaps.
 * Stops reading sitemaps early once every keyword has its exact slug and
 * only one category per keyword is wanted.
 */
export async function resolveKeywords(
  keywords: string[],
  perKeyword: number,
  deps: Pick<RunDeps, "get" | "log" | "sitemapConcurrency">,
): Promise<{ matches: Map<string, string[]>; sitemapsRead: number }> {
  const matches = new Map<string, string[]>();
  if (!keywords.length) return { matches, sitemapsRead: 0 };
  const index = await deps.get(SITEMAP_INDEX);
  const sitemaps = sitemapLocs(index.html).filter((u) =>
    /manufacturers_sitemap\d*\.xml$/.test(u),
  );
  if (!sitemaps.length) throw new Error("No category sitemaps in the index.");
  const slugs = new Set<string>();
  const exact = new Set(keywords.map(slugify));
  const conc = deps.sitemapConcurrency ?? 3;
  let read = 0;
  for (let i = 0; i < sitemaps.length; i += conc) {
    const batch = sitemaps.slice(i, i + conc);
    const pages = await Promise.all(
      batch.map((u) =>
        deps.get(u).catch((e) => {
          deps.log?.(`Sitemap ${u}: ${errMsg(e)}`);
          return null;
        }),
      ),
    );
    for (const p of pages) {
      if (!p) continue;
      read += 1;
      for (const loc of sitemapLocs(p.html)) {
        const s = slugFromUrl(loc);
        if (s) slugs.add(s);
      }
    }
    if (perKeyword === 1 && [...exact].every((s) => slugs.has(s))) break;
  }
  if (!read) throw new Error("Could not read any category sitemap.");
  for (const k of keywords) matches.set(k, matchSlugs(k, slugs, perKeyword));
  return { matches, sitemapsRead: read };
}

export async function runListings(
  input: NormalizedInput,
  deps: RunDeps,
): Promise<RunStats> {
  const log = deps.log ?? (() => {});
  const now = deps.now ?? (() => new Date());
  const stats: RunStats = {
    sitemapsRead: 0,
    categoriesMatched: 0,
    emitted: 0,
    duplicates: 0,
    unmatchedKeywords: [],
    categories: [],
    stopReason: "done",
  };

  const plan: { url: string; keyword: string | null }[] =
    input.categoryUrls.map((url) => ({ url, keyword: null }));
  if (input.keywords.length) {
    const { matches, sitemapsRead } = await resolveKeywords(
      input.keywords,
      input.categoriesPerKeyword,
      deps,
    );
    stats.sitemapsRead = sitemapsRead;
    for (const [k, slugs] of matches) {
      if (!slugs.length) {
        stats.unmatchedKeywords.push(k);
        log(`Keyword "${k}": no TradeIndia category matches it.`);
      }
      for (const s of slugs) {
        const url = categoryUrl(s);
        if (!plan.some((p) => p.url === url)) plan.push({ url, keyword: k });
      }
    }
  }
  stats.categoriesMatched = plan.length;

  const seen = new Set<string>();
  for (const { url, keyword } of plan) {
    const st: CategoryStats = {
      url,
      keyword,
      items: 0,
      totalListings: null,
      status: "done",
    };
    stats.categories.push(st);
    if (stats.stopReason !== "done") {
      st.status = "skipped";
      continue;
    }
    let page: Page;
    try {
      page = await deps.get(url, { follow: false });
    } catch (e) {
      // Unknown categories redirect to /manufacturers/.
      if (
        (e instanceof HttpError &&
          (e.status < 400 || e.status === 404 || e.status === 410)) ||
        e instanceof RobotsError
      ) {
        st.status = "notFound";
        st.error = "no such category page";
        log(`${url}: no such category page.`);
      } else {
        st.status = "failed";
        st.error = errMsg(e);
        log(`${url}: ${st.error}`);
      }
      continue;
    }
    const cat = parseCategoryPage(page.html);
    if (!cat) {
      st.status = "failed";
      st.error = "not a category page (no listing data)";
      log(`${url}: ${st.error}`);
      continue;
    }
    st.totalListings = cat.totalListings;
    const scrapedAt = now().toISOString();
    for (const l of cat.listings) {
      const key = l.productId ?? `${l.companyId}:${l.productName}`;
      if (seen.has(key)) {
        stats.duplicates += 1;
        continue;
      }
      seen.add(key);
      const more = await deps.emit({
        ...l,
        categoryPage: cat.title,
        categoryUrl: url,
        keyword,
        scrapedAt,
      });
      stats.emitted += 1;
      st.items += 1;
      if (!more) {
        stats.stopReason = "budget";
        break;
      }
      if (stats.emitted >= input.maxItems) {
        stats.stopReason = "maxItems";
        break;
      }
    }
    if (!st.items && st.status === "done") st.status = "empty";
  }

  const failed = stats.categories.filter((c) => c.status === "failed");
  if (failed.length && stats.emitted === 0)
    throw new Error(
      `All category pages failed: ${[...new Set(failed.map((f) => f.error))].join("; ")}`,
    );
  return stats;
}
