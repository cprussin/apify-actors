/**
 * Fresha parsing: per-country venue sitemaps and venue pages (schema.org
 * JSON-LD plus the Next.js `__NEXT_DATA__` location record).
 */

export const BASE_URL = "https://www.fresha.com";
export const SITEMAP_INDEX =
  "https://sitemaps.fresha.com/www/sitemap-salons.xml";
export const USER_AGENT =
  "Mozilla/5.0 (compatible; fresha-venues/0.1; +https://apify.com/cprussin/fresha-venues)";

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const arr = (v: unknown): unknown[] =>
  Array.isArray(v) ? v : v === undefined || v === null ? [] : [v];
const num = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};
/** Decodes HTML entities (JSON-LD text is HTML-escaped). */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#")
      return String.fromCodePoint(
        e[1] === "x" || e[1] === "X"
          ? parseInt(e.slice(2), 16)
          : parseInt(e.slice(1), 10),
      );
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}
const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? decodeEntities(v.trim()) : null;

// ------------------------------------------------------------- sitemaps

/** Per-country venue sitemaps listed in the index, by country code. */
export function countrySitemaps(indexXml: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const m of indexXml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
    const url = m[1]!;
    const c = /sitemap-([a-z]{2})-salons-\d+\.xml/i
      .exec(url)?.[1]
      ?.toLowerCase();
    if (!c) continue;
    out.set(c, [...(out.get(c) ?? []), url]);
  }
  return out;
}

/**
 * Incremental `<loc>` extractor for large sitemaps: feed text chunks, get
 * the complete venue URLs seen so far (`/a/<slug>` only; image locs skipped).
 */
