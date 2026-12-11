/**
 * Booksy page parsing. Business and listing pages are Nuxt 3 apps: the page
 * data is a devalue-serialized array in `<script id="__NUXT_DATA__">`, plus a
 * schema.org JSON-LD block on business pages.
 */

export const BASE_URL = "https://booksy.com";
export const USER_AGENT =
  "Mozilla/5.0 (compatible; booksy-businesses/0.1; +https://apify.com/cprussin/booksy-businesses)";
export const SITEMAP_INDEX = `${BASE_URL}/sitemap/sitemap_index.xml`;

/** Country code -> Booksy URL locale. */
export const LOCALES: Record<string, string> = {
  us: "en-us",
  gb: "en-gb",
  ie: "en-ie",
  ca: "en-ca",
  au: "en-au",
  za: "en-za",
  pl: "pl-pl",
  es: "es-es",
  mx: "es-mx",
  ar: "es-ar",
  cl: "es-cl",
  co: "es-co",
  br: "pt-br",
  pt: "pt-pt",
  fr: "fr-fr",
};
export const COUNTRIES = Object.keys(LOCALES);

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim() : null;
const num = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

// ------------------------------------------------------------ Nuxt data

const WRAPPERS = new Set([
  "Reactive",
  "ShallowReactive",
  "Ref",
  "ShallowRef",
  "EmptyRef",
  "EmptyShallowRef",
  "NuxtError",
]);

/**
 * Revives a devalue `stringify` payload (the format of `__NUXT_DATA__`): a
 * flat array where objects and arrays hold indexes into it.
 */
export function unflatten(flat: unknown[]): unknown {
  const cache = new Map<number, unknown>();
  const revive = (i: number): unknown => {
    if (i < 0) return i === -3 ? NaN : null; // -1 undefined, -2 hole, ...
    if (cache.has(i)) return cache.get(i);
    const v = flat[i];
    if (Array.isArray(v)) {
      const tag = typeof v[0] === "string" ? v[0] : null;
      if (tag && WRAPPERS.has(tag)) {
        cache.set(i, null);
        const r = typeof v[1] === "number" ? revive(v[1]) : null;
        cache.set(i, r);
        return r;
      }
      if (tag === "Date" || tag === "BigInt" || tag === "RegExp") return v[1];
      if (tag === "Set") {
        const out: unknown[] = [];
        cache.set(i, out);
        for (const x of v.slice(1))
          out.push(typeof x === "number" ? revive(x) : x);
        return out;
      }
      if (tag === "Map" || tag === "null") {
        const out: Obj = {};
        cache.set(i, out);
        for (let k = 1; k + 1 < v.length; k += 2)
          out[String(revive(v[k] as number))] = revive(v[k + 1] as number);
        return out;
      }
      const out: unknown[] = [];
      cache.set(i, out);
      for (const x of v) out.push(typeof x === "number" ? revive(x) : x);
      return out;
    }
    if (isObj(v)) {
      const out: Obj = {};
      cache.set(i, out);
      for (const [k, x] of Object.entries(v))
        out[k] = typeof x === "number" ? revive(x) : x;
      return out;
    }
    return v;
  };
  return flat.length ? revive(0) : null;
}

/** The page's Nuxt `data` record (keyed by fetch key), or null. */
export function nuxtData(html: string): Obj | null {
  const m = /<script[^>]*id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(
    html,
  );
  if (!m) return null;
  try {
    const flat = JSON.parse(m[1]!) as unknown;
    if (!Array.isArray(flat)) return null;
    const root = unflatten(flat);
    return isObj(root) && isObj(root.data) ? root.data : null;
  } catch {
    return null;
  }
}

