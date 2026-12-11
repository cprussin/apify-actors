/**
 * Daft.ie: search URLs and parsers for the `__NEXT_DATA__` JSON embedded in
 * search result pages (SRPs) and listing pages.
 *
 * robots.txt disallows `/api`, `/offset=`, `/sort_by=`, `*from_search*`,
 * `*print=*` and more, so only `/property-for-sale|rent/<area>` with
 * `page`, price and bedroom query parameters, and listing pages
 * (`/for-sale|for-rent/<slug>/<id>`) are fetched.
 */

export const BASE_URL = "https://www.daft.ie";
export const PAGE_SIZE = 20;

export type Section = "sale" | "rent";
const SRP: Record<Section, string> = {
  sale: "property-for-sale",
  rent: "property-for-rent",
};
const PRICE_PARAM: Record<Section, string> = {
  sale: "salePrice",
  rent: "rentalPrice",
};

export interface SearchQuery {
  section: Section;
  /** Daft area slug, e.g. dublin, cork-city, galway. */
  area: string;
  minPrice: number | null;
  maxPrice: number | null;
  minBeds: number | null;
  maxBeds: number | null;
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function areaSlug(s: string): string | null {
  const slug = s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/^(co\.?|county)\s+/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug && SLUG.test(slug) ? slug : null;
}

/** Search page URL (page is 1-based). */
export function searchUrl(q: SearchQuery, page = 1): string {
  const params = new URLSearchParams();
  const p = PRICE_PARAM[q.section];
  if (q.minPrice !== null) params.set(`${p}_from`, String(q.minPrice));
  if (q.maxPrice !== null) params.set(`${p}_to`, String(q.maxPrice));
  if (q.minBeds !== null) params.set("numBeds_from", String(q.minBeds));
  if (q.maxBeds !== null) params.set("numBeds_to", String(q.maxBeds));
  if (page > 1) params.set("page", String(page));
  const qs = params.toString();
  return `${BASE_URL}/${SRP[q.section]}/${q.area}${qs ? `?${qs}` : ""}`;
}

/** Sets `page` on a search URL given by the user (keeps its filters). */
export function withPage(url: string, page: number): string {
  const u = new URL(url);
  if (page > 1) u.searchParams.set("page", String(page));
  else u.searchParams.delete("page");
  return u.href;
}

export type StartUrl =
  | { kind: "search"; url: string; section: Section }
  | { kind: "listing"; url: string; id: string };

export function parseStartUrl(raw: string): StartUrl | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (!/(^|\.)daft\.ie$/.test(u.hostname)) return null;
  const parts = u.pathname.split("/").filter(Boolean);
  if (
    (parts[0] === "for-sale" || parts[0] === "for-rent") &&
    parts.length >= 3 &&
    /^\d{4,10}$/.test(parts[parts.length - 1]!)
  )
    return {
      kind: "listing",
      url: `${BASE_URL}/${parts.join("/")}`,
      id: parts[parts.length - 1]!,
    };
  const section: Section | null =
    parts[0] === SRP.sale ? "sale" : parts[0] === SRP.rent ? "rent" : null;
  if (section && parts[1]) {
    u.searchParams.delete("page");
    u.searchParams.delete("from");
    u.searchParams.delete("pageSize");
    const qs = u.searchParams.toString();
    return {
      kind: "search",
      section,
      url: `${BASE_URL}/${parts.join("/")}${qs ? `?${qs}` : ""}`,
    };
  }
  return null;
}

export function extractNextData(html: string): unknown {
  const m =
    /<script id="__NEXT_DATA__" type="application\/json"[^>]*>([\s\S]*?)<\/script>/.exec(
      html,
    );
  if (!m) return null;
  try {
    return JSON.parse(m[1]!);
  } catch {
    return null;
  }
}

