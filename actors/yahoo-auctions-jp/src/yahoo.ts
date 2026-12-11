/**
 * Yahoo! Auctions Japan (auctions.yahoo.co.jp): search URLs and parsers for
 * the `__NEXT_DATA__` JSON embedded in search and item pages.
 *
 * robots.txt allows `/search/search?p=` and `/jp/auction/<id>` but disallows
 * closed (sold) searches, seller/user pages and many search parameters
 * (`n=`, `s1=`, `o1=`, `type=`, `mode=`, `istatus=`, ...), so only `p`,
 * `auccat`, `aucminprice`, `aucmaxprice` and `b` (paging) are ever used.
 */

export const BASE_URL = "https://auctions.yahoo.co.jp";
/** Results per search page (Yahoo's default; `n=` is disallowed). */
export const PAGE_SIZE = 50;

export interface SearchQuery {
  keyword: string | null;
  categoryId: string | null;
  minPrice: number | null;
  maxPrice: number | null;
}

/** Search page URL for `page` (1-based). */
export function searchUrl(q: SearchQuery, page = 1): string {
  const params = new URLSearchParams();
  if (q.keyword) params.set("p", q.keyword);
  if (q.categoryId) params.set("auccat", q.categoryId);
  if (q.minPrice !== null) params.set("aucminprice", String(q.minPrice));
  if (q.maxPrice !== null) params.set("aucmaxprice", String(q.maxPrice));
  if (page > 1) params.set("b", String(1 + (page - 1) * PAGE_SIZE));
  return `${BASE_URL}/search/search?${params}`;
}

export const itemUrl = (id: string) => `${BASE_URL}/jp/auction/${id}`;

/** Auction IDs: a letter prefix (optional) and digits, e.g. w1249333440. */
const AUCTION_ID = /^[a-z]?\d{6,12}$/i;

