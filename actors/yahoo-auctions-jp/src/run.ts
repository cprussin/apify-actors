import { HttpError, type Page } from "./http.js";
import type { NormalizedInput } from "./input.js";
import { Robots } from "./robots.js";
import {
  BASE_URL,
  CONDITIONS,
  isBlockPage,
  itemUrl,
  PAGE_SIZE,
  parseItemPage,
  parseSearchPage,
  searchUrl,
  type ItemDetails,
  type SearchItem,
} from "./yahoo.js";

export interface AuctionResult {
  auctionId: string;
  title: string | null;
  url: string;
  currentPrice: number | null;
  buyNowPrice: number | null;
  startPrice?: number | null;
  currency: "JPY";
  shippingFee: number | null;
  isFreeShipping: boolean | null;
  bids: number | null;
  watchCount: number | null;
  startTime: string | null;
  endTime: string | null;
  isFixedPrice: boolean | null;
  condition: string | null;
  conditionLabel: string | null;
  categoryId: string | null;
  categoryName: string | null;
  categoryPath: string | null;
  brand?: string | null;
  sellerId: string | null;
  sellerName?: string | null;
  sellerIsStore: boolean | null;
  sellerRating: string | null;
  sellerRatingCount?: number | null;
  sellerLocation?: string | null;
  quantity?: number | null;
  imageUrl: string | null;
  images?: string[];
  description?: string | null;
  searchUrl: string;
  scrapedAt: string;
}

export interface RunDeps {
  get: (url: string) => Promise<Page>;
  /** Push one item and charge for it. Return `false` to stop (budget). */
  emit: (item: AuctionResult) => Promise<boolean>;
  log?: (msg: string) => void;
  now?: () => Date;
  /** Parallel item page requests. Default 3. */
  detailConcurrency?: number;
  /** Robots token checked besides `*`. */
  robotsAgent?: string;
}

export interface RunStats {
  pages: number;
  detailPages: number;
  detailErrors: number;
  emitted: number;
  duplicates: number;
  totalResults: number | null;
  stopReason: "done" | "maxItems" | "budget" | "lastPage";
}

/** Yahoo serves at most this many pages (b ≤ 15,000) per search. */
export const MAX_PAGES = 300;

const errMsg = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).slice(0, 300);

export class RobotsError extends Error {}

/** Loads robots.txt; returns a checker for URLs on BASE_URL. */
export async function loadRobots(
  get: (url: string) => Promise<Page>,
  agent: string,
): Promise<(url: string) => boolean> {
  let txt: string;
  try {
    txt = (await get(`${BASE_URL}/robots.txt`)).html;
  } catch (e) {
    // A missing robots.txt allows everything; anything else is unverifiable.
    if (e instanceof HttpError && e.status === 404) return () => true;
    throw new RobotsError(
      `Could not verify robots.txt (${errMsg(e)}); not crawling.`,
    );
  }
  const rules = [Robots.parse(txt, "*"), Robots.parse(txt, agent)];
  return (url) => {
    const u = new URL(url);
    return rules.every((r) => r.isAllowed(u.pathname + u.search));
  };
}

