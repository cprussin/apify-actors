import { HttpError, type Page } from "./http.js";
import type { NormalizedInput, SearchPlan } from "./input.js";
import {
  BASE_URL,
  isBlockPage,
  listingUrl,
  neighbourhoodSitemaps,
  neighbourhoodsIn,
  parseListingPage,
  parseSearchPage,
  searchUrl,
  type Business,
  type Card,
  type Details,
} from "./quintoandar.js";
import { Robots } from "./robots.js";

export interface ListingResult {
  id: string;
  url: string;
  businessType: Business;
  propertyType: string | null;
  rent: number | null;
  condoFee: number | null;
  iptu: number | null;
  condoIptu: number | null;
  totalCost: number | null;
  salePrice: number | null;
  currency: "BRL";
  area: number | null;
  bedrooms: number | null;
  suites: number | null;
  bathrooms: number | null;
  parkingSpots: number | null;
  floorMin: number | null;
  floorMax: number | null;
  furnished: boolean | null;
  acceptsPets: boolean | null;
  nearSubway: boolean | null;
  street: string | null;
  neighbourhood: string | null;
  region: string | null;
  city: string | null;
  state: string | null;
  zipCode: string | null;
  latitude: number | null;
  longitude: number | null;
  condominiumName: string | null;
  constructionYear: number | null;
  amenities: string[];
  installations: string[];
  shortDescription: string | null;
  description: string | null;
  imageUrl: string | null;
  images: string[];
  forRent: boolean | null;
  forSale: boolean | null;
  publishedAt: string | null;
  firstPublishedAt: string | null;
  searchUrl: string | null;
  scrapedAt: string;
}

export interface RunDeps {
  get: (url: string) => Promise<Page>;
  /** Push one item and charge for it. Return `false` to stop (budget). */
  emit: (item: ListingResult) => Promise<boolean>;
  /** Receives the robots.txt checker once loaded (e.g. for redirects). */
  onRobots?: (allowed: (url: string) => boolean) => void;
  log?: (msg: string) => void;
  now?: () => Date;
  /** Parallel listing page requests. Default 3. */
  detailConcurrency?: number;
  /** Robots token checked besides `*`. */
  robotsAgent?: string;
}

export interface SearchStats {
  search: string;
  pages: number;
  listings: number;
  total: number | null;
  neighbourhoods: number;
  status: "done" | "failed" | "empty" | "stopped";
  error?: string;
}

export interface RunStats {
  pages: number;
  detailPages: number;
  detailErrors: number;
  missingListings: number;
  emitted: number;
  duplicates: number;
  filtered: number;
  searches: SearchStats[];
  stopReason: "done" | "maxItems" | "budget";
}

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
  c: Card | null,
  d: Details | null,
  opts: {
    id: string;
    business: Business;
    url: string;
    searchUrl: string | null;
    scrapedAt: string;
  },
): ListingResult {
  const images = d?.images.length ? d.images : (c?.images ?? []);
  const condoIptu =
    d && (d.condoFee !== null || d.iptu !== null)
      ? (d.condoFee ?? 0) + (d.iptu ?? 0)
      : (c?.condoIptu ?? null);
  return {
    id: opts.id,
    url: opts.url,
    businessType: opts.business,
    propertyType: d?.type ?? c?.type ?? null,
    rent: d ? d.rent : (c?.rent ?? null),
    condoFee: d?.condoFee ?? null,
    iptu: d?.iptu ?? null,
    condoIptu,
    totalCost: d ? d.totalCost : (c?.totalCost ?? null),
    salePrice: d ? d.salePrice : (c?.salePrice ?? null),
    currency: "BRL",
    area: d?.area ?? c?.area ?? null,
    bedrooms: d?.bedrooms ?? c?.bedrooms ?? null,
    suites: d?.suites ?? null,
    bathrooms: d?.bathrooms ?? c?.bathrooms ?? null,
    parkingSpots: d?.parkingSpots ?? c?.parkingSpots ?? null,
    floorMin: d?.floorMin ?? null,
    floorMax: d?.floorMax ?? null,
    furnished: d?.furnished ?? c?.furnished ?? null,
    acceptsPets: d?.acceptsPets ?? null,
    nearSubway: d?.nearSubway ?? null,
    street: d?.street ?? c?.street ?? null,
    neighbourhood: d?.neighbourhood ?? c?.neighbourhood ?? null,
    region: d?.region ?? c?.region ?? null,
    city: d?.city ?? c?.city ?? null,
    state: d?.state ?? null,
    zipCode: d?.zipCode ?? null,
    latitude: d?.latitude ?? null,
    longitude: d?.longitude ?? null,
    condominiumName: d?.condominiumName ?? null,
    constructionYear: d?.constructionYear ?? null,
    amenities: d?.amenities.length ? d.amenities : (c?.amenities ?? []),
    installations: d?.installations.length
      ? d.installations
      : (c?.installations ?? []),
    shortDescription: c?.shortDescription ?? null,
    description: d?.description ?? null,
    imageUrl: images[0] ?? null,
    images,
    forRent: d?.forRent ?? c?.forRent ?? null,
    forSale: d?.forSale ?? c?.forSale ?? null,
    publishedAt: d?.publishedAt ?? null,
    firstPublishedAt: d?.firstPublishedAt ?? null,
    searchUrl: opts.searchUrl,
    scrapedAt: opts.scrapedAt,
  };
}

