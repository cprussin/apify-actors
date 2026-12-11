export const BASE_URL = "https://wolt.com";
export const SITEMAP_INDEX = `${BASE_URL}/sitemap.xml`;

/** One menu item (product with price). */
export interface MenuItem {
  itemId: string;
  name: string | null;
  description: string | null;
  price: number | null;
  originalPrice: number | null;
  currency: string | null;
  section: string | null;
  imageUrl: string | null;
  dietaryPreferences: string[];
  isAvailable: boolean;
}

export interface Venue {
  venueId: string | null;
  slug: string;
  name: string | null;
  url: string;
  productLine: string | null;
  brandName: string | null;
  description: string | null;
  shortDescription: string | null;
  address: string | null;
  postalCode: string | null;
  city: string | null;
  country: string | null;
  latitude: number | null;
  longitude: number | null;
  phone: string | null;
  website: string | null;
  rating: number | null;
  ratingCount: number | null;
  priceRange: string | null;
  cuisines: string[];
  categories: string[];
  currency: string | null;
  deliveryBasePrice: number | null;
  orderMinimum: number | null;
  serviceFeeDescription: string | null;
  deliveryMethods: string[];
  openingHours: string[];
  timezone: string | null;
  imageUrl: string | null;
  logoUrl: string | null;
  menuLanguage: string | null;
  /** False for stores whose page shows only part of the assortment. */
  menuComplete: boolean;
  menu: MenuItem[];
}

type Obj = Record<string, unknown>;

const str = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t : null;
};
const num = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
/** Wolt amounts are in 1/100 of the currency unit (also for HUF, ISK, ...). */
const money = (v: unknown): number | null => {
  const n = num(v);
  return n === null ? null : Math.round(n) / 100;
};
const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.map((x) => str(x)).filter((x): x is string => !!x) : [];

/** schema.org JSON-LD objects of the page. */
export function jsonLd(html: string): Obj[] {
  const out: Obj[] = [];
  for (const m of html.matchAll(
    /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g,
  )) {
    try {
      const v = JSON.parse(m[1]!) as unknown;
      for (const o of [v].flat())
        if (o && typeof o === "object") out.push(o as Obj);
    } catch {
      // Ignore malformed blocks.
    }
  }
  return out;
}

/** The page's dehydrated react-query state: queryKey prefix -> data. */
export function queryState(html: string): { key: unknown[]; data: unknown }[] {
  const m =
    /<script type="application\/json" class="query-state">([\s\S]*?)<\/script>/.exec(
      html,
    );
  if (!m) return [];
  try {
    const d = JSON.parse(m[1]!) as { queries?: Obj[] };
    return (d.queries ?? []).map((q) => ({
      key: Array.isArray(q.queryKey) ? q.queryKey : [],
      data: (q.state as Obj | undefined)?.data,
    }));
  } catch {
    return [];
  }
}

const findQuery = (
  qs: { key: unknown[]; data: unknown }[],
  ...prefix: string[]
): Obj | null => {
  const q = qs.find((x) => prefix.every((p, i) => x.key[i] === p));
  return q?.data && typeof q.data === "object" ? (q.data as Obj) : null;
};

function toMenuItem(
  it: Obj,
  currency: string | null,
  section: string | null,
): MenuItem {
  const images = Array.isArray(it.images) ? (it.images as Obj[]) : [];
  const orig = money(it.original_price);
  const price = money(it.price);
  return {
    itemId: String(it.id ?? ""),
    name: str(it.name),
    description: str(it.description),
    price,
    originalPrice: orig !== null && orig !== price ? orig : null,
    currency,
    section,
    imageUrl: str(images[0]?.url),
    dietaryPreferences: strings(it.dietary_preferences),
    isAvailable: !it.disabled_info,
  };
}