export class LocStream {
  private buf = "";
  push(chunk: string): string[] {
    this.buf += chunk;
    const out: string[] = [];
    const re = /<loc>\s*([^<\s]+)\s*<\/loc>/g;
    let last = 0;
    for (let m = re.exec(this.buf); m; m = re.exec(this.buf)) {
      last = re.lastIndex;
      if (/^https:\/\/www\.fresha\.com\/a\/[^/?#]+$/.test(m[1]!))
        out.push(m[1]!);
    }
    // Keep the unfinished tail: a partial <loc>...</loc>, or a partial tag.
    const tail = this.buf.slice(last);
    const open = tail.lastIndexOf("<loc>");
    this.buf = open >= 0 ? tail.slice(open) : tail.slice(-5);
    return out;
  }
}

/** Venue slug from a Fresha venue URL, or null. */
export function venueSlug(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (!/(^|\.)fresha\.com$/i.test(u.hostname)) return null;
  const m =
    /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/a\/([a-z0-9-]+)\/?(?:\/(?:booking|all-offer)[^]*)?$/i.exec(
      u.pathname,
    );
  return m ? m[1]!.toLowerCase() : null;
}

export const venueUrl = (slug: string) => `${BASE_URL}/a/${slug}`;

/** Lowercase ASCII slug ("São Paulo" -> "sao-paulo"). */
export function slugify(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** True if the venue slug contains the city as whole words. */
export const slugHasCity = (slug: string, city: string) =>
  `-${slug}-`.includes(`-${city}-`);

// ---------------------------------------------------------- venue page

export interface Service {
  name: string;
  category: string | null;
  price: number | null;
  priceFrom: number | null;
  priceTo: number | null;
  currency: string | null;
  durationMinutes: number | null;
  description: string | null;
}

export interface Venue {
  venueId: string | null;
  name: string | null;
  url: string;
  businessTypes: string[];
  description: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  region: string | null;
  postalCode: string | null;
  country: string | null;
  latitude: number | null;
  longitude: number | null;
  rating: number | null;
  reviewCount: number | null;
  priceRange: string | null;
  currency: string | null;
  openingHours: { day: string; open: string | null; close: string | null }[];
  services: Service[];
  serviceCount: number;
  website: string | null;
  instagramUrl: string | null;
  facebookUrl: string | null;
  otherLinks: string[];
  imageUrl: string | null;
  amenities: string[];
  neighborhoods: string[];
  isBookable: boolean | null;
}

/** ISO 8601 duration ("PT1H30M") -> minutes. */
export function durationMinutes(v: unknown): number | null {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/.exec(
    String(v ?? ""),
  );
  if (!m || (!m[1] && !m[2] && !m[3])) return null;
  return Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

const DAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

function jsonLdBusiness(html: string): Obj | null {
  const re =
    /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g;
  for (const m of html.matchAll(re)) {
    let v: unknown;
    try {
      v = JSON.parse(m[1]!);
    } catch {
      continue;
    }
    const nodes = arr(isObj(v) && v["@graph"] ? v["@graph"] : v).filter(isObj);
    const b = nodes.find((n) => isObj(n.address) || n.aggregateRating);
    if (b) return b;
  }
  return null;
}

function nextLocation(html: string): Obj | null {
  const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!m) return null;
  try {
    const nd = JSON.parse(m[1]!) as Obj;
    const pp =
      isObj(nd.props) && isObj(nd.props.pageProps) ? nd.props.pageProps : null;
    const data = pp && isObj(pp.data) ? pp.data : null;
    return data && isObj(data.location) ? data.location : null;
  } catch {
    return null;
  }
}

/** Parses a venue page; null when it has no venue data. */
export function parseVenuePage(html: string, url: string): Venue | null {
  const b = jsonLdBusiness(html);
  const loc = nextLocation(html);
  if (!b && !loc) return null;
  const ld = b ?? {};
  const addr = isObj(ld.address) ? ld.address : {};
  const geo = isObj(ld.geo) ? ld.geo : {};
  const rating = isObj(ld.aggregateRating) ? ld.aggregateRating : {};
  const types = arr(ld["@type"])
    .map(str)
    .filter((t): t is string => !!t && t !== "HealthAndBeautyBusiness");

  const services: Service[] = [];
  for (const cat of arr(ld.hasOfferCatalog).filter(isObj)) {
    for (const o of arr(cat.itemListElement).filter(isObj)) {
      const item = isObj(o.itemOffered) ? o.itemOffered : {};
      const name = str(item.name);
      if (!name) continue;
      const dur = arr(item.additionalProperty)
        .filter(isObj)
        .find((p) => /duration/i.test(String(p.name)));
      services.push({
        name,
        category: str(item.category) ?? str(o.category) ?? str(cat.name),
        price: num(o.price),
        priceFrom: num(o.lowPrice),
        priceTo: num(o.highPrice),
        currency: str(o.priceCurrency),
        durationMinutes: dur ? durationMinutes(dur.value) : null,
        description: str(item.description),
      });
    }
  }

  const hours: Venue["openingHours"] = [];
  for (const h of arr(ld.openingHoursSpecification).filter(isObj))
    for (const d of arr(h.dayOfWeek)) {
      const day = String(d).replace(/^https?:\/\/schema\.org\//, "");
      hours.push({ day, open: str(h.opens), close: str(h.closes) });
    }
  hours.sort((a, b) => DAYS.indexOf(a.day) - DAYS.indexOf(b.day));

  const links = arr(ld.sameAs)
    .map(str)
    .filter((l): l is string => !!l);
  const instagram = links.find((l) => /instagram\.com/i.test(l)) ?? null;
  const facebook = links.find((l) => /facebook\.com/i.test(l)) ?? null;
  const website =
    links.find(
      (l) =>
        l !== instagram &&
        l !== facebook &&
        !/tiktok\.com|twitter\.com|x\.com|youtube\.com|linkedin\.com|pinterest\./i.test(
          l,
        ),
    ) ?? null;
  const images = arr(ld.image).filter(isObj);
  const fallback = loc && isObj(loc.fallbackImage) ? loc.fallbackImage : {};
  const cleanName = (n: string | null) =>
    n ? n.replace(/\s+\|\s+Fresha$/, "") : null;

  return {
    venueId: loc
      ? (str(loc.id) ?? (num(loc.id) !== null ? String(loc.id) : null))
      : null,
    name: (loc ? str(loc.name) : null) ?? cleanName(str(ld.name)),
    url,
    businessTypes: types,
    description: (loc ? str(loc.description) : null) ?? str(ld.description),
    phone: str(ld.telephone) ?? (loc ? str(loc.contactNumber) : null),
    address: str(addr.streetAddress),
    city: str(addr.addressLocality),
    region: str(addr.addressRegion),
    postalCode: str(addr.postalCode),
    country:
      str(addr.addressCountry)?.toUpperCase() ??
      (loc ? str(loc.countryCode) : null),
    latitude: num(geo.latitude),
    longitude: num(geo.longitude),
    rating: num(rating.ratingValue),
    reviewCount: num(rating.reviewCount),
    priceRange: str(ld.priceRange),
    currency:
      str(ld.currenciesAccepted) ??
      services.find((s) => s.currency)?.currency ??
      null,
    openingHours: hours,
    services,
    serviceCount: services.length,
    website,
    instagramUrl: instagram,
    facebookUrl: facebook,
    otherLinks: links.filter(
      (l) => l !== website && l !== instagram && l !== facebook,
    ),
    imageUrl:
      (images[0] ? str(images[0].url) : null) ?? str(fallback.url) ?? null,
    amenities: arr(ld.amenityFeature)
      .filter(isObj)
      .filter((a) => a.value !== false)
      .map((a) => str(a.name))
      .filter((a): a is string => !!a),
    neighborhoods: arr(ld.areaServed)
      .filter(isObj)
      .map((a) => str(a.name))
      .filter((a): a is string => !!a),
    isBookable:
      loc && typeof loc.isBookable === "boolean" ? loc.isBookable : null,
  };
}

/** Bot-check / captcha pages served with 200. */
export function isBlockPage(html: string): boolean {
  return (
    html.length < 20_000 &&
    /captcha|cf-chl|challenge-platform|Access denied|px-captcha/i.test(html)
  );
}
