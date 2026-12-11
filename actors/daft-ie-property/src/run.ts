import {
  BASE_URL,
  isBlockPage,
  parseListingPage,
  parseSearchPage,
  withPage,
  type Listing,
  type Section,
} from "./daft.js";
import { HttpError, type Page } from "./http.js";
import type { NormalizedInput, SearchPlan } from "./input.js";
import { Robots } from "./robots.js";

export interface PropertyResult {
  id: string;
  title: string | null;
  url: string | null;
  searchType: Section | null;
  price: number | null;
  priceText: string | null;
  pricePeriod: "month" | "week" | null;
  currency: "EUR";
  bedrooms: number | null;
  bathrooms: number | null;
  propertyType: string | null;
  floorArea: number | null;
  floorAreaUnit: string | null;
  berRating: string | null;
  berEpi: string | null;
  address: string | null;
  county: string | null;
  eircode: string | null;
  latitude: number | null;
  longitude: number | null;
  sellerType: string | null;
  agency: string | null;
  agentName: string | null;
  agentPhone: string | null;
  agentLicence: string | null;
  facilities: string[];
  publishedAt: string | null;
  imageUrl: string | null;
  imageCount: number | null;
  description?: string | null;
  features?: string[];
  firstPublishedAt?: string | null;
  views?: number | null;
  images?: string[];
  searchUrl: string | null;
  scrapedAt: string;
}

export interface RunDeps {
  get: (url: string) => Promise<Page>;
  /**
   * Push one item and charge for it (plus details when `detailed`).
   * Return `false` to stop (budget).
   */
  emit: (item: PropertyResult, detailed: boolean) => Promise<boolean>;
  onRobots?: (allowed: (url: string) => boolean) => void;
  log?: (msg: string) => void;
  now?: () => Date;
  detailConcurrency?: number;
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
  detailPages: number;
  detailErrors: number;
  emitted: number;
  detailed: number;
  duplicates: number;
  searches: SearchStats[];
  stopReason: "done" | "maxItems" | "budget";
}

/** Safety cap on SRP pages per search (Daft caps deep paging itself). */
export const MAX_PAGES = 500;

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
  card: Listing | null,
  d: Listing | null,
  opts: {
    searchUrl: string | null;
    scrapedAt: string;
    includeDetails: boolean;
  },
): PropertyResult {
  const b = d ?? card!;
  const pick = <K extends keyof Listing>(k: K): Listing[K] =>
    (d?.[k] ?? card?.[k] ?? null) as Listing[K];
  const r: PropertyResult = {
    id: b.id,
    title: pick("title"),
    url: pick("url"),
    searchType: pick("section"),
    price: pick("price"),
    priceText: pick("priceText"),
    pricePeriod: pick("pricePeriod"),
    currency: "EUR",
    bedrooms: pick("bedrooms"),
    bathrooms: pick("bathrooms"),
    propertyType: pick("propertyType"),
    floorArea: pick("floorArea"),
    floorAreaUnit: pick("floorAreaUnit"),
    berRating: pick("berRating"),
    berEpi: pick("berEpi"),
    address: pick("address"),
    county: pick("county"),
    eircode: pick("eircode"),
    latitude: pick("latitude"),
    longitude: pick("longitude"),
    sellerType: pick("sellerType"),
    agency: pick("agency"),
    agentName: pick("agentName"),
    agentPhone: pick("agentPhone"),
    agentLicence: pick("agentLicence"),
    facilities: d?.facilities.length ? d.facilities : (card?.facilities ?? []),
    publishedAt: card?.publishedAt ?? d?.publishedAt ?? null,
    imageUrl: pick("imageUrl"),
    imageCount: pick("imageCount"),
    searchUrl: opts.searchUrl,
    scrapedAt: opts.scrapedAt,
  };
  if (opts.includeDetails)
    Object.assign(r, {
      description: d?.description ?? null,
      features: d?.features ?? [],
      firstPublishedAt: d?.firstPublishedAt ?? null,
      views: d?.views ?? null,
      images: d?.images.length ? d.images : (card?.images ?? []),
    });
  return r;
}