/** Menu from the page's assortment data (full menu or the shown sections). */
export function parseMenu(
  qs: { key: unknown[]; data: unknown }[],
  currency: string | null,
): { items: MenuItem[]; complete: boolean; language: string | null } {
  const listing = findQuery(qs, "venue-assortment", "category-listing");
  const items: MenuItem[] = [];
  const seen = new Set<string>();
  const add = (it: Obj, section: string | null) => {
    const id = String(it.id ?? "");
    // Unnamed placeholder items are not shown on the menu.
    if (!id || seen.has(id) || !str(it.name)) return;
    seen.add(id);
    items.push(toMenuItem(it, currency, section));
  };
  if (listing && Array.isArray(listing.items)) {
    const sectionOf = new Map<string, string>();
    const walk = (cats: unknown, parent: string | null) => {
      if (!Array.isArray(cats)) return;
      for (const c of cats as Obj[]) {
        const name = str(c.name) ?? parent;
        for (const id of strings(c.item_ids))
          if (!sectionOf.has(id) && name) sectionOf.set(id, name);
        walk(c.subcategories, name);
      }
    };
    walk(listing.categories, null);
    // Menu order: by category, then items not in any category.
    const byId = new Map(
      (listing.items as Obj[]).map((it) => [String(it.id), it] as const),
    );
    for (const [id, section] of sectionOf) {
      const it = byId.get(id);
      if (it) add(it, section);
    }
    for (const it of listing.items as Obj[]) add(it, null);
  }
  const complete = listing?.loading_strategy === "full" && items.length > 0;
  if (!complete) {
    const content = findQuery(qs, "venue-assortment", "venue-content");
    const pages = Array.isArray(content?.pages)
      ? (content!.pages as Obj[])
      : [];
    for (const p of pages)
      for (const s of (Array.isArray(p.sections) ? p.sections : []) as Obj[])
        for (const it of (Array.isArray(s.items) ? s.items : []) as Obj[])
          add(it, str(s.name));
  }
  return {
    items,
    complete,
    language: str(listing?.selected_language) ?? str(listing?.primary_language),
  };
}

/** Parse a venue page (/<lang>/<country>/<city>/<restaurant|venue>/<slug>). */
export function parseVenuePage(html: string, url: string): Venue | null {
  const qs = queryState(html);
  const st = findQuery(qs, "venue", "static");
  const v = (st?.venue ?? null) as Obj | null;
  const raw = (st?.venue_raw ?? {}) as Obj;
  const ld =
    jsonLd(html).find((o) =>
      ["Restaurant", "Store", "LocalBusiness", "FoodEstablishment"].includes(
        String(o["@type"]),
      ),
    ) ?? null;
  if (!v && !ld) return null;
  const slug = parseVenueUrl(url)?.slug ?? str(v?.slug) ?? "";
  const rating = (v?.rating ?? {}) as Obj;
  const ldRating = (ld?.aggregateRating ?? {}) as Obj;
  const geo = (ld?.geo ?? {}) as Obj;
  const coords = ((raw.location as Obj | undefined)?.coordinates ??
    []) as unknown[];
  const currency = str(v?.currency);
  const info = (v?.info ?? {}) as Obj;
  const menu = parseMenu(qs, currency);
  const priceLevel = num(raw.price_range);
  const ldAddr = (ld?.address ?? {}) as Obj;
  return {
    venueId: str(v?.id),
    slug,
    name: str(v?.name) ?? str(ld?.name),
    url,
    productLine: str(v?.product_line),
    brandName: str(v?.brand_name),
    description: str(v?.description),
    shortDescription: str(raw.short_description),
    address: str(v?.address) ?? str(ldAddr.streetAddress),
    postalCode: str(v?.post_code) ?? str(ldAddr.postalCode),
    city: str(v?.city) ?? str(ldAddr.addressLocality),
    country: str(v?.country) ?? str(ldAddr.addressCountry),
    latitude: num(geo.latitude) ?? num(coords[1]),
    longitude: num(geo.longitude) ?? num(coords[0]),
    phone: str(v?.phone) ?? str(ld?.telephone),
    website: str(v?.website) ?? str(ld?.sameAs),
    rating: num(rating.score) ?? num(ldRating.ratingValue),
    ratingCount: num(rating.volume) ?? num(ldRating.ratingCount),
    priceRange:
      str(ld?.priceRange) ??
      (priceLevel && priceLevel > 0 ? "€".repeat(priceLevel) : null),
    cuisines: strings(raw.food_tags),
    categories: Array.isArray(raw.categories)
      ? (raw.categories as Obj[])
          .map((c) => str(c.name))
          .filter((c): c is string => !!c)
      : [],
    currency,
    deliveryBasePrice: money(v?.delivery_base_price),
    orderMinimum: money(st?.order_minimum),
    serviceFeeDescription: str(info.venue_info_service_fee_description),
    deliveryMethods: strings(v?.delivery_methods),
    openingHours: strings(ld?.openingHours),
    timezone: str(v?.timezone),
    imageUrl: str(v?.image_url) ?? str(strings(ld?.image)[0]),
    logoUrl: str(v?.brand_logo_image_url),
    menuLanguage: menu.language,
    menuComplete: menu.complete,
    menu: menu.items,
  };
}

