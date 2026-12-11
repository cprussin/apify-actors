export const BASE_URL = "https://www.tradeindia.com";
export const SITEMAP_INDEX = `${BASE_URL}/sitemap_manufacturers_index.xml`;

/** One product listing (with its seller) from a category page. */
export interface Listing {
  /** "product": a product listing; "supplier": a supplier-only listing. */
  recordType: "product" | "supplier";
  productId: string | null;
  productName: string | null;
  productTitle: string | null;
  description: string | null;
  price: number | null;
  priceText: string | null;
  currency: string | null;
  priceUnit: string | null;
  minOrderQuantity: string | null;
  category: string | null;
  /** Products a supplier-only listing says it deals in. */
  dealsIn: string | null;
  specifications: Record<string, string>;
  tradeInformation: Record<string, string>;
  productUrl: string | null;
  imageUrl: string | null;
  companyName: string | null;
  companyId: string | null;
  companyUrl: string | null;
  businessType: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  establishedYear: number | null;
  memberSinceYears: number | null;
  isManufacturer: boolean | null;
  isExporter: boolean | null;
  isTrader: boolean | null;
  isSupplier: boolean | null;
  isDistributor: boolean | null;
  isVerified: boolean | null;
  hasTrustStamp: boolean | null;
  isPremiumSeller: boolean | null;
  isPaidMember: boolean | null;
}

export interface CategoryPage {
  /** Category title, e.g. "Led Lights". */
  title: string | null;
  /** Parent category breadcrumb, e.g. ["Condiments & Sauces"]. */
  breadcrumbs: string[];
  /** Total listings TradeIndia reports for the category. */
  totalListings: number | null;
  totalPages: number | null;
  listings: Listing[];
}

const str = (v: unknown): string | null => {
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v !== "string") return null;
  const t = v
    .replace(/\\015\\012|\\012|\\015/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
  return t ? t : null;
};
const num = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
const bool = (v: unknown): boolean | null =>
  typeof v === "boolean" ? v : v === 1 || v === 0 ? v === 1 : null;
const abs = (v: unknown): string | null => {
  const s = str(v);
  if (!s) return null;
  try {
    return new URL(s, BASE_URL).toString();
  } catch {
    return null;
  }
};

/** The page's Next.js `__NEXT_DATA__` JSON, or null. */
export function nextData(html: string): Record<string, unknown> | null {
  const m =
    /<script id="__NEXT_DATA__" type="application\/json"[^>]*>([\s\S]*?)<\/script>/.exec(
      html,
    );
  if (!m) return null;
  try {
    return JSON.parse(m[1]!) as Record<string, unknown>;
  } catch {
    return null;
  }
}

type Obj = Record<string, unknown>;
const get = (o: unknown, ...path: string[]): unknown =>
  path.reduce<unknown>(
    (cur, k) => (cur && typeof cur === "object" ? (cur as Obj)[k] : undefined),
    o,
  );

/** label -> value pairs of one custom-field group. */
function fields(info: unknown, group: string): Record<string, string> {
  const out: Record<string, string> = {};
  const list = get(info, group);
  if (!Array.isArray(list)) return out;
  for (const f of list as Obj[]) {
    const label = str(f.label_name);
    const value = str(f.value);
    if (label && value && !(label in out)) out[label] = value;
  }
  return out;
}

/** "Kilograms/Kilograms, Kilograms/Kilograms" -> "Kilograms". */
const unit = (v: string | undefined): string | null => {
  const first = v?.split(",")[0]?.trim();
  if (!first) return null;
  const [a, b] = first.split("/").map((x) => x.trim());
  return (b && b.startsWith(a ?? "") ? b : first) || null;
};

/** "441 INR (Approx.)" -> currency "INR". */
const currencyOf = (priceText: string | null): string | null =>
  /\b([A-Z]{3})\b/.exec(priceText ?? "")?.[1] ?? null;

