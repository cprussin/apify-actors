import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  areaSlug,
  countyFromAddress,
  parseAmount,
  parseListingPage,
  parseSearchPage,
  parseStartUrl,
  pricePeriod,
  redactPhones,
  searchUrl,
  withPage,
} from "../src/daft.js";
import { HttpError, type Page } from "../src/http.js";
import { InputError, normalizeInput } from "../src/input.js";
import { Robots } from "../src/robots.js";
import { RobotsError, runDaft, type PropertyResult } from "../src/run.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const ROBOTS = fixture("robots.txt");
const SALE = fixture("sale-dublin.html");
const SALE2 = fixture("sale-dublin-p2.html");
const RENT = fixture("rent-cork.html");
const DETAIL = fixture("detail-6678479.html");
const PRIVATE = fixture("detail-6707982-private.html");
const BASE = "https://www.daft.ie";

describe("URLs", () => {
  const q = {
    section: "sale" as const,
    area: "dublin",
    minPrice: null,
    maxPrice: null,
    minBeds: null,
    maxBeds: null,
  };
  it("builds search URLs", () => {
    expect(searchUrl(q)).toBe(`${BASE}/property-for-sale/dublin`);
    expect(searchUrl(q, 3)).toBe(`${BASE}/property-for-sale/dublin?page=3`);
    expect(
      searchUrl({
        ...q,
        section: "rent",
        area: "cork",
        maxPrice: 3000,
        minBeds: 2,
      }),
    ).toBe(`${BASE}/property-for-rent/cork?rentalPrice_to=3000&numBeds_from=2`);
    expect(withPage(`${BASE}/property-for-sale/dublin?numBeds_from=2`, 2)).toBe(
      `${BASE}/property-for-sale/dublin?numBeds_from=2&page=2`,
    );
  });
  it("normalizes areas and start URLs", () => {
    expect(areaSlug("Co. Cork")).toBe("cork");
    expect(areaSlug("Galway City")).toBe("galway-city");
    expect(
      parseStartUrl(`${BASE}/for-sale/some-house-dublin-18/6678479`),
    ).toEqual({
      kind: "listing",
      url: `${BASE}/for-sale/some-house-dublin-18/6678479`,
      id: "6678479",
    });
    expect(
      parseStartUrl(
        `${BASE}/property-for-rent/cork/houses?page=4&rentalPrice_to=2000`,
      ),
    ).toEqual({
      kind: "search",
      section: "rent",
      url: `${BASE}/property-for-rent/cork/houses?rentalPrice_to=2000`,
    });
    expect(parseStartUrl("https://example.com/property-for-sale/x")).toBeNull();
  });
  it("only fetches what robots.txt allows", () => {
    const r = Robots.parse(ROBOTS);
    for (const p of [
      "/property-for-sale/dublin",
      "/property-for-sale/dublin?page=2",
      "/property-for-rent/cork?rentalPrice_to=3000&numBeds_from=2&page=3",
      "/for-sale/the-old-station-masters-house-dublin-road-shankill-dublin-18/6678479",
    ])
      expect(r.isAllowed(p), p).toBe(true);
    for (const p of [
      "/api/v2/ads",
      "/property-for-sale/dublin?from_search=1",
      "/sort_by=price",
    ])
      expect(r.isAllowed(p), p).toBe(false);
  });
  it("parses prices and addresses", () => {
    expect(parseAmount("€1,475,000")).toBe(1475000);
    expect(parseAmount("From €2,500 per month")).toBe(2500);
    expect(parseAmount("Price on Application")).toBeNull();
    expect(pricePeriod("€350 per week")).toBe("week");
    expect(pricePeriod("€1,475,000")).toBeNull();
    expect(countyFromAddress("Kilmona, Grenagh, Co. Cork")).toBe("Cork");
    expect(countyFromAddress("Rockwood, Claregalway, Co Galway")).toBe(
      "Galway",
    );
    expect(countyFromAddress("5 Main St, Dublin 24, D24N8X8")).toBe("Dublin");
    expect(redactPhones("Call 087 123 4567 or +353 1 234 5678.")).toBe(
      "Call [phone removed] or [phone removed].",
    );
    expect(redactPhones("Email jo.bloggs+rent@mail.example.ie now")).toBe(
      "Email [email removed] now",
    );
  });
});