export interface VenueRef {
  lang: string;
  country: string;
  city: string;
  kind: "restaurant" | "venue";
  slug: string;
}

/** Parse a venue URL; null if it isn't one. */
export function parseVenueUrl(url: string): VenueRef | null {
  try {
    const u = new URL(url);
    if (u.hostname !== "wolt.com" && u.hostname !== "www.wolt.com") return null;
    const m =
      /^\/([a-z]{2}(?:-[a-z]{2,4})?)\/([a-z]{3})\/([^/]+)\/(restaurant|venue)\/([^/?#]+)\/?$/i.exec(
        u.pathname,
      );
    if (!m) return null;
    return {
      lang: m[1]!.toLowerCase(),
      country: m[2]!.toLowerCase(),
      city: decodeURIComponent(m[3]!).toLowerCase(),
      kind: m[4]!.toLowerCase() as "restaurant" | "venue",
      slug: decodeURIComponent(m[5]!),
    };
  } catch {
    return null;
  }
}

export const venueUrl = (r: Omit<VenueRef, "lang">, lang = "en") =>
  `${BASE_URL}/${lang}/${r.country}/${encodeURIComponent(r.city)}/${r.kind}/${encodeURIComponent(r.slug)}`;

/** `<loc>` URLs of a sitemap or sitemap index. */
export function sitemapLocs(xml: string): string[] {
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) =>
    m[1]!.replace(/&amp;/g, "&"),
  );
}

/** Venue sitemaps of a country from the sitemap index. */
export const countryVenueSitemaps = (indexXml: string, country: string) =>
  sitemapLocs(indexXml).filter((u) =>
    new RegExp(`/sitemap/venues/${country}-\\d+\\.xml$`).test(u),
  );

/**
 * Venues of a city in a venues sitemap, one per venue (English URL when
 * listed), in sitemap order.
 */
export function cityVenues(
  xml: string,
  city: string,
  kinds: ("restaurant" | "venue")[],
): VenueRef[] {
  const out = new Map<string, VenueRef>();
  for (const loc of sitemapLocs(xml)) {
    const r = parseVenueUrl(loc);
    if (!r || r.city !== city || !kinds.includes(r.kind)) continue;
    const key = `${r.kind}/${r.slug}`;
    const prev = out.get(key);
    if (!prev || (prev.lang !== "en" && r.lang === "en")) out.set(key, r);
  }
  return [...out.values()];
}

/** Cities of a country in a venues sitemap, with venue counts. */
export function sitemapCities(xml: string): Map<string, number> {
  const out = new Map<string, number>();
  const seen = new Set<string>();
  for (const loc of sitemapLocs(xml)) {
    const r = parseVenueUrl(loc);
    if (!r) continue;
    const key = `${r.city}/${r.kind}/${r.slug}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.set(r.city, (out.get(r.city) ?? 0) + 1);
  }
  return out;
}

/** ISO 3166 alpha-2 -> the alpha-3 code Wolt uses in URLs. */
export const COUNTRY_ALPHA3: Record<string, string> = {
  al: "alb",
  at: "aut",
  az: "aze",
  bg: "bgr",
  cy: "cyp",
  cz: "cze",
  de: "deu",
  dk: "dnk",
  ee: "est",
  fi: "fin",
  ge: "geo",
  gr: "grc",
  hr: "hrv",
  hu: "hun",
  il: "isr",
  is: "isl",
  kz: "kaz",
  lt: "ltu",
  lu: "lux",
  lv: "lva",
  mk: "mkd",
  mt: "mlt",
  no: "nor",
  pl: "pol",
  ro: "rou",
  rs: "srb",
  se: "swe",
  si: "svn",
  sk: "svk",
  xk: "xkx",
};

/** Detects a bot wall / captcha served with HTTP 200. */
export const isBlockPage = (html: string): boolean =>
  /captcha|cf-challenge|Attention Required!/i.test(html.slice(0, 20_000)) &&
  !html.includes("query-state") &&
  !html.includes("<urlset") &&
  !html.includes("<sitemapindex");
