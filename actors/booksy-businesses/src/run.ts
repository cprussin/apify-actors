import {
  listingUrl,
  parseBusinessPage,
  parseBusinessUrl,
  parseListingPage,
  SITEMAP_INDEX,
  sitemapLocs,
  toBusiness,
  type Business,
} from "./booksy.js";
import { HttpError, type Page } from "./http.js";
import type { NormalizedInput } from "./input.js";

export interface BusinessResult extends Business {
  listingUrl: string | null;
  scrapedAt: string;
}

export interface RunDeps {
  get: (url: string) => Promise<Page>;
  /** Push one item and charge for it. Return `false` to stop (budget). */
  emit: (item: BusinessResult) => Promise<boolean>;
  log?: (msg: string) => void;
  now?: () => Date;
  /** Parallel business page requests. Default 3. */
  concurrency?: number;
}

export interface RunStats {
  listingPages: number;
  sitemaps: number;
  businessPages: number;
  businessErrors: number;
  missing: number;
  emitted: number;
  /** Where the businesses came from. */
  mode: string[];
  stopReason: "done" | "maxItems" | "budget";
}

/** Booksy lists 20 businesses per page and up to 10,000 per listing. */
export const MAX_LISTING_PAGES = 500;

const errMsg = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).slice(0, 300);
const isGone = (e: unknown) =>
  e instanceof HttpError && (e.status === 404 || e.status === 410);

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

export class NotFoundError extends Error {}