/** All JSON-LD objects on a page (arrays and @graph flattened). */
export function jsonLd(html: string): Obj[] {
  const out: Obj[] = [];
  const re =
    /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g;
  for (const m of html.matchAll(re)) {
    try {
      const v = JSON.parse(m[1]!) as unknown;
      for (const x of Array.isArray(v) ? v : [v]) {
        if (!isObj(x)) continue;
        out.push(x);
        for (const g of arr(x["@graph"])) if (isObj(g)) out.push(g);
      }
    } catch {
      // Ignore broken blocks.
    }
  }
  return out;
}

// ----------------------------------------------------------------- URLs

export interface BusinessUrl {
  locale: string;
  id: string;
  nameSlug: string;
  categorySlug: string | null;
  cityId: string | null;
  citySlug: string | null;
  url: string;
}

/** Parses a business page URL: /en-us/<id>_<name>_<category>_<cityId>_<city> */
export function parseBusinessUrl(raw: string): BusinessUrl | null {
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (!/(^|\.)booksy\.com$/i.test(u.hostname)) return null;
  const m = /^\/([a-z]{2}-[a-z]{2})\/(\d+)_([^/?#]+?)\/?$/i.exec(u.pathname);
  if (!m) return null;
  const parts = m[3]!.split("_");
  const five = parts.length >= 4 && /^\d+$/.test(parts.at(-2)!);
  return {
    locale: m[1]!.toLowerCase(),
    id: m[2]!,
    nameSlug: five ? parts.slice(0, -3).join("_") : parts.join("_"),
    categorySlug: five ? parts.at(-3)! : null,
    cityId: five ? parts.at(-2)! : null,
    citySlug: five ? parts.at(-1)! : null,
    url: `${BASE_URL}/${m[1]!.toLowerCase()}/${m[2]}_${m[3]}`,
  };
}

export interface ListingUrl {
  locale: string;
  category: string;
  /** "30067_new-york-city" */
  city: string | null;
  page: number;
  url: string;
}

/** Parses a category/city listing URL: /en-us/s/<category>/<cityId>_<city> */
export function parseListingUrl(raw: string): ListingUrl | null {
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (!/(^|\.)booksy\.com$/i.test(u.hostname)) return null;
  const m =
    /^\/([a-z]{2}-[a-z]{2})\/s\/([a-z0-9-]+)(?:\/(\d+_[a-z0-9-]+))?\/?$/i.exec(
      u.pathname,
    );
  if (!m) return null;
  const locale = m[1]!.toLowerCase();
  const category = m[2]!.toLowerCase();
  const city = m[3]?.toLowerCase() ?? null;
  const page = Math.max(1, Number(u.searchParams.get("businessesPage")) || 1);
  return {
    locale,
    category,
    city,
    page,
    url: listingUrl(locale, category, city),
  };
}

export const listingUrl = (
  locale: string,
  category: string,
  city: string | null,
  page = 1,
) =>
  `${BASE_URL}/${locale}/s/${category}${city ? `/${city}` : ""}` +
  (page > 1 ? `?businessesPage=${page}` : "");

/** `<loc>` values of a sitemap or sitemap index. */
export function sitemapLocs(xml: string): string[] {
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) =>
    m[1]!.replace(/&amp;/g, "&"),
  );
}

// ------------------------------------------------------------- records

export interface Service {
  name: string;
  category: string | null;
  variant: string | null;
  price: number | null;
  priceText: string | null;
  promoPriceText: string | null;
  durationMinutes: number | null;
  description: string | null;
}

export interface OpeningHours {
  day: string;
  open: string | null;
  close: string | null;
}

export interface Business {
  businessId: string;
  name: string | null;
  url: string;
  category: string | null;
  categories: string[];
  description: string | null;
  address: string | null;
  city: string | null;
  region: string | null;
  postalCode: string | null;
  country: string | null;
  latitude: number | null;
  longitude: number | null;
  rating: number | null;
  reviewCount: number | null;
  reviewsPerRating: Record<string, number> | null;
  openingHours: OpeningHours[];
  services?: Service[];
  serviceCount?: number;
  staff: { id: string; name: string }[];
  website: string | null;
  facebookUrl: string | null;
  instagramUrl: string | null;
  imageUrl: string | null;
  logoUrl: string | null;
  currency: string | null;
  isPromoted: boolean | null;
  isRecommended: boolean | null;
  isUnclaimed: boolean | null;
  acceptsBooksyPay: boolean | null;
  acceptsGiftCards: boolean | null;
  venueName: string | null;
}

const DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

export function services(b: Obj): Service[] {
  const out: Service[] = [];
  const cats = arr(b.serviceCategories).filter(isObj);
  const lists: [string | null, unknown[]][] = cats.length
    ? cats.map((c) => [str(c.name), arr(c.services)])
    : [[null, arr(b.topServices)]];
  for (const [category, list] of lists)
    for (const s of list.filter(isObj)) {
      const name = str(s.name);
      if (!name) continue;
      const variants = arr(s.variants).filter(isObj);
      for (const v of variants.length ? variants : [{}]) {
        const promo = isObj(v.promotion) ? v.promotion : null;
        out.push({
          name,
          category,
          variant: str(v.label),
          price: num(v.price),
          priceText: str(v.servicePrice) ?? str(s.servicePrice),
          promoPriceText:
            promo && isObj(promo.price)
              ? str(promo.price.formattedPrice)
              : null,
          durationMinutes: num(v.duration),
          description: str(s.description),
        });
      }
    }
  return out;
}

const firstImage = (images: unknown, key: string): string | null => {
  const list = isObj(images) ? arr(images[key]) : [];
  const first = list.find(isObj);
  return first ? str(first.image) : null;
};

/** One business record from Nuxt business data (+ JSON-LD, review stats). */
export function toBusiness(
  b: Obj,
  opts: {
    ld?: Obj | null;
    reviewsPerRating?: Record<string, number> | null;
    locale: string;
    includeServices: boolean;
    /** Fallback ISO country code (list pages have no JSON-LD). */
    country?: string;
  },
): Business | null {
  const id = num(b.id);
  if (id === null) return null;
  const ld = opts.ld ?? null;
  const ldAddr = ld && isObj(ld.address) ? ld.address : {};
  const ldGeo = ld && isObj(ld.geo) ? ld.geo : {};
  const loc = isObj(b.location) ? b.location : {};
  const coord = isObj(loc.coordinate) ? loc.coordinate : {};
  const cats = arr(b.businessCategories).filter(isObj);
  const primary =
    cats.find((c) => num(c.id) === num(b.primaryCategory)) ?? cats[0];
  const path = str(b.url);
  const rating = num(b.reviewsRank);
  const r: Business = {
    businessId: String(id),
    name: str(b.name) ?? (ld ? str(ld.name) : null),
    url: path
      ? `${BASE_URL}/${opts.locale}/${path.replace(/^\/+/, "")}`
      : (str(ld?.url) ?? `${BASE_URL}/${opts.locale}/${id}`),
    // Listing pages omit category names: fall back to the URL's slug.
    category:
      (primary ? str(primary.name) : null) ??
      (path
        ? parseBusinessUrl(`${BASE_URL}/${opts.locale}/${path}`)?.categorySlug
        : null) ??
      null,
    categories: cats.map((c) => str(c.name)).filter((c): c is string => !!c),
    description: str(b.description) ?? (ld ? str(ld.description) : null),
    address: str(ldAddr.streetAddress) ?? str(loc.address),
    city: str(loc.city) ?? str(ldAddr.addressLocality),
    region: str(ldAddr.addressRegion),
    postalCode: str(ldAddr.postalCode),
    country:
      str(ldAddr.addressCountry)?.toUpperCase() ??
      opts.country?.toUpperCase() ??
      null,
    latitude: num(coord.latitude) ?? num(ldGeo.latitude),
    longitude: num(coord.longitude) ?? num(ldGeo.longitude),
    rating: rating === null ? null : Math.round(rating * 100) / 100,
    reviewCount: num(b.reviewsCount),
    reviewsPerRating: opts.reviewsPerRating ?? null,
    openingHours: arr(b.openHours)
      .filter(isObj)
      .map((h) => ({
        day: DAYS[num(h.dayOfWeek) ?? -1] ?? String(h.dayOfWeek),
        open: str(h.openFrom),
        close: str(h.openTill),
      })),
    staff: arr(b.staff)
      .filter(isObj)
      .map((s) => ({ id: String(s.id ?? ""), name: str(s.name) ?? "" }))
      .filter((s) => s.name),
    website: str(b.website),
    facebookUrl: str(b.facebookLink),
    instagramUrl: str(b.instagramLink),
    imageUrl: firstImage(b.images, "cover") ?? (ld ? str(ld.image) : null),
    logoUrl: firstImage(b.images, "logo"),
    currency: ld ? str(ld.currenciesAccepted) : null,
    isPromoted: typeof b.promoted === "boolean" ? b.promoted : null,
    isRecommended:
      typeof b.isRecommended === "boolean" ? b.isRecommended : null,
    isUnclaimed: typeof b.isBListing === "boolean" ? b.isBListing : null,
    acceptsBooksyPay:
      typeof b.acceptBooksyPay === "boolean" ? b.acceptBooksyPay : null,
    acceptsGiftCards:
      typeof b.acceptBooksyGiftCards === "boolean"
        ? b.acceptBooksyGiftCards
        : null,
    venueName: str(b.umbrellaVenueName),
  };
  if (opts.includeServices) {
    r.services = services(b);
    r.serviceCount = r.services.length;
  }
  return r;
}

