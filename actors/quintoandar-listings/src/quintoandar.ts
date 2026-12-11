/**
 * QuintoAndar (www.quintoandar.com.br): URLs and parsers for the
 * `__NEXT_DATA__` JSON embedded in search (SRP) and listing pages.
 *
 * robots.txt disallows `/busca`, listing subpages (`/imovel/<id>/detalhes-*`,
 * `/descricao`, ...), `?filters=true`, `?search_id=`, `?redirect` and more,
 * so only plain SRP paths (`/alugar|comprar/imovel/<location>`), listing
 * pages (`/imovel/<id>/alugar|comprar/<slug>`) and sitemaps are used. SRPs
 * render 24 listings and ignore `?pagina=` and path filters server-side,
 * so coverage comes from neighbourhood SRPs listed in the sitemap.
 */

export const BASE_URL = "https://www.quintoandar.com.br";
export const IMAGE_BASE = `${BASE_URL}/img/xlg/`;

export type Business = "rent" | "buy";
export const PATH: Record<Business, string> = {
  rent: "alugar",
  buy: "comprar",
};

/** Location slugs: lowercase words joined by '-', e.g. sao-paulo-sp-brasil. */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function slugify(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Normalizes a location slug; adds "-brasil" when missing. */
export function locationSlug(s: string): string | null {
  const slug = slugify(s);
  if (!slug || !SLUG.test(slug)) return null;
  return slug.endsWith("-brasil") ? slug : `${slug}-brasil`;
}

export const searchUrl = (business: Business, location: string) =>
  `${BASE_URL}/${PATH[business]}/imovel/${location}`;

export const listingUrl = (id: string, business: Business) =>
  `${BASE_URL}/imovel/${id}/${PATH[business]}`;

export type StartUrl =
  | { kind: "search"; business: Business; location: string }
  | { kind: "listing"; id: string; business: Business | null };

/** Parses a QuintoAndar search or listing URL. */
export function parseStartUrl(u: string): StartUrl | null {
  let url: URL;
  try {
    url = new URL(u.trim());
  } catch {
    return null;
  }
  if (!/(^|\.)quintoandar\.com\.br$/.test(url.hostname)) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  const biz = (p: string | undefined): Business | null =>
    p === "alugar" ? "rent" : p === "comprar" ? "buy" : null;
  if (parts[0] === "imovel" && /^\d{6,12}$/.test(parts[1] ?? ""))
    return { kind: "listing", id: parts[1]!, business: biz(parts[2]) };
  const b = biz(parts[0]);
  if (b && parts[1] === "imovel" && parts[2] && SLUG.test(parts[2]))
    return { kind: "search", business: b, location: parts[2] };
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
    /captcha|Just a moment\.\.\.|Access Denied|Attention Required/i.test(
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
const bool = (v: unknown): boolean | null =>
  typeof v === "boolean" ? v : null;
/** Price fields use 0 for "not offered". */
const price = (v: unknown): number | null => {
  const n = num(v);
  return n && n > 0 ? n : null;
};

const initialState = (data: unknown): Obj | null =>
  obj(obj(obj(obj(data)?.props)?.pageProps)?.initialState);

const keys = (v: unknown): string[] =>
  arr(v)
    .map((x) =>
      typeof x === "string"
        ? x
        : // Listing pages also list "NAO" and "NAO_INFORMADO" (unknown).
          obj(x)?.value !== undefined && obj(x)?.value !== "SIM"
          ? null
          : str(obj(x)?.key),
    )
    .filter((x): x is string => !!x);

const photo = (v: unknown): string | null => {
  const u = str(obj(v)?.url) ?? str(v);
  if (!u) return null;
  return /^https?:/.test(u) ? u : `${IMAGE_BASE}${u}`;
};

/** One listing card from a search page. */
export interface Card {
  id: string;
  type: string | null;
  rent: number | null;
  salePrice: number | null;
  totalCost: number | null;
  condoIptu: number | null;
  area: number | null;
  bedrooms: number | null;
  bathrooms: number | null;
  parkingSpots: number | null;
  forRent: boolean | null;
  forSale: boolean | null;
  furnished: boolean | null;
  street: string | null;
  neighbourhood: string | null;
  region: string | null;
  city: string | null;
  amenities: string[];
  installations: string[];
  shortDescription: string | null;
  images: string[];
}

export interface SearchPage {
  cards: Card[];
  total: number | null;
}

function parseCard(v: unknown, business: Business): Card | null {
  const o = obj(v);
  const id = str(o?.id);
  if (!o || !id) return null;
  const a = obj(o.address);
  return {
    id,
    type: str(o.type),
    rent: price(o.rentPrice),
    salePrice: price(o.salePrice),
    totalCost: price(o.totalCost),
    condoIptu: num(o.condoIptu),
    area: num(o.area),
    bedrooms: num(o.bedrooms),
    bathrooms: num(o.bathrooms),
    parkingSpots: num(o.parkingSpots),
    forRent: bool(o.forRent),
    forSale: bool(o.forSale),
    furnished: bool(o.isFurnished),
    street: str(a?.address),
    neighbourhood: str(o.neighbourhood),
    region: str(o.regionName),
    city: str(a?.city),
    amenities: keys(o.amenities),
    installations: keys(o.installations),
    shortDescription:
      business === "buy"
        ? (str(o.shortSaleDescription) ?? str(o.shortRentDescription))
        : (str(o.shortRentDescription) ?? str(o.shortSaleDescription)),
    images: arr(o.photos)
      .map(photo)
      .filter((u): u is string => !!u),
  };
}

/** Parses a search page (cards in display order); null if not one. */
export function parseSearchPage(
  html: string,
  business: Business,
): SearchPage | null {
  const st = initialState(extractNextData(html));
  const visible = obj(obj(st?.search)?.visibleHouses);
  const houses = obj(st?.houses);
  if (!visible || !houses) return null;
  const order = Object.values(obj(visible.pages) ?? {}).flatMap((p) =>
    arr(p).map(String),
  );
  const ids = order.length ? order : Object.keys(houses);
  return {
    cards: ids
      .map((id) => parseCard(houses[id], business))
      .filter((c): c is Card => !!c),
    total: num(visible.total),
  };
}

/** Fields from a listing page. */
export interface Details {
  id: string;
  type: string | null;
  rent: number | null;
  condoFee: number | null;
  iptu: number | null;
  totalCost: number | null;
  salePrice: number | null;
  area: number | null;
  bedrooms: number | null;
  suites: number | null;
  bathrooms: number | null;
  parkingSpots: number | null;
  floorMin: number | null;
  floorMax: number | null;
  forRent: boolean | null;
  forSale: boolean | null;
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
  description: string | null;
  images: string[];
  publishedAt: string | null;
  firstPublishedAt: string | null;
  status: string | null;
}

/** Parses a listing page; null if it has no listing (removed / not found). */
export function parseListingPage(
  html: string,
  business: Business,
): Details | null {
  const h = obj(obj(initialState(extractNextData(html))?.house)?.houseInfo);
  const id = str(h?.id);
  if (!h || !id) return null;
  const a = obj(h.address);
  const floor = obj(h.rangeFloor);
  const ctx = business === "buy" ? "SALE" : "RENT";
  const listing =
    arr(h.listings)
      .map(obj)
      .find((l) => l?.businessContext === ctx) ?? null;
  const gen = obj(h.generatedDescription);
  const description = [str(h.remarks), str(gen?.longDescription)]
    .filter(Boolean)
    .join("\n\n");
  return {
    id,
    type: str(h.type),
    rent: price(h.rentPrice),
    condoFee: num(h.condoPrice),
    iptu: num(h.iptu),
    totalCost: price(h.totalCost),
    salePrice: price(h.salePrice),
    area: num(h.area),
    bedrooms: num(h.bedrooms),
    suites: num(h.suites),
    bathrooms: num(h.bathrooms),
    parkingSpots: num(h.parkingSpaces),
    floorMin: num(floor?.min),
    floorMax: num(floor?.max),
    forRent: bool(h.forRent),
    forSale: bool(h.forSale),
    furnished: bool(h.hasFurniture),
    acceptsPets: bool(h.acceptsPets),
    nearSubway: bool(h.isNearSubway),
    street: str(a?.street),
    neighbourhood: str(a?.neighborhood),
    region: str(obj(h.region)?.name),
    city: str(a?.city) ?? str(h.city),
    state: str(a?.stateAcronym),
    zipCode: str(a?.zipCode),
    latitude: num(a?.lat),
    longitude: num(a?.lng),
    condominiumName: str(obj(h.condominium)?.name),
    constructionYear: num(h.constructionYear),
    amenities: keys(h.amenities),
    installations: keys(h.installations),
    description: description || null,
    images: arr(h.photos)
      .map(photo)
      .filter((u): u is string => !!u),
    publishedAt:
      str(listing?.lastPublicationDate)?.replace(/\.000\+0000$/, "Z") ??
      str(h.lastPublishedDate),
    firstPublishedAt:
      str(listing?.firstPublicationDate)?.replace(/\.000\+0000$/, "Z") ?? null,
    status: str(h.status),
  };
}

/** `<loc>` values of a sitemap or sitemap index. */
export function sitemapLocs(xml: string): string[] {
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) =>
    m[1]!.replace(/&amp;/g, "&"),
  );
}

/** Neighbourhood SRP sitemap parts for a business type, from the index. */
export function neighbourhoodSitemaps(index: string, business: Business) {
  const re = new RegExp(
    `/sitemap-v3-partition-search-${PATH[business]}-imovel-neighborhood-part-\\d+\\.xml$`,
  );
  return sitemapLocs(index).filter((u) => re.test(u));
}

/** Neighbourhood location slugs in `city` (a city location slug). */
export function neighbourhoodsIn(
  sitemap: string,
  business: Business,
  city: string,
): string[] {
  const prefix = `${BASE_URL}/${PATH[business]}/imovel/`;
  return sitemapLocs(sitemap)
    .filter((u) => u.startsWith(prefix))
    .map((u) => u.slice(prefix.length).replace(/\/$/, ""))
    .filter((s) => SLUG.test(s) && s !== city && s.endsWith(`-${city}`));
}