export function isBlockPage(html: string): boolean {
  return (
    !html.includes("__NEXT_DATA__") &&
    /captcha|Just a moment\.\.\.|Access Denied|Attention Required|Request unsuccessful/i.test(
      html.slice(0, 20_000),
    )
  );
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null;
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const num = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
export const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim()
    ? v.trim()
    : typeof v === "number"
      ? String(v)
      : null;

/** First number in a text like "€1,475,000" or "From €2,500 per month". */
export function parseAmount(s: string | null): number | null {
  const m = s ? /(\d[\d,]*(?:\.\d+)?)/.exec(s) : null;
  return m ? Number(m[1]!.replace(/,/g, "")) : null;
}

export function pricePeriod(s: string | null): "month" | "week" | null {
  if (!s) return null;
  if (/per\s+month|\/\s*month|monthly/i.test(s)) return "month";
  if (/per\s+week|\/\s*week|weekly/i.test(s)) return "week";
  return null;
}

/** County from a Daft address, e.g. "..., Co. Cork" or "..., Dublin 18". */
export function countyFromAddress(s: string | null): string | null {
  if (!s) return null;
  const co = /\bCo\.?\s+([A-Z][a-z]+)/.exec(s);
  if (co) return co[1]!;
  if (/\bDublin\b/.test(s)) return "Dublin";
  return null;
}

const PHONE = /(?:\+353[\s-]?|\b0)(?:\d[\s-]?){6,10}\d\b/g;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
/** Removes phone numbers and emails from private sellers' descriptions. */
export const redactPhones = (s: string) =>
  s.replace(EMAIL, "[email removed]").replace(PHONE, "[phone removed]");

const isPrivate = (seller: Obj | null) =>
  /PRIVATE/i.test(str(seller?.sellerType) ?? "");

/** Largest image URL of a media image ({size1440x960: url, ...}). */
function imageUrl(v: unknown): string | null {
  const o = obj(v);
  if (!o) return null;
  let best: [number, string] | null = null;
  for (const [k, u] of Object.entries(o)) {
    const m = /^size(\d+)x(\d+)$/.exec(k);
    if (!m || typeof u !== "string") continue;
    const area = Number(m[1]) * Number(m[2]);
    if (!best || area > best[0]) best = [area, u];
  }
  return best?.[1] ?? null;
}

/** Common fields of search cards and listing pages. */
export interface Listing {
  id: string;
  title: string | null;
  url: string | null;
  section: Section | null;
  priceText: string | null;
  price: number | null;
  pricePeriod: "month" | "week" | null;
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
  // Listing page only.
  description: string | null;
  features: string[];
  firstPublishedAt: string | null;
  views: number | null;
  images: string[];
}

const leadNum = (v: unknown) => {
  const s = str(v);
  const m = s ? /^(\d+)/.exec(s) : null;
  return m ? Number(m[1]) : null;
};

const isoDate = (v: unknown): string | null => {
  const n = num(v);
  if (n !== null && n > 1e11) return new Date(n).toISOString();
  return str(v);
};

/** Parses one listing object (from a card or a listing page). */
export function parseListing(v: unknown): Listing | null {
  const l = obj(v);
  const id = str(l?.id);
  if (!l || !id) return null;
  const seller = obj(l.seller);
  const priv = isPrivate(seller);
  const priceText = str(l.price);
  const nf = obj(l.nonFormatted);
  const area = obj(l.floorArea);
  const ber = obj(l.ber);
  const coords = arr(obj(l.point)?.coordinates);
  const addr = obj(l.addressDetails);
  const media = obj(l.media);
  const images = arr(media?.images)
    .map(imageUrl)
    .filter((u): u is string => !!u);
  const path = str(l.seoFriendlyPath);
  const title = str(l.title);
  const description = str(l.description);
  const section: Section | null = path?.startsWith("/for-rent/")
    ? "rent"
    : path?.startsWith("/for-sale/")
      ? "sale"
      : null;
  const rating = str(ber?.rating);
  return {
    id,
    title,
    url: path ? `${BASE_URL}${path}` : null,
    section,
    priceText,
    price: num(nf?.price) ?? parseAmount(priceText),
    pricePeriod: pricePeriod(priceText),
    bedrooms: num(nf?.beds) ?? leadNum(l.numBedrooms),
    bathrooms: leadNum(l.numBathrooms),
    propertyType: str(l.propertyType),
    floorArea: num(area?.value),
    floorAreaUnit:
      str(area?.unit) === "METRES_SQUARED"
        ? "m2"
        : str(area?.unit) === "ACRES"
          ? "acres"
          : (str(area?.unit)?.toLowerCase() ?? null),
    // "SI_666" = exempt (protected structure), "XXX" = not available.
    berRating: rating,
    berEpi: str(ber?.epi),
    address: str(addr?.streetAddress) ?? title,
    county: str(addr?.addressRegion) ?? countyFromAddress(title),
    eircode:
      str(addr?.postalCode) ??
      (title
        ? (/\b([A-Z]\d{2}|D6W)\s?[A-Z0-9]{4}$/.exec(title)?.[0] ?? null)
        : null),
    latitude: num(coords[1]),
    longitude: num(coords[0]),
    sellerType: str(seller?.sellerType),
    agency: priv ? null : str(seller?.branch),
    // Private sellers' names and phone numbers are never output.
    agentName: priv ? null : str(seller?.name),
    agentPhone: priv ? null : str(seller?.phone),
    agentLicence: priv ? null : str(seller?.licenceNumber),
    facilities: arr(l.facilities)
      .map((f) => str(obj(f)?.name))
      .filter((f): f is string => !!f),
    publishedAt: isoDate(l.publishDate),
    imageUrl: images[0] ?? null,
    imageCount: num(media?.totalImages) ?? (images.length || null),
    description: description && priv ? redactPhones(description) : description,
    features: arr(l.features)
      .map(str)
      .filter((f): f is string => !!f),
    firstPublishedAt: str(l.firstPublishDate),
    views: null,
    images,
  };
}

const pageProps = (html: string): Obj | null =>
  obj(obj(obj(extractNextData(html))?.props)?.pageProps);

export interface SearchPage {
  listings: Listing[];
  totalResults: number | null;
  totalPages: number | null;
  currentPage: number | null;
  reachedLimit: boolean;
}

export function parseSearchPage(html: string): SearchPage | null {
  const pp = pageProps(html);
  if (!pp || !Array.isArray(pp.listings)) return null;
  const paging = obj(pp.paging);
  return {
    listings: pp.listings
      .map((x) => parseListing(obj(x)?.listing))
      .filter((l): l is Listing => !!l),
    totalResults: num(paging?.totalResults),
    totalPages: num(paging?.totalPages),
    currentPage: num(paging?.currentPage),
    reachedLimit: pp.hasReachedPaginationLimit === true,
  };
}

export function parseListingPage(html: string): Listing | null {
  const pp = pageProps(html);
  const l = parseListing(pp?.listing);
  if (!l) return null;
  l.views = num(obj(pp?.listing)?.listingViews) ?? num(pp?.listingViews);
  return l;
}