/** Parses a business page; null when it isn't one. */
export function parseBusinessPage(
  html: string,
  opts: { locale: string; includeServices: boolean; country?: string },
): Business | null {
  const data = nuxtData(html);
  if (!data) return null;
  const key = Object.keys(data).find(
    (k) => /^business:\d+$/.test(k) && isObj(data[k]),
  );
  if (!key) return null;
  const reviewsKey = Object.keys(data).find((k) =>
    k.startsWith("business-reviews:"),
  );
  const reviews = reviewsKey ? data[reviewsKey] : null;
  const perRank =
    isObj(reviews) && isObj(reviews.numReviewsPerRank)
      ? (Object.fromEntries(
          Object.entries(reviews.numReviewsPerRank).filter(
            ([, v]) => typeof v === "number",
          ),
        ) as Record<string, number>)
      : null;
  const ld =
    jsonLd(html).find(
      (x) => x["@type"] !== "BreadcrumbList" && isObj(x.address),
    ) ?? null;
  return toBusiness(data[key] as Obj, {
    ...opts,
    ld,
    reviewsPerRating: perRank,
  });
}

export interface ListingPage {
  businesses: Obj[];
  total: number | null;
  cityName: string | null;
}

/** Parses a category/city listing page (20 businesses per page). */
export function parseListingPage(html: string): ListingPage | null {
  const data = nuxtData(html);
  if (!data) return null;
  for (const v of Object.values(data)) {
    if (isObj(v) && Array.isArray(v.businesses)) {
      const loc = isObj(v.locationDetails) ? v.locationDetails : {};
      return {
        businesses: v.businesses.filter(isObj),
        total: num(v.businessesCount),
        cityName: str(loc.fullName) ?? str(loc.name),
      };
    }
  }
  return null;
}

/** Bot-check / captcha pages served with 200. */
export function isBlockPage(html: string): boolean {
  return (
    html.length < 20_000 &&
    /captcha|cf-chl|challenge-platform|Access denied|px-captcha/i.test(html)
  );
}

/** Lowercase ASCII slug ("São Paulo" -> "sao-paulo"). */
export function slugify(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
