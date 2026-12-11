import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HttpError, type Page } from "../src/http.js";
import { InputError, normalizeInput } from "../src/input.js";
import { Robots } from "../src/robots.js";
import {
  loadRobots,
  RobotsError,
  runSearch,
  type AuctionResult,
} from "../src/run.js";
import {
  auctionIdFromUrl,
  categoryIdFrom,
  fullImageUrl,
  isBlockPage,
  parseItemPage,
  parseSearchPage,
  searchUrl,
} from "../src/yahoo.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const ROBOTS = fixture("robots.txt");
const S1 = fixture("search-nintendo.html");
const S2 = fixture("search-nintendo-p2.html");
const ITEM = fixture("item-w1249333440.html");
const ITEM2 = fixture("item-l1250178358.html");

describe("URLs", () => {
  const q = {
    keyword: "nintendo",
    categoryId: null,
    minPrice: null,
    maxPrice: null,
  };
  it("builds search URLs with paging", () => {
    expect(searchUrl(q)).toBe(
      "https://auctions.yahoo.co.jp/search/search?p=nintendo",
    );
    expect(searchUrl(q, 3)).toBe(
      "https://auctions.yahoo.co.jp/search/search?p=nintendo&b=101",
    );
    expect(
      searchUrl(
        {
          keyword: "ポケモン カード",
          categoryId: "25464",
          minPrice: 100,
          maxPrice: 5000,
        },
        2,
      ),
    ).toBe(
      "https://auctions.yahoo.co.jp/search/search?p=%E3%83%9D%E3%82%B1%E3%83%A2%E3%83%B3+%E3%82%AB%E3%83%BC%E3%83%89&auccat=25464&aucminprice=100&aucmaxprice=5000&b=51",
    );
  });

  it("only builds URLs robots.txt allows", () => {
    const r = Robots.parse(ROBOTS);
    const qs = [
      q,
      {
        keyword: "pokemon",
        categoryId: "2084315794",
        minPrice: 1,
        maxPrice: 9,
      },
      { keyword: null, categoryId: "25464", minPrice: null, maxPrice: null },
      {
        keyword: "n=1 type= mode=",
        categoryId: null,
        minPrice: null,
        maxPrice: null,
      },
    ];
    for (const x of qs)
      for (const p of [1, 2, 50]) {
        const u = new URL(searchUrl(x, p));
        expect(r.isAllowed(u.pathname + u.search), u.href).toBe(true);
      }
    expect(r.isAllowed("/jp/auction/w1249333440")).toBe(true);
    // Sanity: the matcher does block what robots.txt disallows.
    expect(r.isAllowed("/jp/closedsearch?p=x")).toBe(false);
    expect(r.isAllowed("/search/search?p=x&n=100")).toBe(false);
    expect(r.isAllowed("/seller/abc?sid=1")).toBe(false);
  });

  it("parses IDs and categories", () => {
    expect(
      auctionIdFromUrl(
        "https://auctions.yahoo.co.jp/jp/auction/w1249333440?x=1",
      ),
    ).toBe("w1249333440");
    expect(auctionIdFromUrl("1249953982")).toBe("1249953982");
    expect(auctionIdFromUrl("hello")).toBeNull();
    expect(categoryIdFrom("2084315794")).toBe("2084315794");
    expect(
      categoryIdFrom("https://auctions.yahoo.co.jp/category/list/2084315794/"),
    ).toBe("2084315794");
    expect(
      categoryIdFrom(
        "https://auctions.yahoo.co.jp/category/list/%E3%82%B2%E3%83%BC%E3%83%A0-2084315794/?p=x",
      ),
    ).toBe("2084315794");
    expect(
      categoryIdFrom(
        "https://auctions.yahoo.co.jp/search/search?auccat=22844&p=x",
      ),
    ).toBe("22844");
    expect(categoryIdFrom("0")).toBeNull();
    expect(categoryIdFrom("games")).toBeNull();
  });

  it("turns thumbnails into full-size image URLs", () => {
    expect(
      fullImageUrl(
        "https://auc-pctr.c.yimg.jp/i/auctions.c.yimg.jp/images.auctions.yahoo.co.jp/image/a/b.jpg?pri=l&w=300",
      ),
    ).toBe(
      "https://auctions.c.yimg.jp/images.auctions.yahoo.co.jp/image/a/b.jpg",
    );
    expect(fullImageUrl("https://x.test/a.jpg")).toBe("https://x.test/a.jpg");
  });
});

