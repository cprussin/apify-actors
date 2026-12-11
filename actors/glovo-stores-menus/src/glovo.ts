/**
 * Glovo page parsing. Glovo is a Next.js app router site: page data is in the
 * React Server Components ("flight") payload pushed by inline
 * `self.__next_f.push([1, "..."])` scripts, not in `__NEXT_DATA__`.
 */

export const BASE_URL = "https://glovoapp.com";
export const USER_AGENT =
  "Mozilla/5.0 (compatible; glovo-stores-menus/0.1; +https://apify.com/cprussin/glovo-stores-menus)";
const IMAGE_BASE = "https://glovo.dhmedia.io/image/";

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim() : null;
/** Display text ("35,00 €") with non-breaking spaces made plain. */
const text = (v: unknown): string | null =>
  str(v)?.replace(/\s+/g, " ") ?? null;
const num = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};

/** The concatenated flight payload of a page ("" when there is none). */
export function extractFlight(html: string): string {
  const out: string[] = [];
  const re = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g;
  for (const m of html.matchAll(re)) {
    try {
      out.push(JSON.parse(`"${m[1]}"`) as string);
    } catch {
      // Not a JSON string literal; skip it.
    }
  }
  return out.join("");
}

/**
 * Splits a flight payload into rows (`<hex id>:<payload>\n`, or
 * `<hex id>:T<hex byte length>,<text>` for text rows) and returns the rows
 * whose payload is a JSON object or array.
 */
export function parseFlightRows(flight: string): Map<string, unknown> {
  const rows = new Map<string, unknown>();
  const buf = Buffer.from(flight, "utf8");
  let i = 0;
  while (i < buf.length) {
    const colon = buf.indexOf(0x3a, i); // ":"
    if (colon < 0) break;
    const id = buf.toString("utf8", i, colon);
    if (!/^[0-9a-f]*$/i.test(id)) {
      // Lost sync (shouldn't happen): skip to the next line.
      const nl = buf.indexOf(0x0a, i);
      if (nl < 0) break;
      i = nl + 1;
      continue;
    }
    const start = colon + 1;
    if (buf[start] === 0x54 /* T */) {
      const comma = buf.indexOf(0x2c, start);
      const len = parseInt(buf.toString("utf8", start + 1, comma), 16);
      if (comma < 0 || !Number.isFinite(len)) break;
      i = comma + 1 + len;
      continue;
    }
    const nl = buf.indexOf(0x0a, start);
    const end = nl < 0 ? buf.length : nl;
    const first = buf[start];
    if (first === 0x5b /* [ */ || first === 0x7b /* { */) {
      try {
        rows.set(id, JSON.parse(buf.toString("utf8", start, end)));
      } catch {
        // Not JSON (e.g. a partial row); ignore.
      }
    }
    i = end + 1;
  }
  return rows;
}

/** Every object (depth first) that has all of `keys`. */
export function findObjects(root: unknown, keys: string[]): Obj[] {
  const out: Obj[] = [];
  const stack: unknown[] = [root];
  while (stack.length) {
    const v = stack.pop();
    if (Array.isArray(v)) {
      for (let k = v.length - 1; k >= 0; k--) stack.push(v[k]);
    } else if (isObj(v)) {
      if (keys.every((k) => k in v)) out.push(v);
      const vals = Object.values(v);
      for (let k = vals.length - 1; k >= 0; k--) stack.push(vals[k]);
    }
  }
  return out;
}

function findInPage(html: string, keys: string[]): Obj | null {
  const rows = parseFlightRows(extractFlight(html));
  for (const row of rows.values()) {
    const found = findObjects(row, keys)[0];
    if (found) return found;
  }
  return null;
}

