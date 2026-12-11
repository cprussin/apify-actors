export const BASE_URL = "https://www.habitaclia.com";

export type Operation = "buy" | "rent";

/** One listing as output (contact details are never included). */
export interface Listing {
  id: string;
  reference: string | null;
  title: string | null;
  operation: Operation | null;
  kind: string | null;
  price: number | null;
  priceDrop: number | null;
  previousPrice: number | null;
  pricePerM2: number | null;
  currency: "EUR";
  surfaceM2: number | null;
  landAreaM2: number | null;
  rooms: number | null;
  bathrooms: number | null;
  propertyType: string | null;
  propertySubtype: string | null;
  floor: string | null;
  condition: string | null;
  constructionYear: number | null;
  features: string[];
  energyConsumption: string | null;
  energyConsumptionValue: number | null;
  energyEmissions: string | null;
  energyEmissionsValue: number | null;
  energyCertificateStatus: string | null;
  agency: string | null;
  agencyUrl: string | null;
  privateSeller: boolean;
  address: string | null;
  district: string | null;
  city: string | null;
  comarca: string | null;
  province: string | null;
  latitude: number | null;
  longitude: number | null;
  imageUrl: string | null;
  imageCount: number | null;
  updatedAt: string | null;
  url: string;
}

export interface Geography {
  layer: string | null;
  name: string | null;
  slug: string | null;
}

export interface SearchPage {
  geography: Geography;
  operation: Operation | null;
  page: number | null;
  totalPages: number | null;
  totalResults: number | null;
  listings: Listing[];
}

/** URL slug: lowercase ASCII words joined by "-". */
export function slugify(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** "Barcelona" → "barcelona-provincia". */
export function provinceSlug(raw: string): string | null {
  const s = slugify(raw).replace(/-provincia$/, "");
  return s ? `${s}-provincia` : null;
}

/**
 * City (or comarca) slug inside a province: "Sant Cugat del Vallès" →
 * "sant-cugat-del-valles"; the province capital ("Barcelona" in
 * barcelona-provincia) → "barcelona-capital".
 */
export function citySlug(raw: string, province: string): string | null {
  const s = slugify(raw);
  if (!s) return null;
  return s === province.replace(/-provincia$/, "") ? `${s}-capital` : s;
}

export function searchUrl(
  op: Operation,
  province: string,
  city: string,
  page = 1,
): string {
  const base = `${BASE_URL}/${op === "rent" ? "alquiler" : "comprar"}/viviendas/${province}/${city}/s`;
  return page > 1 ? `${base}/${page}` : base;
}

export function isBlockPage(html: string): boolean {
  return (
    // Not robots.txt (which lists /solicitud/ValidarCaptcha).
    /<html|<!doctype|<title/i.test(html.slice(0, 2000)) &&
    !html.includes("__INITIAL_PROPS__") &&
    /captcha|Just a moment\.\.\.|Access Denied|Attention Required|Request unsuccessful|Request blocked/i.test(
      html.slice(0, 20_000),
    )
  );
}

/** The page's embedded `window.__INITIAL_PROPS__` JSON, or null. */
export function initialProps(html: string): unknown {
  const m =
    /window\.__INITIAL_PROPS__\s*=\s*JSON\.parse\(("(?:[^"\\]|\\.)*")\)/.exec(
      html,
    );
  if (!m) return null;
  try {
    return JSON.parse(JSON.parse(m[1]!) as string);
  } catch {
    return null;
  }
}

type J = Record<string, unknown>;
const obj = (v: unknown): J =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as J) : {};
const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim() : null;
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const op = (v: unknown): Operation | null =>
  v === "buy" || v === "rent" ? v : null;

export function toListing(raw: unknown): Listing | null {
  const it = obj(raw);
  const id = str(it.id);
  if (!id) return null;
  const summary = obj(it.summary);
  const loc = obj(summary.location);
  const coords = obj(loc.coordinates);
  const media = obj(summary.multimedia);
  const images = Array.isArray(media.images) ? media.images : [];
  const pub = obj(summary.publisher);
  const prop = obj(it.property);
  const energy = obj(prop.energyEfficiencyCertificate);
  const eData = obj(energy.data);
  const cons = obj(eData.consumption);
  const emis = obj(eData.emissions);
  const tx = obj(it.transaction);
  const price = obj(tx.price);
  const amount = price.hidden === true ? null : num(price.amount);
  const drop = num(obj(price.priceDrop).reductionAmount);
  const surface = num(prop.builtSurface);
  const agency = str(pub.tradeName) ?? str(pub.name);
  const nav = str(pub.navigationUrl);
  const href = str(obj(it.urls).canonical) ?? str(it.navigationUrl);
  const features = obj(prop.features).has;
  return {
    id,
    reference: str(it.reference),
    title: str(summary.title),
    operation: op(tx.type),
    kind: str(it.kind),
    price: amount,
    priceDrop: drop,
    previousPrice: amount !== null && drop !== null ? amount + drop : null,
    pricePerM2:
      num(tx.pricePerSquareMeter) ??
      (amount !== null && surface ? Math.round(amount / surface) : null),
    currency: "EUR",
    surfaceM2: surface,
    landAreaM2: num(prop.landArea),
    rooms: num(prop.rooms),
    bathrooms: num(prop.bathrooms),
    propertyType: str(prop.propertyType),
    propertySubtype: str(prop.propertySubtype),
    floor: str(prop.floor),
    condition: str(prop.status),
    constructionYear: num(prop.constructionYear),
    features: Array.isArray(features)
      ? features.filter((f): f is string => typeof f === "string")
      : [],
    energyConsumption: str(cons.label),
    energyConsumptionValue: num(cons.value),
    energyEmissions: str(emis.label),
    energyEmissionsValue: num(emis.value),
    energyCertificateStatus: str(energy.status),
    agency,
    agencyUrl: nav ? new URL(nav, BASE_URL).href : null,
    privateSeller: agency === null,
    address: str(loc.displayAddressLine),
    district: str(loc.district),
    city: str(loc.municipality),
    comarca: str(loc.region),
    province: str(loc.province),
    latitude: num(coords.latitude),
    longitude: num(coords.longitude),
    imageUrl: str(obj(images[0]).url),
    imageCount: num(obj(media.counts).images) ?? images.length,
    updatedAt: str(summary.updatedAt),
    url: href ? new URL(href, BASE_URL).href : `${BASE_URL}/a/${id}`,
  };
}

/** Parses a search results page; null when the page is not one. */
export function parseSearchPage(html: string): SearchPage | null {
  const props = obj(initialProps(html));
  const ctx = obj(obj(props.initialSearchResultsPage).initialSearchContext);
  const results = obj(ctx.results);
  if (!Array.isArray(results.items)) return null;
  const geo = obj(ctx.geography);
  const pag = obj(results.pagination);
  return {
    geography: {
      layer: str(geo.layer),
      name: str(geo.name),
      slug: str(geo.slug),
    },
    operation: op(obj(ctx.filters).transactionType),
    page: num(pag.page),
    totalPages: num(pag.totalPages),
    totalResults: num(pag.totalCount),
    listings: results.items
      .map(toListing)
      .filter((l): l is Listing => l !== null),
  };
}