export function auctionIdFromUrl(u: string): string | null {
  const m = /\/jp\/auction\/([a-z]?\d{6,12})(?:[/?#]|$)/i.exec(u);
  if (m) return m[1]!;
  return AUCTION_ID.test(u.trim()) ? u.trim() : null;
}

/** Category ID from a number or a Yahoo! Auctions category URL. */
export function categoryIdFrom(v: string): string | null {
  const s = v.trim();
  if (/^\d{1,12}$/.test(s)) return s === "0" ? null : s;
  const m =
    /\/category\/list\/(?:[^/?#]*-)?(\d{1,12})(?:[/?#]|$)/.exec(s) ??
    /[?&]auccat=(\d{1,12})/.exec(s);
  return m && m[1] !== "0" ? m[1]! : null;
}

/** Item condition codes used in search results. */
export const CONDITIONS: Record<string, string> = {
  NEW: "New (unused)",
  USED10: "Like new",
  USED20: "No noticeable scratches or stains",
  USED40: "Some scratches or stains",
  USED60: "Scratches or stains",
  USED80: "Poor overall condition",
  JUNK: "Junk (for parts)",
};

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

/** Captcha / bot-check pages instead of content. */
export function isBlockPage(html: string): boolean {
  return (
    !html.includes("__NEXT_DATA__") &&
    /captcha|unusual traffic|アクセスが集中|Just a moment\.\.\.|Access Denied/i.test(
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

const initialState = (data: unknown): Obj | null =>
  obj(obj(obj(obj(data)?.props)?.pageProps)?.initialState) ??
  obj(obj(obj(data)?.props)?.initialState);

/** One search result card. */
export interface SearchItem {
  auctionId: string;
  title: string | null;
  price: number | null;
  buyNowPrice: number | null;
  shippingFee: number | null;
  isFreeShipping: boolean | null;
  bids: number | null;
  watchCount: number | null;
  startTime: string | null;
  endTime: string | null;
  isFixedPrice: boolean | null;
  condition: string | null;
  categoryId: string | null;
  categoryName: string | null;
  categoryPath: string[];
  sellerId: string | null;
  sellerIsStore: boolean | null;
  sellerRating: string | null;
  imageUrl: string | null;
}

export interface SearchPage {
  items: SearchItem[];
  totalResults: number | null;
}

/** Full-size image URL from a resized thumbnail (auc-pctr.c.yimg.jp/i/...). */
export function fullImageUrl(u: string | null): string | null {
  if (!u) return null;
  const m = /^https?:\/\/auc-pctr\.c\.yimg\.jp\/i\/([^?]+)/.exec(u);
  return m ? `https://${m[1]}` : u;
}

const pathNames = (v: unknown): string[] =>
  arr(v)
    .map((c) => str(obj(c)?.name))
    .filter((n): n is string => !!n)
    // Root node ("オークション" / "すべて") is not a category.
    .filter((_, i, all) => !(i === 0 && all.length > 1));

function parseCard(v: unknown): SearchItem | null {
  const o = obj(v);
  const id = str(o?.auctionId);
  if (!o || !id) return null;
  const seller = obj(o.seller);
  const cat = obj(o.category);
  return {
    auctionId: id,
    title: str(o.title),
    price: num(o.price),
    buyNowPrice: num(o.buyNowPrice),
    shippingFee: num(o.currentPriceShippingFee),
    isFreeShipping:
      typeof o.isFreeShipping === "boolean" ? o.isFreeShipping : null,
    bids: num(o.bidCount),
    watchCount: num(o.watchCount),
    startTime: str(o.startTime),
    endTime: str(o.endTime),
    isFixedPrice: typeof o.isFixedPrice === "boolean" ? o.isFixedPrice : null,
    condition: str(o.itemCondition),
    categoryId: str(cat?.id),
    categoryName: str(cat?.name),
    categoryPath: pathNames(o.categoryPath),
    sellerId: str(seller?.userId),
    sellerIsStore: typeof seller?.isStore === "boolean" ? seller.isStore : null,
    sellerRating: str(seller?.goodRating),
    imageUrl: fullImageUrl(str(o.imageUrl)),
  };
}

/** Parses a search page; null if it has no search data. */
export function parseSearchPage(html: string): SearchPage | null {
  const listing = obj(
    obj(obj(initialState(extractNextData(html))?.search)?.items)?.listing,
  );
  if (!listing || !Array.isArray(listing.items)) return null;
  return {
    items: listing.items.map(parseCard).filter((i): i is SearchItem => !!i),
    totalResults: num(listing.totalResultsAvailable),
  };
}

/** Fields only the item page has. */
export interface ItemDetails {
  auctionId: string;
  title: string | null;
  price: number | null;
  buyNowPrice: number | null;
  startPrice: number | null;
  quantity: number | null;
  bids: number | null;
  watchCount: number | null;
  startTime: string | null;
  endTime: string | null;
  status: string | null;
  conditionName: string | null;
  categoryId: string | null;
  categoryPath: string[];
  brand: string | null;
  sellerId: string | null;
  sellerName: string | null;
  sellerIsStore: boolean | null;
  sellerRating: string | null;
  sellerRatingCount: number | null;
  sellerLocation: string | null;
  images: string[];
  description: string | null;
}

/** Parses an item page; null if it has no item data. */
export function parseItemPage(html: string): ItemDetails | null {
  const it = obj(
    obj(obj(initialState(extractNextData(html))?.item)?.detail)?.item,
  );
  const id = str(it?.auctionId);
  if (!it || !id) return null;
  const seller = obj(it.seller);
  const rating = obj(seller?.rating);
  const catPath = arr(obj(it.category)?.path);
  const brands = pathNames([{}, ...arr(obj(it.brand)?.path)]);
  const description = arr(it.description)
    .map((l) => (typeof l === "string" ? l.trim() : ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return {
    auctionId: id,
    title: str(it.title),
    // Store items are listed tax-exclusive; taxin* is what bidders pay.
    price: num(it.taxinPrice) ?? num(it.price),
    buyNowPrice: num(it.taxinBidorbuy) ?? num(it.bidorbuy),
    startPrice: num(it.taxinStartPrice) ?? num(it.initPrice),
    quantity: num(it.quantity),
    bids: num(it.bids),
    watchCount: num(it.watchListNum),
    startTime: str(it.startTime),
    endTime: str(it.endTime),
    status: str(it.status),
    conditionName: str(it.conditionName),
    categoryId: str(obj(catPath[catPath.length - 1])?.id),
    categoryPath: pathNames(catPath),
    brand: brands[brands.length - 1] ?? null,
    sellerId: str(seller?.aucUserId),
    sellerName: str(seller?.displayName),
    sellerIsStore: typeof seller?.isStore === "boolean" ? seller.isStore : null,
    sellerRating: str(rating?.goodRating),
    sellerRatingCount: num(rating?.summary),
    sellerLocation: str(obj(seller?.location)?.prefecture),
    images: arr(it.img)
      .map((i) => str(obj(i)?.image))
      .filter((u): u is string => !!u),
    description: description || null,
  };
}