/** "dh:stores-glovo/stores/abc" -> https://glovo.dhmedia.io/image/stores-glovo/stores/abc */
export function imageUrl(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  if (/^https?:\/\//.test(s)) return s;
  if (s.startsWith("dh:")) return IMAGE_BASE + s.slice(3);
  return null;
}

/** "97%" -> 97 */
export function percent(v: unknown): number | null {
  const m = /(\d+(?:[.,]\d+)?)\s*%/.exec(String(v ?? ""));
  return m ? Number(m[1]!.replace(",", ".")) : null;
}

/** "30-40 min" -> [30, 40]; "25 min" -> [25, 25]. */
export function etaMinutes(v: unknown): [number, number] | null {
  const m = /(\d+)\s*(?:[-–]\s*(\d+))?\s*min/i.exec(String(v ?? ""));
  if (!m) return null;
  const a = Number(m[1]);
  return [a, m[2] ? Number(m[2]) : a];
}

/** Lowercase ASCII slug ("Asiática" -> "asiatica"). */
export function slugify(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// ---------------------------------------------------------------- URLs

export interface Place {
  lang: string;
  countryCode: string;
  city: string;
}

export const cityUrl = (p: Place) =>
  `${BASE_URL}/${p.lang}/${p.countryCode}/${p.city}`;
export const categoryUrl = (p: Place, category: string) =>
  `${cityUrl(p)}/categories/${category}`;
export const storeUrl = (p: Place, slug: string) =>
  `${cityUrl(p)}/stores/${slug}`;

export type ParsedUrl =
  | { kind: "store"; place: Place; slug: string; url: string }
  | {
      kind: "category";
      place: Place;
      category: string;
      /** Cuisine filter ("pizza_34701"), from `?type=`. */
      type: string | null;
      url: string;
    }
  | { kind: "city"; place: Place; url: string };

/** Parses a glovoapp.com city, category or store URL. */
export function parseGlovoUrl(raw: string): ParsedUrl | null {
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (!/(^|\.)glovoapp\.com$/i.test(u.hostname)) return null;
  const m =
    /^\/([a-z]{2})\/([a-z]{2})\/([a-z0-9-]+)(?:\/(stores|categories)\/([^/?#]+))?\/?$/i.exec(
      u.pathname,
    );
  if (!m) return null;
  const place: Place = {
    lang: m[1]!.toLowerCase(),
    countryCode: m[2]!.toLowerCase(),
    city: m[3]!.toLowerCase(),
  };
  if (m[4] === "stores") {
    const slug = decodeURIComponent(m[5]!);
    return { kind: "store", place, slug, url: storeUrl(place, slug) };
  }
  if (m[4] === "categories") {
    const category = decodeURIComponent(m[5]!).toLowerCase();
    const type = str(u.searchParams.get("type"));
    return {
      kind: "category",
      place,
      category,
      type,
      url: categoryUrl(place, category) + (type ? `?type=${type}` : ""),
    };
  }
  return { kind: "city", place, url: cityUrl(place) };
}

// ---------------------------------------------------------- city page

export interface CityCategory {
  /** "comida_1" */
  slug: string;
  id: number;
}

/** Category links (`/categories/<slug>_<id>`) on a city page. */
export function parseCityCategories(html: string, p: Place): CityCategory[] {
  const out = new Map<number, CityCategory>();
  const prefix = `/${p.lang}/${p.countryCode}/${p.city}/categories/`;
  const re = new RegExp(
    `${prefix.replace(/[/-]/g, "\\$&")}([a-z0-9-]+_(\\d+))(?=["'\\\\])`,
    "gi",
  );
  for (const m of html.matchAll(re)) {
    const id = Number(m[2]);
    if (!out.has(id)) out.set(id, { slug: m[1]!.toLowerCase(), id });
  }
  return [...out.values()];
}

// ------------------------------------------------------ category page

export interface ListingStore {
  id: string;
  slug: string;
  name: string | null;
  cuisine: string | null;
  ratingText: string | null;
  ratingVotes: string | null;
  eta: string | null;
  deliveryFee: number | null;
  deliveryFeeText: string | null;
  deliveryFeeNowText: string | null;
  currency: string | null;
  status: string | null;
  isNew: boolean | null;
  isTopRated: boolean | null;
  isSponsored: boolean | null;
  promotions: string[];
  imageUrl: string | null;
  logoUrl: string | null;
}

export interface CategoryFilter {
  id: string;
  title: string;
  /** `?type=` value, e.g. "pizza_34701" (Glovo reads only the id). */
  type: string;
}

export interface CategoryPage {
  categoryId: number | null;
  categoryTitle: string | null;
  cityName: string | null;
  /** Stores Glovo says the listing has (it renders at most 50). */
  totalStores: number | null;
  stores: ListingStore[];
  filters: CategoryFilter[];
}

const promoText = (p: unknown): string | null => {
  if (!isObj(p)) return null;
  const t = [str(p.benefit) ?? str(p.title), str(p.description)]
    .filter(Boolean)
    .join(" ");
  return t ? t + (p.isPrime === true ? " (Prime)" : "") : null;
};

export function toListingStore(e: Obj): ListingStore | null {
  const id = str(e.id) ?? (num(e.id) !== null ? String(e.id) : null);
  const slug = str(e.slug);
  if (!id || !slug) return null;
  const ratings = isObj(e.ratings) ? e.ratings : {};
  const fee = isObj(e.deliveryFee) ? e.deliveryFee : {};
  const meta = isObj(e.metadata) ? e.metadata : {};
  const img = isObj(e.image) ? e.image : {};
  const logo = isObj(e.logo) ? e.logo : {};
  const votes = str(ratings.votes);
  return {
    id,
    slug,
    name: str(e.title) ?? str(e.name),
    cuisine: str(e.tag),
    ratingText: percent(ratings.score) !== null ? str(ratings.score) : null,
    ratingVotes: votes ? votes.replace(/^\((.*)\)$/, "$1") : null,
    eta: str(e.eta),
    deliveryFee: num(meta.deliveryFee),
    deliveryFeeText: text(fee.baseFee),
    deliveryFeeNowText: text(fee.effectiveFee),
    currency: str(meta.deliveryFeeCurrency),
    status: isObj(e.availability) ? str(e.availability.status) : null,
    isNew: typeof e.isNew === "boolean" ? e.isNew : null,
    isTopRated: typeof e.isTopRated === "boolean" ? e.isTopRated : null,
    isSponsored: isObj(e.sponsored) ? e.sponsored.isSponsored === true : null,
    promotions: (Array.isArray(e.promotions) ? e.promotions : [])
      .map(promoText)
      .filter((p): p is string => !!p),
    imageUrl: imageUrl(img.lightImage),
    logoUrl: imageUrl(logo.lightImage),
  };
}

/** Parses a category (store list) page; null when it has no store list. */
export function parseCategoryPage(html: string): CategoryPage | null {
  const sd = findInPage(html, ["hydratedResponse"]);
  const hr = sd && isObj(sd.hydratedResponse) ? sd.hydratedResponse : null;
  if (!hr || !isObj(hr.stores)) return null;
  const stores = hr.stores;
  const entries = Array.isArray(stores.entries) ? stores.entries : [];
  const pagination = isObj(stores.pagination) ? stores.pagination : {};
  const category = isObj(hr.category) ? hr.category : {};
  const filters: CategoryFilter[] = [];
  for (const f of Array.isArray(hr.filters) ? hr.filters : []) {
    if (!isObj(f)) continue;
    const id = str(f.filterAttributeId);
    const title = str(f.filterAttributeTitle);
    if (!id || !/^\d+$/.test(id) || !title) continue;
    filters.push({ id, title, type: `${slugify(title) || "f"}_${id}` });
  }
  return {
    categoryId: num(category.categoryId),
    categoryTitle: str(category.title),
    cityName: str(sd!.cityName),
    totalStores: num(pagination.totalEntries),
    stores: entries
      .filter(isObj)
      .map(toListingStore)
      .filter((s): s is ListingStore => !!s),
    filters,
  };
}

// --------------------------------------------------------- store page

export interface MenuItem {
  productId: string | null;
  name: string;
  description: string | null;
  price: number | null;
  currency: string | null;
  priceText: string | null;
  /** Discounted price, when a promotion applies. */
  promoPrice: number | null;
  promotion: string | null;
  imageUrl: string | null;
  section: string | null;
}

export interface StorePage {
  id: string;
  name: string | null;
  slug: string | null;
  storeType: string | null;
  categoryId: number | null;
  cityCode: string | null;
  cuisines: string[];
  ratingText: string | null;
  isOpen: boolean | null;
  deliveryFee: number | null;
  serviceFee: number | null;
  imageUrl: string | null;
  /** "/es/es/madrid/categories/comida_1" */
  categoryPath: string | null;
  menu: MenuItem[];
}

/** Sections that repeat products from the real menu sections. */
const isDerivedSection = (slug: string | null) =>
  !!slug && /-(ts|pr)$/.test(slug);

function toMenuItem(d: Obj, section: string | null): MenuItem | null {
  const name = str(d.name);
  const pi = isObj(d.priceInfo) ? d.priceInfo : {};
  const price = num(pi.amount) ?? num(d.price);
  if (!name || (price === null && !str(pi.displayText))) return null;
  const promo = (Array.isArray(d.promotions) ? d.promotions : []).find(isObj);
  const promoInfo = promo && isObj(promo.priceInfo) ? promo.priceInfo : {};
  return {
    productId: str(d.id) ?? str(d.storeProductId) ?? str(d.externalId) ?? null,
    name,
    description: str(d.description),
    price,
    currency: str(pi.currencyCode),
    priceText: text(pi.displayText),
    promoPrice: promo ? (num(promoInfo.amount) ?? num(promo.price)) : null,
    promotion: promo ? (str(promo.title) ?? str(promo.type)) : null,
    imageUrl: imageUrl(d.imageUrl) ?? imageUrl(d.imageId),
    section,
  };
}

/** Menu items of a store content tree, deduplicated by product. */
export function parseMenu(content: unknown): MenuItem[] {
  const items = new Map<string, MenuItem & { derived: boolean }>();
  const body =
    isObj(content) && isObj(content.data) && Array.isArray(content.data.body)
      ? content.data.body
      : [];
  for (const block of body) {
    if (!isObj(block) || !isObj(block.data)) continue;
    const section = str(block.data.title);
    const derived = isDerivedSection(str(block.data.slug));
    for (const d of findObjects(block.data, ["name", "priceInfo"])) {
      const item = toMenuItem(d, section);
      if (!item) continue;
      const key =
        item.productId ?? `${item.name}|${item.price}|${item.description}`;
      const prev = items.get(key);
      // Keep the first real section a product is listed in.
      if (!prev || (prev.derived && !derived))
        items.set(key, { ...item, derived });
    }
  }
  return [...items.values()].map(({ derived: _, ...item }) => item);
}

/** Parses a store page; null when it isn't one (e.g. an unknown store). */
export function parseStorePage(html: string): StorePage | null {
  const page = findInPage(html, ["initialStoreContent", "store"]);
  if (!page || !isObj(page.store)) return null;
  const s = page.store;
  const id = num(s.id) !== null ? String(s.id) : str(s.id);
  if (!id) return null;
  const fee = isObj(s.deliveryFeeInfo) ? s.deliveryFeeInfo : {};
  return {
    id,
    name: str(s.name),
    slug: str(s.slug),
    storeType: str(s.category),
    categoryId: num(s.categoryId),
    cityCode: str(s.cityCode),
    cuisines: (Array.isArray(s.filters) ? s.filters : [])
      .filter(isObj)
      .map((f) => str(f.displayName) ?? str(f.name))
      .filter((f): f is string => !!f),
    ratingText: str(s.rating),
    isOpen: typeof s.open === "boolean" ? s.open : null,
    deliveryFee: num(fee.fee),
    serviceFee: num(s.serviceFee),
    imageUrl: imageUrl(s.imageId),
    categoryPath: str(page.categoryUrl),
    menu: parseMenu(page.initialStoreContent),
  };
}

/** Bot-check / captcha pages served with 200. */
export function isBlockPage(html: string): boolean {
  return (
    html.length < 20_000 &&
    /captcha|cf-chl|challenge-platform|Access denied|px-captcha/i.test(html)
  );
}
