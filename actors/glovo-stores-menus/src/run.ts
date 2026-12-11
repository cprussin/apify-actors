import {
  categoryUrl,
  cityUrl,
  etaMinutes,
  parseCategoryPage,
  parseCityCategories,
  parseStorePage,
  percent,
  storeUrl,
  type CityCategory,
  type ListingStore,
  type MenuItem,
  type Place,
  type StorePage,
} from "./glovo.js";
import { HttpError, type Page } from "./http.js";
import type { NormalizedInput } from "./input.js";

export interface StoreResult {
  storeId: string;
  name: string | null;
  slug: string;
  url: string;
  city: string | null;
  citySlug: string;
  cityCode: string | null;
  countryCode: string;
  category: string | null;
  categoryId: number | null;
  storeType: string | null;
  cuisine: string | null;
  cuisines: string[];
  rating: number | null;
  ratingText: string | null;
  ratingVotes: string | null;
  isOpen: boolean | null;
  eta: string | null;
  etaMinMinutes: number | null;
  etaMaxMinutes: number | null;
  deliveryFee: number | null;
  deliveryFeeText: string | null;
  deliveryFeeNowText: string | null;
  serviceFee: number | null;
  currency: string | null;
  promotions: string[];
  isNew: boolean | null;
  isTopRated: boolean | null;
  isSponsored: boolean | null;
  imageUrl: string | null;
  logoUrl: string | null;
  menuItemCount?: number;
  menuSections?: string[];
  menu?: MenuItem[];
  listingUrl: string | null;
  scrapedAt: string;
}

export interface RunDeps {
  get: (url: string) => Promise<Page>;
  /**
   * Push one store (and charge it plus its menu items). Return `false` to
   * stop (budget reached).
   */
  emit: (item: StoreResult) => Promise<boolean>;
  log?: (msg: string) => void;
  now?: () => Date;
  /** Parallel store page requests. Default 3. */
  concurrency?: number;
}

export interface ListingStats {
  listing: string;
  pages: number;
  stores: number;
  totalStores: number | null;
  status: "done" | "failed" | "empty" | "notFound";
  error?: string;
}

export interface RunStats {
  listingPages: number;
  storePages: number;
  storeErrors: number;
  missingStores: number;
  emitted: number;
  menuItems: number;
  listings: ListingStats[];
  stopReason: "done" | "maxStores" | "budget";
}

const errMsg = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).slice(0, 300);
const isGone = (e: unknown) =>
  e instanceof HttpError && (e.status === 404 || e.status === 410);

/** Category names users type -> Glovo category id (same in every country). */
const CATEGORY_IDS: [RegExp, number][] = [
  [/^(food|restaurants?|meals?|comida|cibo|comer|jedzenie|mancare)$/, 1],
  [
    /^(groceries|grocery|supermarkets?|supermercados?|spesa|mercearia|zakupy|cumparaturi)$/,
    4,
  ],
  [/^(shops?|stores?|retail|tiendas|negozi|lojas|sklepy|magazine)$/, 22],
];
const PHARMACY = /pharm|farm|beaut|bellez|bellezza|beleza|uroda|frumusete/;

/** Finds a city category by a user-typed name ("groceries"). */
export function resolveCategory(
  name: string,
  cats: CityCategory[],
): string | null {
  const id = CATEGORY_IDS.find(([re]) => re.test(name))?.[1];
  if (id !== undefined) {
    return cats.find((c) => c.id === id)?.slug ?? `c_${id}`;
  }
  const base = (c: CityCategory) => c.slug.replace(/_\d+$/, "");
  const hit =
    cats.find((c) => base(c) === name) ??
    cats.find((c) => base(c).startsWith(name) || base(c).includes(name)) ??
    (PHARMACY.test(name) ? cats.find((c) => PHARMACY.test(c.slug)) : undefined);
  return hit?.slug ?? null;
}

