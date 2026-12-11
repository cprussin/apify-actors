import {
  countrySitemaps,
  LocStream,
  parseVenuePage,
  SITEMAP_INDEX,
  slugHasCity,
  slugify,
  venueSlug,
  venueUrl,
  type Venue,
} from "./fresha.js";
import { HttpError, type Page } from "./http.js";
import type { NormalizedInput } from "./input.js";

export interface VenueResult extends Venue {
  scrapedAt: string;
}

export interface RunDeps {
  get: (url: string) => Promise<Page>;
  /** Streams a (large) text resource in chunks. */
  stream: (url: string) => AsyncIterable<string>;
  /** Push one item and charge for it. Return `false` to stop (budget). */
  emit: (item: VenueResult) => Promise<boolean>;
  log?: (msg: string) => void;
  now?: () => Date;
  /** Parallel venue page requests. Default 3. */
  concurrency?: number;
}

export interface RunStats {
  sitemaps: number;
  sitemapUrls: number;
  venuePages: number;
  venueErrors: number;
  missing: number;
  /** cityFilter: venues whose URL matched but whose address is elsewhere. */
  otherCity: number;
  emitted: number;
  stopReason: "done" | "maxItems" | "budget";
}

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

/** True if the venue's address is in `city` (a slug). */
export function inCity(v: Venue, city: string): boolean {
  // Not the street ("67 London Road, Brighton"): locality and areas only.
  const where = slugify(
    [v.city ?? v.address, v.region, ...v.neighborhoods]
      .filter(Boolean)
      .join(" "),
  );
  return slugHasCity(where, city);
}

export async function runVenues(
  input: NormalizedInput,
  deps: RunDeps,
): Promise<RunStats> {
  const log = deps.log ?? (() => {});
  const now = deps.now ?? (() => new Date());
  const concurrency = deps.concurrency ?? 3;
  const stats: RunStats = {
    sitemaps: 0,
    sitemapUrls: 0,
    venuePages: 0,
    venueErrors: 0,
    missing: 0,
    otherCity: 0,
    emitted: 0,
    stopReason: "done",
  };
  const seen = new Set<string>();
  const remaining = () => input.maxItems - stats.emitted;

  const fetchVenue = async (slug: string): Promise<VenueResult | null> => {
    const url = venueUrl(slug);
    stats.venuePages += 1;
    try {
      const page = await deps.get(url);
      const v = parseVenuePage(page.html, url);
      if (!v) {
        stats.missing += 1;
        log(`${url}: no venue data (removed venue?); skipped.`);
        return null;
      }
      return { ...v, scrapedAt: now().toISOString() };
    } catch (e) {
      stats.venueErrors += 1;
      if (isGone(e)) {
        stats.missing += 1;
        log(`${url}: venue not found; skipped.`);
      } else log(`${url}: ${errMsg(e)}`);
      return null;
    }
  };

  /** Fetches and emits a batch of venues; false = stop. */
  const processBatch = async (slugs: string[], city: string | null) => {
    const items = await mapLimit(slugs, concurrency, fetchVenue);
    for (const item of items) {
      if (!item) continue;
      if (city && !inCity(item, city)) {
        stats.otherCity += 1;
        continue;
      }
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

  // 1. Venue URLs.
  const direct = input.venueSlugs.filter((s) => !seen.has(s) && seen.add(s));
  for (let i = 0; i < direct.length && remaining() > 0;) {
    const batch = direct.slice(i, i + Math.min(concurrency * 4, remaining()));
    i += batch.length;
    if (!(await processBatch(batch, null))) return stats;
  }
  if (
    direct.length &&
    !stats.emitted &&
    stats.venueErrors > stats.missing &&
    !input.countryCode
  )
    throw new Error("All venue pages failed.");
  if (!input.countryCode) return stats;

  // 2. The country's venue sitemaps, streamed.
  const index = await deps.get(SITEMAP_INDEX);
  stats.sitemaps += 1;
  const maps = countrySitemaps(index.html).get(input.countryCode) ?? [];
  if (!maps.length)
    throw new Error(
      `Fresha has no venue sitemap for country "${input.countryCode}". Use a 2-letter ISO code such as gb, us, au, ca, ae, de, nl or za.`,
    );
  const batchSize = () =>
    // With a city filter some pages are elsewhere: fetch a few extra.
    Math.max(1, Math.min(concurrency * 4, remaining() + (input.city ? 2 : 0)));
  for (const sm of maps) {
    stats.sitemaps += 1;
    const locs = new LocStream();
    let batch: string[] = [];
    for await (const chunk of deps.stream(sm)) {
      for (const url of locs.push(chunk)) {
        stats.sitemapUrls += 1;
        const slug = venueSlug(url);
        if (!slug || seen.has(slug)) continue;
        if (input.city && !slugHasCity(slug, input.city)) continue;
        seen.add(slug);
        batch.push(slug);
        if (batch.length >= batchSize()) {
          if (!(await processBatch(batch, input.city))) return stats;
          batch = [];
        }
      }
    }
    if (batch.length && !(await processBatch(batch, input.city))) return stats;
  }
  if (input.city && !stats.emitted)
    log(
      `No venues found in "${input.city}" (${stats.sitemapUrls} venues in ${input.countryCode.toUpperCase()} checked). Use the city name as it appears in Fresha venue URLs, e.g. london, manchester.`,
    );
  return stats;
}