export async function runDaft(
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
  const allowed = await loadRobots(deps.get, deps.robotsAgent ?? "*");
  deps.onRobots?.(allowed);
  const get = (url: string) => {
    if (!allowed(url))
      throw new RobotsError(`robots.txt disallows ${url}; skipped.`);
    return deps.get(url);
  };
  const seen = new Set<string>();

  const fetchDetails = async (url: string): Promise<Listing | null> => {
    stats.detailPages += 1;
    try {
      const res = await get(url);
      const d = parseListingPage(res.html);
      if (!d) {
        if (isBlockPage(res.html)) throw new Error("Blocked (captcha page).");
        throw new Error(`No listing data at ${res.url}`);
      }
      return d;
    } catch (e) {
      stats.detailErrors += 1;
      log(`${url}: ${errMsg(e)}`);
      return null;
    }
  };

  const emitAll = async (
    items: { r: PropertyResult; detailed: boolean }[],
    st?: SearchStats,
  ) => {
    for (const { r, detailed } of items) {
      const more = await deps.emit(r, detailed);
      stats.emitted += 1;
      if (detailed) stats.detailed += 1;
      if (st) st.listings += 1;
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

  // 1. Listing pages given as start URLs (always with details).
  for (let i = 0; i < input.listingUrls.length;) {
    const batch = input.listingUrls.slice(
      i,
      i + Math.min(concurrency * 4, input.maxItems - stats.emitted),
    );
    i += batch.length;
    const results = await mapLimit(batch, concurrency, async (l) => {
      if (seen.has(l.id)) return null;
      seen.add(l.id);
      const d = await fetchDetails(l.url);
      return d
        ? {
            r: toResult(null, d, {
              searchUrl: null,
              scrapedAt: now().toISOString(),
              includeDetails: true,
            }),
            detailed: true,
          }
        : null;
    });
    if (!(await emitAll(results.filter((x) => x !== null)))) return stats;
  }

  // 2. Searches.
  const runSearch = async (s: SearchPlan, st: SearchStats) => {
    for (let p = 1; p <= MAX_PAGES; p++) {
      const url = withPage(s.url, p);
      const res = await get(url);
      stats.pages += 1;
      st.pages += 1;
      const page = parseSearchPage(res.html);
      if (!page) {
        if (isBlockPage(res.html)) throw new Error("Blocked (captcha page).");
        throw new Error(`Not a Daft.ie search page at ${res.url}.`);
      }
      st.totalResults ??= page.totalResults;
      // Daft serves the last page again past the end.
      if (page.currentPage !== null && page.currentPage < p) return;
      const fresh = page.listings.filter((l) => {
        if (seen.has(l.id)) {
          stats.duplicates += 1;
          return false;
        }
        seen.add(l.id);
        return true;
      });
      const todo = fresh.slice(0, input.maxItems - stats.emitted);
      const scrapedAt = now().toISOString();
      const items = await mapLimit(todo, concurrency, async (c) => {
        const d =
          input.includeDetails && c.url ? await fetchDetails(c.url) : null;
        return {
          r: toResult(c, d, {
            searchUrl: url,
            scrapedAt,
            includeDetails: input.includeDetails,
          }),
          detailed: d !== null,
        };
      });
      if (!(await emitAll(items, st))) return;
      if (!page.listings.length || page.reachedLimit) return;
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
      st.status = st.listings ? "stopped" : "failed";
      st.error =
        e instanceof HttpError && e.status === 404
          ? "not found on Daft.ie (HTTP 404); check the area slug"
          : errMsg(e);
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
  if (input.listingUrls.length && !input.searches.length && !stats.emitted)
    throw new Error("All listing pages failed.");
  return stats;
}