export function toResult(
  place: Place,
  slug: string,
  l: ListingStore | null,
  s: StorePage | null,
  ctx: {
    category: string | null;
    categoryId: number | null;
    city: string | null;
    listingUrl: string | null;
    includeMenu: boolean;
    scrapedAt: string;
  },
): StoreResult {
  const eta = etaMinutes(l?.eta);
  const ratingText = l?.ratingText ?? s?.ratingText ?? null;
  const menu = s?.menu ?? [];
  const currency =
    l?.currency ?? menu.find((m) => m.currency)?.currency ?? null;
  const r: StoreResult = {
    storeId: l?.id ?? s?.id ?? "",
    name: l?.name ?? s?.name ?? null,
    slug: s?.slug ?? slug,
    url: storeUrl(place, s?.slug ?? slug),
    city: ctx.city,
    citySlug: place.city,
    cityCode: s?.cityCode ?? null,
    countryCode: place.countryCode.toUpperCase(),
    category: ctx.category,
    categoryId: s?.categoryId ?? ctx.categoryId,
    storeType: s?.storeType ?? null,
    cuisine: l?.cuisine ?? s?.cuisines[0] ?? null,
    cuisines: s?.cuisines.length ? s.cuisines : l?.cuisine ? [l.cuisine] : [],
    rating: percent(ratingText),
    ratingText,
    ratingVotes: l?.ratingVotes ?? null,
    isOpen: s?.isOpen ?? (l?.status ? l.status === "OPEN" : null),
    eta: l?.eta ?? null,
    etaMinMinutes: eta?.[0] ?? null,
    etaMaxMinutes: eta?.[1] ?? null,
    deliveryFee: l?.deliveryFee ?? s?.deliveryFee ?? null,
    deliveryFeeText: l?.deliveryFeeText ?? null,
    deliveryFeeNowText: l?.deliveryFeeNowText ?? null,
    serviceFee: s?.serviceFee ?? null,
    currency,
    promotions: l?.promotions ?? [],
    isNew: l?.isNew ?? null,
    isTopRated: l?.isTopRated ?? null,
    isSponsored: l?.isSponsored ?? null,
    imageUrl: l?.imageUrl ?? s?.imageUrl ?? null,
    logoUrl: l?.logoUrl ?? null,
    listingUrl: ctx.listingUrl,
    scrapedAt: ctx.scrapedAt,
  };
  if (ctx.includeMenu) {
    r.menuItemCount = menu.length;
    r.menuSections = [
      ...new Set(menu.map((m) => m.section).filter((x): x is string => !!x)),
    ];
    r.menu = menu;
  }
  return r;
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

class CityNotFound extends Error {}

export async function runStores(
  input: NormalizedInput,
  deps: RunDeps,
): Promise<RunStats> {
  const log = deps.log ?? (() => {});
  const now = deps.now ?? (() => new Date());
  const concurrency = deps.concurrency ?? 3;
  const stats: RunStats = {
    listingPages: 0,
    storePages: 0,
    storeErrors: 0,
    missingStores: 0,
    emitted: 0,
    menuItems: 0,
    listings: [],
    stopReason: "done",
  };
  const seen = new Set<string>();
  const remaining = () => input.maxStores - stats.emitted;

  const fetchStore = async (url: string): Promise<StorePage | null> => {
    stats.storePages += 1;
    try {
      const page = await deps.get(url);
      const s = parseStorePage(page.html);
      if (!s) {
        stats.missingStores += 1;
        log(`${url}: not a Glovo store page (closed or removed store?).`);
      }
      return s;
    } catch (e) {
      stats.storeErrors += 1;
      if (isGone(e)) stats.missingStores += 1;
      log(`${url}: ${errMsg(e)}`);
      return null;
    }
  };

  const emitAll = async (items: StoreResult[], st?: ListingStats) => {
    for (const item of items) {
      if (remaining() <= 0) {
        stats.stopReason = "maxStores";
        return false;
      }
      const more = await deps.emit(item);
      stats.emitted += 1;
      stats.menuItems += item.menu?.length ?? 0;
      if (st) st.stores += 1;
      if (!more) {
        stats.stopReason = "budget";
        return false;
      }
    }
    if (remaining() <= 0) {
      stats.stopReason = "maxStores";
      return false;
    }
    return true;
  };

  // 1. Store URLs.
  const direct = input.storeUrls.filter((s) => {
    if (seen.has(s.url)) return false;
    seen.add(s.url);
    return true;
  });
  for (let i = 0; i < direct.length && remaining() > 0;) {
    const batch = direct.slice(i, i + Math.min(concurrency * 4, remaining()));
    i += batch.length;
    const items = await mapLimit(batch, concurrency, async (d) => {
      const s = await fetchStore(d.url);
      if (!s) return null;
      seen.add(s.id);
      return toResult(d.place, d.slug, null, s, {
        category: null,
        categoryId: s.categoryId,
        city: null,
        listingUrl: null,
        includeMenu: input.includeMenu,
        scrapedAt: now().toISOString(),
      });
    });
    if (!(await emitAll(items.filter((x): x is StoreResult => !!x))))
      return stats;
  }
  if (
    direct.length &&
    !stats.emitted &&
    stats.storeErrors > stats.missingStores &&
    !input.categories.length
  )
    throw new Error("All store pages failed.");

  // 2. Categories.
  const cityCats = new Map<string, Promise<CityCategory[]>>();
  const categoriesOf = (p: Place) => {
    const key = cityUrl(p);
    let c = cityCats.get(key);
    if (!c) {
      c = deps.get(key).then((page) => {
        stats.listingPages += 1;
        // Glovo redirects unknown cities to the country page.
        if (!new URL(page.url).pathname.includes(`/${p.city}`))
          throw new CityNotFound(
            `City "${p.city}" not found on Glovo ${p.countryCode.toUpperCase()} (redirected to ${page.url}). Use the city slug from a Glovo URL, e.g. madrid, barcelona, milano, lisboa, warszawa.`,
          );
        return parseCityCategories(page.html, p);
      });
      cityCats.set(key, c);
    }
    return c;
  };

  const plans: { place: Place; category: string; type: string | null }[] = [];
  for (const c of input.categories) {
    if (c.category) {
      plans.push({ place: c.place, category: c.category, type: c.type });
      continue;
    }
    let cats: CityCategory[];
    try {
      cats = await categoriesOf(c.place);
    } catch (e) {
      stats.listings.push({
        listing: cityUrl(c.place),
        pages: 0,
        stores: 0,
        totalStores: null,
        status: e instanceof CityNotFound ? "notFound" : "failed",
        error: errMsg(e),
      });
      log(errMsg(e));
      continue;
    }
    if (c.name === "*") {
      if (!cats.length) log(`${cityUrl(c.place)}: no categories found.`);
      for (const cat of cats)
        plans.push({ place: c.place, category: cat.slug, type: null });
      continue;
    }
    const slug = resolveCategory(c.name!, cats);
    if (slug) plans.push({ place: c.place, category: slug, type: null });
    else {
      const msg = `Category "${c.name}" not found in ${c.place.city}. Available: ${cats.map((x) => x.slug).join(", ") || "none"}.`;
      log(msg);
      stats.listings.push({
        listing: `${cityUrl(c.place)} ${c.name}`,
        pages: 0,
        stores: 0,
        totalStores: null,
        status: "notFound",
        error: msg,
      });
    }
  }

  const runListing = async (
    plan: (typeof plans)[number],
    st: ListingStats,
  ): Promise<boolean> => {
    const base = categoryUrl(plan.place, plan.category);
    const urls = [plan.type ? `${base}?type=${plan.type}` : base];
    for (let u = 0; u < urls.length; u++) {
      const url = urls[u]!;
      let page: Page;
      try {
        page = await deps.get(url);
      } catch (e) {
        if (u > 0) {
          log(`${url}: ${errMsg(e)}`);
          continue;
        }
        throw e;
      }
      stats.listingPages += 1;
      st.pages += 1;
      const parsed = parseCategoryPage(page.html);
      if (!parsed) {
        if (u > 0) continue;
        if (!new URL(page.url).pathname.includes(`/${plan.place.city}/`))
          throw new CityNotFound(
            `City "${plan.place.city}" not found on Glovo ${plan.place.countryCode.toUpperCase()} (redirected to ${page.url}).`,
          );
        throw new Error(`Not a Glovo category page (no store list): ${url}`);
      }
      if (u === 0) {
        st.totalStores = parsed.totalStores;
        // Glovo renders at most 50 stores per list; cuisine filters reach more.
        if (
          input.includeCuisineFilters &&
          !plan.type &&
          (parsed.totalStores ?? 0) > parsed.stores.length
        )
          for (const f of parsed.filters) urls.push(`${base}?type=${f.type}`);
      }
      const fresh = parsed.stores.filter((s) => {
        if (seen.has(s.id)) return false;
        seen.add(s.id);
        return true;
      });
      for (let i = 0; i < fresh.length && remaining() > 0;) {
        const batch = fresh.slice(
          i,
          i + Math.min(concurrency * 4, remaining()),
        );
        i += batch.length;
        const items = await mapLimit(batch, concurrency, async (l) => {
          const s = input.includeMenu
            ? await fetchStore(storeUrl(plan.place, l.slug))
            : null;
          return toResult(plan.place, l.slug, l, s, {
            category: parsed.categoryTitle,
            categoryId: parsed.categoryId,
            city: parsed.cityName,
            listingUrl: url,
            includeMenu: input.includeMenu,
            scrapedAt: now().toISOString(),
          });
        });
        if (!(await emitAll(items, st))) return false;
      }
    }
    return true;
  };

  for (const plan of plans) {
    if (remaining() <= 0) break;
    const listing =
      categoryUrl(plan.place, plan.category).replace(/^https:\/\//, "") +
      (plan.type ? `?type=${plan.type}` : "");
    const st: ListingStats = {
      listing,
      pages: 0,
      stores: 0,
      totalStores: null,
      status: "done",
    };
    stats.listings.push(st);
    try {
      if (!(await runListing(plan, st))) break;
    } catch (e) {
      st.status =
        e instanceof CityNotFound || isGone(e) ? "notFound" : "failed";
      st.error = errMsg(e);
      log(`${listing}: ${st.error}`);
      continue;
    }
    if (!st.stores) {
      st.status = "empty";
      log(`${listing}: no stores.`);
    }
  }

  const failed = stats.listings.filter((l) => l.status === "failed");
  if (failed.length && !stats.emitted)
    throw new Error(
      `All listings failed: ${[...new Set(failed.map((f) => f.error))].join("; ")}`,
    );
  return stats;
}