/** Map with at most `limit` calls in flight; results keep input order. */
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
  s: SearchItem,
  d: ItemDetails | null,
  opts: { searchUrl: string; scrapedAt: string; includeDetails: boolean },
): AuctionResult {
  const path = d?.categoryPath.length ? d.categoryPath : s.categoryPath;
  const r: AuctionResult = {
    auctionId: s.auctionId,
    title: s.title ?? d?.title ?? null,
    url: itemUrl(s.auctionId),
    currentPrice: d?.price ?? s.price,
    buyNowPrice: d ? d.buyNowPrice : s.buyNowPrice,
    currency: "JPY",
    shippingFee: s.shippingFee,
    isFreeShipping: s.isFreeShipping,
    bids: d?.bids ?? s.bids,
    watchCount: d?.watchCount ?? s.watchCount,
    startTime: s.startTime ?? d?.startTime ?? null,
    endTime: d?.endTime ?? s.endTime,
    isFixedPrice: s.isFixedPrice,
    condition: s.condition,
    conditionLabel:
      (s.condition ? CONDITIONS[s.condition] : undefined) ??
      d?.conditionName ??
      null,
    categoryId: s.categoryId ?? d?.categoryId ?? null,
    categoryName: s.categoryName ?? path[path.length - 1] ?? null,
    categoryPath: path.length ? path.join(" > ") : null,
    sellerId: s.sellerId ?? d?.sellerId ?? null,
    sellerIsStore: s.sellerIsStore ?? d?.sellerIsStore ?? null,
    sellerRating: d?.sellerRating ?? s.sellerRating,
    imageUrl: d?.images[0] ?? s.imageUrl,
    searchUrl: opts.searchUrl,
    scrapedAt: opts.scrapedAt,
  };
  if (opts.includeDetails) {
    Object.assign(r, {
      startPrice: d?.startPrice ?? null,
      quantity: d?.quantity ?? null,
      brand: d?.brand ?? null,
      sellerName: d?.sellerName ?? null,
      sellerRatingCount: d?.sellerRatingCount ?? null,
      sellerLocation: d?.sellerLocation ?? null,
      images: d?.images ?? (s.imageUrl ? [s.imageUrl] : []),
      description: d?.description ?? null,
    });
  }
  return r;
}

export async function runSearch(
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
    duplicates: 0,
    totalResults: null,
    stopReason: "done",
  };
  const allowed = await loadRobots(deps.get, deps.robotsAgent ?? "*");
  const seen = new Set<string>();

  const fetchDetails = async (id: string): Promise<ItemDetails | null> => {
    const url = itemUrl(id);
    if (!allowed(url)) return null;
    stats.detailPages += 1;
    try {
      const res = await deps.get(url);
      const d = parseItemPage(res.html);
      if (!d) throw new Error(`No item data at ${res.url}`);
      return d;
    } catch (e) {
      stats.detailErrors += 1;
      log(`Item ${id}: ${errMsg(e)} (keeping search data only)`);
      return null;
    }
  };

  for (let p = 1; p <= MAX_PAGES; p++) {
    const url = searchUrl(input.query, p);
    if (!allowed(url))
      throw new RobotsError(`robots.txt disallows ${url}; not crawling.`);
    let res: Page;
    try {
      res = await deps.get(url);
    } catch (e) {
      if (stats.emitted) {
        log(`Stopped at page ${p}: ${errMsg(e)}`);
        return stats;
      }
      throw e;
    }
    stats.pages += 1;
    const page = parseSearchPage(res.html);
    if (!page) {
      if (isBlockPage(res.html))
        throw new Error("Blocked by Yahoo! Auctions (captcha page).");
      throw new Error(`Not a Yahoo! Auctions search page at ${res.url}.`);
    }
    stats.totalResults ??= page.totalResults;
    const fresh = page.items.filter((i) => {
      if (seen.has(i.auctionId)) {
        stats.duplicates += 1;
        return false;
      }
      seen.add(i.auctionId);
      return true;
    });
    const todo = fresh.slice(0, input.maxItems - stats.emitted);
    const scrapedAt = now().toISOString();
    const items = await mapLimit(todo, concurrency, async (s) =>
      toResult(
        s,
        input.includeDetails ? await fetchDetails(s.auctionId) : null,
        {
          searchUrl: url,
          scrapedAt,
          includeDetails: input.includeDetails,
        },
      ),
    );
    for (const item of items) {
      const more = await deps.emit(item);
      stats.emitted += 1;
      if (!more) {
        stats.stopReason = "budget";
        return stats;
      }
      if (stats.emitted >= input.maxItems) {
        stats.stopReason = "maxItems";
        return stats;
      }
    }
    const total = page.totalResults ?? Infinity;
    if (!page.items.length || p * PAGE_SIZE >= total) {
      stats.stopReason = "lastPage";
      return stats;
    }
  }
  stats.stopReason = "lastPage";
  return stats;
}