export async function runListings(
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
    missingListings: 0,
    emitted: 0,
    duplicates: 0,
    filtered: 0,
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

  const fetchDetails = async (
    id: string,
    business: Business,
  ): Promise<{ d: Details; url: string } | null> => {
    stats.detailPages += 1;
    try {
      const res = await get(listingUrl(id, business));
      const d = parseListingPage(res.html, business);
      if (!d) {
        if (isBlockPage(res.html)) throw new Error("Blocked (captcha page).");
        stats.missingListings += 1;
        log(`Listing ${id}: not found (removed or unavailable).`);
        return null;
      }
      return { d, url: res.url };
    } catch (e) {
      stats.detailErrors += 1;
      log(`Listing ${id}: ${errMsg(e)}`);
      return null;
    }
  };

  const emitAll = async (items: ListingResult[], st?: SearchStats) => {
    for (const item of items) {
      const more = await deps.emit(item);
      stats.emitted += 1;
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

  // 1. Listing pages given as start URLs.
  const direct = input.listings.filter((l) => {
    if (seen.has(l.id)) return false;
    seen.add(l.id);
    return true;
  });
  for (let i = 0; i < direct.length;) {
    const batch = direct.slice(
      i,
      i + Math.min(concurrency * 4, input.maxItems - stats.emitted),
    );
    i += batch.length;
    const results = await mapLimit(batch, concurrency, async (l) => {
      const r = await fetchDetails(l.id, l.business);
      return r
        ? toResult(null, r.d, {
            id: l.id,
            business: l.business,
            url: r.url,
            searchUrl: null,
            scrapedAt: now().toISOString(),
          })
        : null;
    });
    if (!(await emitAll(results.filter((r): r is ListingResult => !!r))))
      return stats;
  }

  const keep = (c: Card, business: Business) => {
    const p = business === "buy" ? c.salePrice : c.rent;
    const ok =
      (input.minPrice === null || (p !== null && p >= input.minPrice)) &&
      (input.maxPrice === null || (p !== null && p <= input.maxPrice)) &&
      (input.minBedrooms === null ||
        (c.bedrooms !== null && c.bedrooms >= input.minBedrooms));
    if (!ok) stats.filtered += 1;
    return ok;
  };

  /** One SRP; returns false to stop everything. */
  const crawlPage = async (
    s: SearchPlan,
    location: string,
    st: SearchStats,
  ): Promise<boolean> => {
    const url = searchUrl(s.business, location);
    const res = await get(url);
    stats.pages += 1;
    st.pages += 1;
    const page = parseSearchPage(res.html, s.business);
    if (!page) {
      if (isBlockPage(res.html)) throw new Error("Blocked (captcha page).");
      throw new Error(`Not a QuintoAndar search page at ${res.url}.`);
    }
    if (location === s.location) st.total = page.total;
    const fresh = page.cards.filter((c) => {
      if (seen.has(c.id)) {
        stats.duplicates += 1;
        return false;
      }
      seen.add(c.id);
      return keep(c, s.business);
    });
    const todo = fresh.slice(0, input.maxItems - stats.emitted);
    const scrapedAt = now().toISOString();
    const items = await mapLimit(todo, concurrency, async (c) => {
      const r = input.includeDetails
        ? await fetchDetails(c.id, s.business)
        : null;
      return toResult(c, r?.d ?? null, {
        id: c.id,
        business: s.business,
        url: r?.url ?? listingUrl(c.id, s.business),
        searchUrl: url,
        scrapedAt,
      });
    });
    return emitAll(items, st);
  };

  // Neighbourhood SRPs from the sitemap, loaded once per business type.
  let index: Promise<string> | null = null;
  const hoods = new Map<Business, Promise<string[]>>();
  const neighbourhoodSlugs = (b: Business): Promise<string[]> => {
    let p = hoods.get(b);
    if (!p) {
      p = (async () => {
        index ??= get(`${BASE_URL}/sitemap-v3.xml`).then((r) => r.html);
        const parts = neighbourhoodSitemaps(await index, b);
        const out: string[] = [];
        for (const part of parts) {
          const xml = (await get(part)).html;
          out.push(xml);
        }
        return out;
      })();
      hoods.set(b, p);
    }
    return p;
  };

  // 2. Searches.
  for (const s of input.searches) {
    const st: SearchStats = {
      search: `${s.business} ${s.location}`,
      pages: 0,
      listings: 0,
      total: null,
      neighbourhoods: 0,
      status: "done",
    };
    stats.searches.push(st);
    try {
      if (!(await crawlPage(s, s.location, st))) break;
      if (input.includeNeighbourhoods) {
        const xmls = await neighbourhoodSlugs(s.business);
        const slugs = [
          ...new Set(
            xmls.flatMap((x) => neighbourhoodsIn(x, s.business, s.location)),
          ),
        ];
        st.neighbourhoods = slugs.length;
        let stop = false;
        for (const slug of slugs) {
          if (!allowed(searchUrl(s.business, slug))) continue;
          try {
            if (!(await crawlPage(s, slug, st))) {
              stop = true;
              break;
            }
          } catch (e) {
            if (e instanceof HttpError && e.status === 404) continue;
            throw e;
          }
        }
        if (stop) break;
      }
    } catch (e) {
      st.status = st.listings ? "stopped" : "failed";
      st.error = errMsg(e);
      log(`${st.search}: ${st.error}`);
      continue;
    }
    if (!st.listings) {
      st.status = "empty";
      log(`${st.search}: no listings found.`);
    }
  }
  if (stats.stopReason !== "done")
    for (const st of stats.searches)
      if (st.status === "done" && st.listings === 0) st.status = "stopped";
  const failed = stats.searches.filter((s) => s.status === "failed");
  if (failed.length && stats.emitted === 0)
    throw new Error(
      `All searches failed: ${[...new Set(failed.map((f) => f.error))].join("; ")}`,
    );
  if (
    direct.length &&
    !input.searches.length &&
    stats.emitted === 0 &&
    stats.detailErrors
  )
    throw new Error("All listing pages failed.");
  return stats;
}