describe("parsers", () => {
  it("parses search results", () => {
    const p = parseSearchPage(S1)!;
    expect(p.totalResults).toBe(212953);
    expect(p.items).toHaveLength(12);
    const a = p.items[0]!;
    expect(a).toMatchObject({
      auctionId: "w1249333440",
      price: 23001,
      buyNowPrice: null,
      shippingFee: 800,
      bids: 1,
      watchCount: 2,
      endTime: "2026-10-29T23:37:48+09:00",
      condition: "USED40",
      categoryId: "2084315794",
      categoryName: "ニンテンドースイッチ本体",
      sellerIsStore: true,
      sellerRating: "99.5%",
    });
    expect(a.categoryPath[0]).toBe("おもちゃ、ゲーム");
    expect(a.imageUrl).toMatch(/^https:\/\/auctions\.c\.yimg\.jp\/images/);
    for (const i of p.items) {
      expect(i.auctionId).toMatch(/^[a-z]?\d+$/);
      expect(i.title).toBeTruthy();
      expect(i.price).toBeGreaterThan(0);
    }
    expect(parseSearchPage(S2)!.items[0]!.auctionId).toBe("c1250027113");
  });

  it("parses item pages", () => {
    const d = parseItemPage(ITEM)!;
    expect(d).toMatchObject({
      auctionId: "w1249333440",
      price: 23001,
      startPrice: 23001,
      bids: 1,
      quantity: 1,
      status: "open",
      conditionName: "やや傷や汚れあり",
      categoryId: "2084315794",
      brand: "Nintendo Switch",
      sellerName: "質みなみ",
      sellerIsStore: true,
      sellerRatingCount: 39208,
      sellerLocation: "福岡県",
    });
    expect(d.images.length).toBeGreaterThan(3);
    expect(d.description).toContain("HEG-S-KCAAA");
    const d2 = parseItemPage(ITEM2)!;
    expect(d2).toMatchObject({
      price: 62800,
      buyNowPrice: 64800,
      startPrice: 59800,
    });
    expect(JSON.stringify(d2)).not.toContain("highestBidders");
  });

  it("rejects other pages", () => {
    expect(parseSearchPage("<html></html>")).toBeNull();
    expect(parseItemPage(S1)).toBeNull();
    expect(isBlockPage("<html><title>Just a moment...</title></html>")).toBe(
      true,
    );
    expect(isBlockPage(S1)).toBe(false);
  });
});

describe("input", () => {
  it("uses the default keyword when empty", () => {
    const i = normalizeInput({});
    expect(i.query.keyword).toBe("nintendo switch");
    expect(i.maxItems).toBe(20);
    expect(i.includeDetails).toBe(false);
  });
  it("accepts a category alone and fixes price ranges", () => {
    const i = normalizeInput({
      category: "https://auctions.yahoo.co.jp/category/list/25464/",
      minPrice: 5000,
      maxPrice: 100,
      maxItems: 99999,
    });
    expect(i.query).toEqual({
      keyword: null,
      categoryId: "25464",
      minPrice: 100,
      maxPrice: 5000,
    });
    expect(i.maxItems).toBe(5000);
    expect(i.warnings).toHaveLength(2);
  });
  it("rejects bad categories", () => {
    expect(() => normalizeInput({ category: "toys" })).toThrow(InputError);
  });
});

const page = (url: string, html: string): Page => ({ url, html });

function fakeGet(routes: Record<string, string>, calls: string[] = []) {
  return async (url: string): Promise<Page> => {
    calls.push(url);
    const html = routes[url];
    if (html === undefined) throw new HttpError(404, "nope", url);
    return page(url, html);
  };
}

