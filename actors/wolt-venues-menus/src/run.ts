import { HttpError, type Page } from "./http.js";
import type { NormalizedInput } from "./input.js";
import {
  cityVenues,
  countryVenueSitemaps,
  parseVenuePage,
  SITEMAP_INDEX,
  sitemapCities,
  venueUrl,
  type MenuItem,
  type Venue,
  type VenueRef,
} from "./wolt.js";

export interface VenueResult extends Omit<Venue, "menu"> {
  countryCode: string;
  citySlug: string;
  venueType: "restaurant" | "venue";
  menuItemCount: number;
  menuSections: string[];
  /** Only with Include menus on. */
  menu?: MenuItem[];
  scrapedAt: string;
}

export interface RunDeps {
  get: (url: string) => Promise<Page>;
  /** Push one venue (and charge it plus its menu items). False = stop. */
  emit: (item: VenueResult) => Promise<boolean>;
  log?: (msg: string) => void;
  now?: () => Date;
  /** Parallel venue page requests. Default 3. */
  concurrency?: number;
}

export interface RunStats {
  sitemapsRead: number;
  /** Venues of the city found in the sitemaps. */
  cityVenues: number;
  venuePages: number;
  venueErrors: number;
  missingVenues: number;
  emitted: number;
  menuItems: number;
  /** Set when the city isn't in the country's sitemaps. */
  cityNotFound: string | null;
  stopReason: "done" | "maxVenues" | "budget";
}

const errMsg = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).slice(0, 300);
const isGone = (e: unknown) =>
  e instanceof HttpError && (e.status === 404 || e.status === 410);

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

/** Venues of the input city from the country's venue sitemaps. */
export async function discoverVenues(
  input: NormalizedInput,
  deps: Pick<RunDeps, "get" | "log">,
  stats: RunStats,
): Promise<VenueRef[]> {
  if (!input.city || !input.country) return [];
  const index = await deps.get(SITEMAP_INDEX);
  const maps = countryVenueSitemaps(index.html, input.country);
  if (!maps.length) {
    stats.cityNotFound = `Wolt has no venues sitemap for country "${input.country}".`;
    return [];
  }
  const refs: VenueRef[] = [];
  const cities = new Map<string, number>();
  for (const m of maps) {
    const page = await deps.get(m);
    stats.sitemapsRead += 1;
    refs.push(...cityVenues(page.html, input.city, input.kinds));
    if (!refs.length)
      for (const [c, n] of sitemapCities(page.html))
        cities.set(c, (cities.get(c) ?? 0) + n);
  }
  if (!refs.length) {
    const top = [...cities]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([c]) => c);
    stats.cityNotFound = `No ${input.kinds.join("/")} venues for city "${input.city}" in ${input.country}. Cities with venues: ${top.join(", ")}.`;
  }
  return refs;
}

export async function runVenues(
  input: NormalizedInput,
  deps: RunDeps,
): Promise<RunStats> {
  const log = deps.log ?? (() => {});
  const now = deps.now ?? (() => new Date());
  const concurrency = deps.concurrency ?? 3;
  const stats: RunStats = {
    sitemapsRead: 0,
    cityVenues: 0,
    venuePages: 0,
    venueErrors: 0,
    missingVenues: 0,
    emitted: 0,
    menuItems: 0,
    cityNotFound: null,
    stopReason: "done",
  };

  const discovered = await discoverVenues(input, deps, stats);
  stats.cityVenues = discovered.length;
  if (stats.cityNotFound) log(stats.cityNotFound);
  const todo: VenueRef[] = [];
  const seen = new Set<string>();
  for (const r of [...input.venueRefs, ...discovered]) {
    const k = `${r.country}/${r.kind}/${r.slug}`;
    if (seen.has(k)) continue;
    seen.add(k);
    todo.push(r);
  }

  const fetchVenue = async (r: VenueRef): Promise<VenueResult | null> => {
    const url = venueUrl(r, r.lang || "en");
    stats.venuePages += 1;
    try {
      const page = await deps.get(url);
      const v = parseVenuePage(page.html, url);
      if (!v) throw new Error("no venue data on the page");
      const menu =
        input.maxMenuItemsPerVenue > 0
          ? v.menu.slice(0, input.maxMenuItemsPerVenue)
          : v.menu;
      const { menu: _all, ...rest } = v;
      void _all;
      const result: VenueResult = {
        ...rest,
        countryCode: r.country,
        citySlug: r.city,
        venueType: r.kind,
        menuItemCount: v.menu.length,
        menuSections: [
          ...new Set(
            v.menu.map((m) => m.section).filter((s): s is string => !!s),
          ),
        ],
        scrapedAt: now().toISOString(),
      };
      if (input.includeMenu) result.menu = menu;
      return result;
    } catch (e) {
      stats.venueErrors += 1;
      if (isGone(e)) {
        stats.missingVenues += 1;
        log(`${url}: venue not found (closed or removed); skipped.`);
      } else log(`${url}: ${errMsg(e)}`);
      return null;
    }
  };

  for (let i = 0; i < todo.length;) {
    const room = input.maxVenues - stats.emitted;
    if (room <= 0) break;
    const batch = todo.slice(i, i + Math.min(concurrency * 3, room));
    i += batch.length;
    const results = await mapLimit(batch, concurrency, fetchVenue);
    for (const r of results) {
      if (!r) continue;
      const more = await deps.emit(r);
      stats.emitted += 1;
      stats.menuItems += r.menu?.length ?? 0;
      if (!more) {
        stats.stopReason = "budget";
        return stats;
      }
      if (stats.emitted >= input.maxVenues) {
        stats.stopReason = "maxVenues";
        return stats;
      }
    }
  }
  if (
    todo.length &&
    stats.emitted === 0 &&
    stats.venueErrors > stats.missingVenues
  )
    throw new Error("All venue pages failed.");
  if (!todo.length && stats.cityNotFound) throw new Error(stats.cityNotFound);
  return stats;
}