describe("parsers", () => {
  it("parses sale search results", () => {
    const p = parseSearchPage(SALE)!;
    expect(p).toMatchObject({
      totalResults: 4075,
      totalPages: 204,
      currentPage: 1,
    });
    expect(p.listings).toHaveLength(20);
    expect(p.listings[0]).toMatchObject({
      id: "6678479",
      section: "sale",
      price: 1475000,
      bedrooms: 6,
      bathrooms: 5,
      propertyType: "Detached",
      floorArea: 433,
      floorAreaUnit: "m2",
      berRating: "SI_666",
      county: "Dublin",
      eircode: "D18 Y6Y8",
      latitude: 53.233707,
      longitude: -6.124625,
      sellerType: "BRANDED_AGENT",
      agency: "Lisney Sotheby's International Realty (Dalkey)",
      agentName: "Rory Kirwan",
      agentPhone: "01 285 1005",
      url: `${BASE}/for-sale/the-old-station-masters-house-dublin-road-shankill-dublin-18/6678479`,
    });
    expect(p.listings[0]!.publishedAt).toMatch(/^2026-10-\d\dT/);
    expect(p.listings[0]!.imageUrl).toMatch(/^https:\/\/media\.daft\.ie\//);
    expect(parseSearchPage(SALE2)!.currentPage).toBe(2);
  });
  it("drops private sellers' contacts", () => {
    const p = parseSearchPage(RENT)!;
    const priv = p.listings.filter((l) => l.sellerType === "PRIVATE_USER");
    expect(priv.length).toBeGreaterThan(5);
    for (const l of priv) {
      expect(l.agentName).toBeNull();
      expect(l.agentPhone).toBeNull();
      expect(l.agency).toBeNull();
    }
    const r = p.listings[0]!;
    expect(r).toMatchObject({
      section: "rent",
      price: 2500,
      pricePeriod: "month",
      county: "Cork",
    });
    const d = parseListingPage(PRIVATE)!;
    expect(d.agentPhone).toBeNull();
    expect(JSON.stringify(d)).not.toContain("0850000000");
  });
  it("parses listing pages", () => {
    const d = parseListingPage(DETAIL)!;
    expect(d).toMatchObject({
      id: "6678479",
      price: 1475000,
      county: "Dublin",
      eircode: "D18 Y6Y8",
      address:
        "The Old Station Master's House, Dublin Road, Shankill, Dublin 18",
      firstPublishedAt: "2026-10-21",
      views: 3109,
    });
    expect(d.description).toContain("1861");
    expect(d.features.length).toBeGreaterThan(3);
    expect(d.images[0]).toMatch(/^https:\/\/media\.daft\.ie\//);
    expect(parseListingPage(SALE)).toBeNull();
    expect(parseSearchPage(DETAIL)).toBeNull();
  });
});

describe("input", () => {
  it("defaults to Dublin sales", () => {
    const i = normalizeInput({});
    expect(i.searches).toEqual([
      { url: `${BASE}/property-for-sale/dublin`, section: "sale" },
    ]);
    expect(i.includeDetails).toBe(false);
  });
  it("builds filtered searches and accepts URLs", () => {
    const i = normalizeInput({
      areas: ["Co. Cork", `${BASE}/for-rent/x-cork/6707982`],
      searchType: "rent",
      minPrice: 3000,
      maxPrice: 1000,
      minBeds: 2,
    });
    expect(i.searches[0]!.url).toBe(
      `${BASE}/property-for-rent/cork?rentalPrice_from=1000&rentalPrice_to=3000&numBeds_from=2`,
    );
    expect(i.listingUrls).toEqual([
      { url: `${BASE}/for-rent/x-cork/6707982`, id: "6707982" },
    ]);
    expect(i.warnings).toHaveLength(1);
  });
  it("rejects bad input", () => {
    expect(() => normalizeInput({ searchType: "auction" })).toThrow(InputError);
    expect(() => normalizeInput({ areas: ["!!"] })).toThrow(InputError);
  });
});

function fakeGet(routes: Record<string, string>, calls: string[] = []) {
  return async (url: string): Promise<Page> => {
    calls.push(url);
    const html = routes[url];
    if (html === undefined) throw new HttpError(404, "nope", url);
    return { url, html };
  };
}

describe("run", () => {
  const routes = {
    [`${BASE}/robots.txt`]: ROBOTS,
    [`${BASE}/property-for-sale/dublin`]: SALE,
    [`${BASE}/property-for-sale/dublin?page=2`]: SALE2,
    [`${BASE}/for-sale/the-old-station-masters-house-dublin-road-shankill-dublin-18/6678479`]:
      DETAIL,
  };

  it("pages through results without duplicates", async () => {
    const out: PropertyResult[] = [];
    const stats = await runDaft(normalizeInput({ maxItems: 30 }), {
      get: fakeGet(routes),
      emit: async (r, detailed) => (
        out.push(r),
        expect(detailed).toBe(false),
        true
      ),
      now: () => new Date("2026-10-29T00:00:00Z"),
    });
    expect(out).toHaveLength(30);
    expect(new Set(out.map((o) => o.id)).size).toBe(30);
    expect(stats).toMatchObject({ pages: 2, stopReason: "maxItems" });
    expect(stats.duplicates).toBeGreaterThan(0);
    expect(out[0]).toMatchObject({
      currency: "EUR",
      searchUrl: `${BASE}/property-for-sale/dublin`,
      scrapedAt: "2026-10-29T00:00:00.000Z",
    });
    expect(out[0]).not.toHaveProperty("description");
  });

  it("adds details and bills them", async () => {
    const out: [PropertyResult, boolean][] = [];
    const stats = await runDaft(
      normalizeInput({ maxItems: 2, includeDetails: true }),
      {
        get: fakeGet(routes),
        emit: async (r, d) => (out.push([r, d]), true),
        detailConcurrency: 1,
      },
    );
    expect(out[0]![1]).toBe(true);
    expect(out[0]![0]).toMatchObject({
      views: 3109,
      firstPublishedAt: "2026-10-21",
    });
    expect(out[0]![0].description).toContain("1861");
    // Second listing page 404s: search data kept, details not billed.
    expect(out[1]![1]).toBe(false);
    expect(out[1]![0].description).toBeNull();
    expect(stats).toMatchObject({ detailed: 1, detailErrors: 1 });
  });

  it("stops at the budget", async () => {
    const out: PropertyResult[] = [];
    const stats = await runDaft(normalizeInput({ maxItems: 50 }), {
      get: fakeGet(routes),
      emit: async (r) => (out.push(r), out.length < 4),
    });
    expect(out).toHaveLength(4);
    expect(stats.stopReason).toBe("budget");
  });

  it("refuses to crawl without a verifiable robots.txt", async () => {
    await expect(
      runDaft(normalizeInput({}), {
        get: async (u) => {
          throw new HttpError(503, "down", u);
        },
        emit: async () => true,
      }),
    ).rejects.toThrow(RobotsError);
  });

  it("reports unknown areas", async () => {
    await expect(
      runDaft(normalizeInput({ areas: ["atlantis"] }), {
        get: fakeGet(routes),
        emit: async () => true,
      }),
    ).rejects.toThrow(/check the area slug/);
  });
});