const BASE = "https://auctions.yahoo.co.jp";

describe("run", () => {
  it("pages through results and stops at maxItems", async () => {
    const calls: string[] = [];
    const out: AuctionResult[] = [];
    const stats = await runSearch(
      normalizeInput({ keyword: "nintendo", maxItems: 15 }),
      {
        get: fakeGet(
          {
            [`${BASE}/robots.txt`]: ROBOTS,
            [`${BASE}/search/search?p=nintendo`]: S1,
            [`${BASE}/search/search?p=nintendo&b=51`]: S2,
          },
          calls,
        ),
        emit: async (r) => (out.push(r), true),
        now: () => new Date("2026-10-29T00:00:00Z"),
      },
    );
    expect(out).toHaveLength(15);
    expect(stats).toMatchObject({
      pages: 2,
      emitted: 15,
      stopReason: "maxItems",
    });
    expect(out[0]).toMatchObject({
      auctionId: "w1249333440",
      url: `${BASE}/jp/auction/w1249333440`,
      currentPrice: 23001,
      currency: "JPY",
      conditionLabel: "Some scratches or stains",
      categoryPath: expect.stringContaining(" > "),
      scrapedAt: "2026-10-29T00:00:00.000Z",
    });
    expect(out[0]).not.toHaveProperty("description");
    expect(calls).not.toContain(`${BASE}/jp/auction/w1249333440`);
  });

  it("adds item details", async () => {
    const out: AuctionResult[] = [];
    const routes: Record<string, string> = {
      [`${BASE}/robots.txt`]: ROBOTS,
      [`${BASE}/search/search?p=nintendo`]: S1,
      [`${BASE}/jp/auction/w1249333440`]: ITEM,
    };
    const stats = await runSearch(
      normalizeInput({
        keyword: "nintendo",
        maxItems: 2,
        includeDetails: true,
      }),
      {
        get: fakeGet(routes),
        emit: async (r) => (out.push(r), true),
        detailConcurrency: 1,
      },
    );
    expect(out[0]).toMatchObject({
      sellerName: "質みなみ",
      brand: "Nintendo Switch",
      description: expect.stringContaining("HEG-S-KCAAA"),
    });
    expect(out[0]!.images!.length).toBeGreaterThan(3);
    // Second item page 404s: search data is kept.
    expect(out[1]).toMatchObject({ sellerName: null, description: null });
    expect(stats.detailErrors).toBe(1);
  });

  it("stops when the budget runs out", async () => {
    const out: AuctionResult[] = [];
    const stats = await runSearch(
      normalizeInput({ keyword: "nintendo", maxItems: 50 }),
      {
        get: fakeGet({
          [`${BASE}/robots.txt`]: ROBOTS,
          [`${BASE}/search/search?p=nintendo`]: S1,
        }),
        emit: async (r) => (out.push(r), out.length < 3),
      },
    );
    expect(out).toHaveLength(3);
    expect(stats.stopReason).toBe("budget");
  });

  it("refuses to crawl when robots.txt disallows or is unverifiable", async () => {
    const deny = "User-agent: *\nDisallow: /search/\n";
    await expect(
      runSearch(normalizeInput({ keyword: "x" }), {
        get: fakeGet({ [`${BASE}/robots.txt`]: deny }),
        emit: async () => true,
      }),
    ).rejects.toThrow(RobotsError);
    const own =
      "User-agent: *\nAllow: /\n\nUser-agent: yahoo-auctions-jp\nDisallow: /\n";
    const allowed = await loadRobots(
      fakeGet({ [`${BASE}/robots.txt`]: own }),
      "yahoo-auctions-jp",
    );
    expect(allowed(`${BASE}/search/search?p=x`)).toBe(false);
    await expect(
      loadRobots(async (u) => {
        throw new HttpError(503, "down", u);
      }, "*"),
    ).rejects.toThrow(RobotsError);
  });
});