export function toListing(it: Obj): Listing {
  const info = it.custom_field_data_meta_info;
  const pq = fields(info, "Price_And_Quantity");
  const priceText = str(it.price);
  const price = num(it.price_es) ?? num(/[\d.]+/.exec(priceText ?? "")?.[0]);
  const year = num(it.estd);
  const isProduct =
    it.is_product_record !== 0 && !!(it.product_id ?? it.product_name);
  return {
    recordType: isProduct ? "product" : "supplier",
    productId: str(it.product_id),
    productName: str(it.product_name),
    productTitle: str(it.long_tail_prod_name),
    description: str(it.product_description),
    price: price && price > 0 ? price : null,
    priceText,
    currency: str(it.currency) ?? currencyOf(priceText),
    priceUnit: unit(pq["Unit of Price"]),
    minOrderQuantity:
      pq["Minimum Order Quantity"] !== undefined
        ? [pq["Minimum Order Quantity"], pq["Unit of Measure"]]
            .filter(Boolean)
            .join(" ")
        : null,
    category: str(it.category_name) ?? str(it.p_category_name),
    dealsIn:
      str(it.deals_in)?.replace(/\s*,\s*$/, "") ??
      str(it.prod_manu)?.replace(/\s*,\s*$/, "") ??
      null,
    specifications: fields(info, "Product_Specifications"),
    tradeInformation: fields(info, "Trade_Information"),
    productUrl: abs(it.prod_url),
    imageUrl: abs(it.product_image),
    companyName: str(it.co_name),
    companyId: str(it.profile_id),
    companyUrl: abs(it.profile_url),
    businessType: str(it.business_type),
    city: str(it.city),
    state: str(it.state),
    country: str(it.country_name),
    establishedYear: year && year > 1800 && year < 2100 ? year : null,
    memberSinceYears: num(it.member_since),
    isManufacturer: bool(it.ifmanu),
    isExporter: bool(it.ifexporter),
    isTrader: bool(it.iftrader),
    isSupplier: bool(it.ifsupplier),
    isDistributor: bool(it.ifdistributor),
    isVerified: bool(it.has_ti_verified),
    hasTrustStamp: bool(it.has_trust_stamp),
    isPremiumSeller:
      it.premium_seller === true ||
      it.super_seller === true ||
      it.super_premium_seller === true
        ? true
        : bool(it.premium_seller),
    isPaidMember: bool(it.ifpaid),
  };
}

/** Parse a /manufacturers/<slug>.html category page; null if it isn't one. */
export function parseCategoryPage(html: string): CategoryPage | null {
  const d = nextData(html);
  const mc = get(
    d,
    "props",
    "pageProps",
    "initialState",
    "manufacturer",
    "manufacturer_page",
    "manufacturer_page_res",
    "mcatData",
  ) as Obj | undefined;
  const ld = mc?.listing_data as Obj | undefined;
  if (!ld || !Array.isArray(ld.listing_data)) return null;
  const crumbs = (get(mc, "manu_breadcrumbs_data", "data") ?? []) as Obj[];
  return {
    title: str(ld.title),
    breadcrumbs: Array.isArray(crumbs)
      ? crumbs
          .slice(1, -1)
          .map((c) => str(c.show_text))
          .filter((c): c is string => !!c)
      : [],
    totalListings: num(ld.listing_count),
    totalPages: num(get(ld, "pagination", "total_pages")),
    listings: (ld.listing_data as Obj[]).map(toListing),
  };
}

/** `<loc>` URLs of a sitemap or sitemap index. */
export function sitemapLocs(xml: string): string[] {
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) =>
    m[1]!.replace(/&amp;/g, "&"),
  );
}

/** Category slug from a category page URL, e.g. "led-lights". */
export function slugFromUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (!/(^|\.)tradeindia\.com$/.test(u.hostname)) return null;
    return (
      /^\/manufacturers\/([a-z0-9][a-z0-9-]*)\.html$/i
        .exec(u.pathname)?.[1]
        ?.toLowerCase() ?? null
    );
  } catch {
    return null;
  }
}

export const categoryUrl = (slug: string) =>
  `${BASE_URL}/manufacturers/${slug}.html`;

/** "LED Lights" -> "led-lights". */
export const slugify = (s: string): string =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/**
 * Rank sitemap slugs for a keyword: the exact slug first, then slugs that
 * contain every keyword word, shortest first.
 */
export function matchSlugs(
  keyword: string,
  slugs: Iterable<string>,
  limit: number,
): string[] {
  const exact = slugify(keyword);
  if (!exact) return [];
  const words = exact.split("-");
  // Singular/plural variants of the keyword count as exact matches.
  const variants = new Set([
    exact,
    `${exact}s`,
    `${exact}es`,
    exact.replace(/e?s$/, ""),
  ]);
  const has = (parts: Set<string>, w: string) =>
    parts.has(w) ||
    parts.has(`${w}s`) ||
    parts.has(`${w}es`) ||
    parts.has(w.replace(/e?s$/, ""));
  const top: string[] = [];
  const hits: string[] = [];
  for (const s of slugs) {
    if (variants.has(s)) {
      top.push(s);
      continue;
    }
    const parts = new Set(s.split("-"));
    if (words.every((w) => has(parts, w))) hits.push(s);
  }
  const byLen = (a: string, b: string) =>
    a.length - b.length || a.localeCompare(b);
  top.sort((a, b) => (a === exact ? -1 : b === exact ? 1 : byLen(a, b)));
  hits.sort(byLen);
  return [...top, ...hits].slice(0, limit);
}