export async function runBusinesses(
  input: NormalizedInput,
  deps: RunDeps,
): Promise<RunStats> {
  const log = deps.log ?? (() => {});
  const now = deps.now ?? (() => new Date());
  const concurrency = deps.concurrency ?? 3;
  const stats: RunStats = {
    listingPages: 0,
    sitemaps: 0,
    businessPages: 0,
    businessErrors: 0,
    missing: 0,
    emitted: 0,
    mode: [],
    stopReason: "done",
  };
  const seen = new Set<string>();
  const remaining = () => input.maxItems - stats.emitted;
  const opts = (locale: string) => ({
    locale,
    includeServices: input.includeServices,
    country: input.country,
  });

  const emitAll = async (items: (BusinessResult | null)[]) => {
    for (const item of items) {
      if (!item) continue;
      if (remaining() <= 0) break;
      const more = await deps.emit(item);
      stats.emitted += 1;
      if (!more) {
        stats.stopReason = "budget";
        return false;
      }
    }
    if (remaining() <= 0) {
      stats.stopReason = "maxItems";
      return false;
    }
    return true;
  };

  const fetchBusiness = async (
    url: string,
    locale: string,
    listing: string | null,
  ): Promise<BusinessResult | null> => {
    stats.businessPages += 1;
    try {
      const page = await deps.get(url);
      const b = parseBusinessPage(page.html, opts(locale));
      if (!b) {
        stats.missing += 1;
        log(`${url}: not a Booksy business page; skipped.`);
        return null;
      }
      return { ...b, listingUrl: listing, scrapedAt: now().toISOString() };
    } catch (e) {
      stats.businessErrors += 1;
      if (isGone(e)) {
        stats.missing += 1;
        log(`${url}: business not found (removed?); skipped.`);
      } else log(`${url}: ${errMsg(e)}`);
      return null;
    }
  };

  /** Fetches business pages in batches and emits them; false = stop. */
  const emitPages = async (
    urls: { url: string; locale: string; id: string }[],
    listing: string | null,
  ) => {
    const todo = urls.filter((u) => {
      if (seen.has(u.id)) return false;
      seen.add(u.id);
      return true;
    });
    for (let i = 0; i < todo.length && remaining() > 0;) {
      const batch = todo.slice(i, i + Math.min(concurrency * 4, remaining()));
      i += batch.length;
      const items = await mapLimit(batch, concurrency, (u) =>
        fetchBusiness(u.url, u.locale, listing),
      );
      if (!(await emitAll(items))) return false;
    }
    return true;
  };

  // 1. Business URLs.
  if (input.businessUrls.length) {
    stats.mode.push("business URLs");
    const ok = await emitPages(input.businessUrls, null);
    if (
      !stats.emitted &&
      stats.businessErrors > stats.missing &&
      !input.listingUrls.length &&
      !input.category &&
      !input.city
    )
      throw new Error("All business pages failed.");
    if (!ok) return stats;
  }

  // 2. Listings (category pages, optionally in a city).
  const runListing = async (
    locale: string,
    category: string,
    city: string | null,
    startPage: number,
  ) => {
    for (let p = startPage; p < startPage + MAX_LISTING_PAGES; p++) {
      const url = listingUrl(locale, category, city, p);
      let page: Page;
      try {
        page = await deps.get(url);
      } catch (e) {
        if (isGone(e) && p === startPage)
          throw new NotFoundError(
            `Category "${category}" not found on Booksy (${url}). Use the category slug from a Booksy URL, e.g. barber-shop, hair-salon, nail-salon.`,
          );
        throw e;
      }
      stats.listingPages += 1;
      // Booksy redirects an unknown city to the country-wide category page.
      if (city && !new URL(page.url).pathname.includes(`/${city}`))
        throw new NotFoundError(
          `City "${city}" not found for category "${category}" (redirected to ${page.url}).`,
        );
      const parsed = parseListingPage(page.html);
      if (!parsed) throw new Error(`Not a Booksy category page: ${url}`);
      const fresh = parsed.businesses.filter((b) => {
        const id = String(b.id ?? "");
        if (!id || seen.has(id)) return false;
        if (b.isBListing === true && !input.includeUnclaimed) return false;
        return true;
      });
      if (input.includeServices) {
        // Listings show only 3 services: open each business page.
        const urls = fresh
          .map((b) => {
            const path = typeof b.url === "string" ? b.url : "";
            return {
              url: `https://booksy.com/${locale}/${path}`,
              locale,
              id: String(b.id),
            };
          })
          .filter((u) => !u.url.endsWith("/"));
        if (!(await emitPages(urls, url))) return false;
      } else {
        const items = fresh.slice(0, remaining()).map((b) => {
          seen.add(String(b.id));
          const r = toBusiness(b, opts(locale));
          return r
            ? { ...r, listingUrl: url, scrapedAt: now().toISOString() }
            : null;
        });
        if (!(await emitAll(items))) return false;
      }
      const pages = parsed.total === null ? null : Math.ceil(parsed.total / 20);
      if (!parsed.businesses.length || (pages !== null && p >= pages)) break;
    }
    return true;
  };

  for (const l of input.listingUrls) {
    stats.mode.push(`listing ${l.url}`);
    try {
      if (!(await runListing(l.locale, l.category, l.city, l.page)))
        return stats;
    } catch (e) {
      log(errMsg(e));
      if (!(e instanceof NotFoundError) && !stats.emitted) throw e;
    }
  }

  // Sitemaps of the country (business pages, category/city pages).
  let index: string[] | null = null;
  const sitemapIndex = async () => {
    if (!index) {
      index = sitemapLocs((await deps.get(SITEMAP_INDEX)).html);
      stats.sitemaps += 1;
    }
    return index;
  };
  const countrySitemaps = async (kind: "business" | "category_C") =>
    (await sitemapIndex()).filter((u) =>
      new RegExp(`/sitemap/${input.country}/sitemap_${kind}_`).test(u),
    );

  /** City slug -> "<id>_<slug>", from the category/city sitemaps. */
  const resolveCity = async (city: string): Promise<string | null> => {
    if (/^\d+_/.test(city)) return city;
    let any: string | null = null;
    for (const sm of await countrySitemaps("category_C")) {
      const xml = (await deps.get(sm)).html;
      stats.sitemaps += 1;
      for (const loc of sitemapLocs(xml)) {
        const m = /\/s\/([a-z0-9-]+)\/(\d+)_([a-z0-9-]+)$/.exec(loc);
        if (!m || m[3] !== city) continue;
        if (!input.category || m[1] === input.category)
          return `${m[2]}_${city}`;
        any ??= `${m[2]}_${city}`;
      }
      if (any) return any;
    }
    return any;
  };

  if (input.category) {
    let city: string | null = null;
    if (input.city) {
      city = await resolveCity(input.city);
      if (!city)
        throw new Error(
          `City "${input.city}" not found in Booksy ${input.country.toUpperCase()}. Use the city slug from a Booksy URL (e.g. new-york-city, or 30067_new-york-city).`,
        );
    }
    stats.mode.push(`listing ${input.category}${city ? ` in ${city}` : ""}`);
    try {
      await runListing(input.locale, input.category, city, 1);
    } catch (e) {
      if (e instanceof NotFoundError && stats.emitted) log(errMsg(e));
      else throw e;
    }
    return stats;
  }

  if (!input.city && (input.businessUrls.length || input.listingUrls.length))
    return stats;

  // 3. No category: business sitemaps of the country, filtered by city.
  const cityId = input.city?.match(/^(\d+)_/)?.[1] ?? null;
  const citySlug = input.city?.replace(/^\d+_/, "") ?? null;
  stats.mode.push(
    `sitemaps ${input.country}${citySlug ? ` city ${citySlug}` : ""}`,
  );
  const maps = (await countrySitemaps("business")).sort((a, b) => {
    // Unclaimed listings (B) last; skipped unless asked for.
    const rank = (u: string) => (/_B_\d+\.xml/.test(u) ? 1 : 0);
    return rank(a) - rank(b);
  });
  for (const sm of maps) {
    if (/_B_\d+\.xml/.test(sm) && !input.includeUnclaimed) continue;
    const xml = (await deps.get(sm)).html;
    stats.sitemaps += 1;
    const urls = sitemapLocs(xml)
      .map((loc) => parseBusinessUrl(loc))
      .filter(
        (b): b is NonNullable<typeof b> =>
          !!b &&
          (!citySlug ||
            (cityId ? b.cityId === cityId : b.citySlug === citySlug)),
      );
    if (!(await emitPages(urls, null))) return stats;
  }
  if (citySlug && !stats.emitted)
    log(
      `No businesses found in "${input.city}". Use the city slug from a Booksy URL, e.g. new-york-city.`,
    );
  return stats;
}
