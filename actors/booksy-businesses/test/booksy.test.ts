import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  isBlockPage,
  jsonLd,
  listingUrl,
  nuxtData,
  parseBusinessPage,
  parseBusinessUrl,
  parseListingPage,
  parseListingUrl,
  sitemapLocs,
  toBusiness,
  unflatten,
} from "../src/booksy.js";
import type { Page } from "../src/http.js";
import { InputError, normalizeInput } from "../src/input.js";
import { runBusinesses, type BusinessResult } from "../src/run.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const FULL = fixture("business-full.html");
const SMALL = fixture("business-small.html");
const UNCLAIMED = fixture("business-unclaimed.html");
const LISTING = fixture("listing-barber-nyc.html");
const US = { locale: "en-us", includeServices: true };

describe("devalue", () => {
  it("revives references, wrappers and cycles", () => {
    const flat = [
      { data: 1, list: 4 },
      ["Reactive", 2],
      { a: 3 },
      "x",
      [3, 5, -1],
      7,
    ];
    expect(unflatten(flat)).toEqual({
      data: { a: "x" },
      list: ["x", 7, null],
    });
    const cyc = unflatten([{ self: 0 }]) as { self: unknown };
    expect(cyc.self).toBe(cyc);
  });
  it("reads page data", () => {
    const data = nuxtData(FULL)!;
    expect(Object.keys(data)).toContain("business:395507");
    expect(nuxtData("<html></html>")).toBeNull();
  });
});

describe("URLs", () => {
  it("parses business URLs", () => {
    expect(
      parseBusinessUrl(
        "https://booksy.com/en-us/179699_mike-and-son-barbershop_barber-shop_30067_new-york-city",
      ),
    ).toEqual({
      locale: "en-us",
      id: "179699",
      nameSlug: "mike-and-son-barbershop",
      categorySlug: "barber-shop",
      cityId: "30067",
      citySlug: "new-york-city",
      url: "https://booksy.com/en-us/179699_mike-and-son-barbershop_barber-shop_30067_new-york-city",
    });
    expect(
      parseBusinessUrl("booksy.com/pl-pl/17303_gold-clinic"),
    ).toMatchObject({ id: "17303", categorySlug: null });
    expect(
      parseBusinessUrl("https://booksy.com/en-us/s/barber-shop"),
    ).toBeNull();
    expect(parseBusinessUrl("https://example.com/en-us/1_x")).toBeNull();
  });
  it("parses and builds listing URLs", () => {
    expect(
      parseListingUrl(
        "https://booksy.com/en-us/s/barber-shop/30067_new-york-city?businessesPage=3",
      ),
    ).toEqual({
      locale: "en-us",
      category: "barber-shop",
      city: "30067_new-york-city",
      page: 3,
      url: "https://booksy.com/en-us/s/barber-shop/30067_new-york-city",
    });
    expect(listingUrl("en-us", "nail-salon", null, 2)).toBe(
      "https://booksy.com/en-us/s/nail-salon?businessesPage=2",
    );
  });
  it("reads sitemap locs", () => {
    expect(
      sitemapLocs(
        "<urlset><url><loc>https://booksy.com/a?x=1&amp;y=2</loc></url><url><loc> https://booksy.com/b </loc></url></urlset>",
      ),
    ).toEqual(["https://booksy.com/a?x=1&y=2", "https://booksy.com/b"]);
  });
});

describe("business page", () => {
  it("reads a full business with services, staff and hours", () => {
    const b = parseBusinessPage(FULL, US)!;
    expect(b).toMatchObject({
      businessId: "395507",
      name: "Manhattan Barbershop NYC",
      url: "https://booksy.com/en-us/395507_manhattan-barbershop-nyc_barber-shop_30067_new-york-city",
      category: "Barbershop",
      city: "New York",
      country: "US",
      currency: "USD",
      rating: 4.9,
      reviewCount: 538,
      reviewsPerRating: { "1": 8, "2": 4, "3": 1, "4": 6, "5": 519 },
      isUnclaimed: false,
    });
    expect(b.address).toMatch(/238 8th Ave/);
    expect(b.postalCode).toBe("10011");
    expect(b.latitude).toBeCloseTo(40.74, 1);
    expect(b.openingHours[0]).toEqual({
      day: "Sunday",
      open: "10:00",
      close: "17:00",
    });
    expect(b.serviceCount).toBe(b.services!.length);
    expect(b.services!.length).toBeGreaterThanOrEqual(27);
    expect(b.services![0]).toEqual({
      name: "Men's Haircut",
      category: "Hair",
      variant: null,
      price: 45,
      priceText: "$45.00",
      promoPriceText: "$40.05",
      durationMinutes: 30,
      description: null,
    });
    expect(b.staff[0]).toEqual({ id: "296875", name: "Aladin MBS" });
    expect(b.staff.length).toBeGreaterThan(3);
    expect(b.imageUrl).toMatch(/^https:\/\//);
  });

  it("reads a small business", () => {
    const b = parseBusinessPage(SMALL, { ...US, includeServices: false })!;
    expect(b).toMatchObject({
      businessId: "1013627",
      name: "Cutbycam",
      rating: 4.84,
      reviewCount: 70,
      venueName: "True Cuts Barbershop",
    });
    expect(b).not.toHaveProperty("services");
    expect(b.staff).toEqual([{ id: "965643", name: "Cameron" }]);
    expect(b.openingHours).toHaveLength(6);
  });

  it("reads an unclaimed listing from JSON-LD and page data", () => {
    const b = parseBusinessPage(UNCLAIMED, US)!;
    expect(b).toMatchObject({
      businessId: "179699",
      name: "Mike and Son Barbershop",
      isUnclaimed: true,
      region: "NY",
      postalCode: "10007",
      website: "http://www.mikeandsonhair.com/barbershop/",
    });
    expect(b.address).toBe("130 Church St, New York, NY, 10007");
    expect(jsonLd(UNCLAIMED).map((x) => x["@type"])).toEqual([
      "HairSalon",
      "BreadcrumbList",
    ]);
  });

  it("rejects other pages", () => {
    expect(parseBusinessPage(LISTING, US)).toBeNull();
    expect(parseBusinessPage("<html></html>", US)).toBeNull();
    expect(isBlockPage("<p>captcha</p>")).toBe(true);
    expect(isBlockPage(FULL)).toBe(false);
  });
});

describe("listing page", () => {
  it("reads 20 businesses with top services", () => {
    const l = parseListingPage(LISTING)!;
    expect(l.total).toBe(645);
    expect(l.cityName).toBe("New York, NY");
    expect(l.businesses).toHaveLength(20);
    const b = toBusiness(l.businesses[0]!, US)!;
    expect(b).toMatchObject({
      businessId: "395507",
      name: "Manhattan Barbershop NYC",
      reviewCount: 538,
      isPromoted: true,
    });
    expect(b.services!.length).toBeGreaterThan(0);
  });
});

describe("input", () => {
  it("defaults to the US", () => {
    expect(normalizeInput({})).toMatchObject({
      country: "us",
      locale: "en-us",
      category: null,
      city: null,
      maxItems: 20,
    });
  });
  it("normalizes category, city and URLs", () => {
    const i = normalizeInput({
      country: "PL",
      category: "Barber Shop",
      city: "30067_New-York-City",
      businessUrls: [
        "https://booksy.com/en-us/179699_mike-and-son-barbershop_barber-shop_30067_new-york-city",
        "https://booksy.com/en-us/s/barber-shop/30067_new-york-city",
        "nope",
      ],
    });
    expect(i).toMatchObject({
      locale: "pl-pl",
      category: "barber-shop",
      city: "30067_new-york-city",
    });
    expect(i.businessUrls).toHaveLength(1);
    expect(i.listingUrls).toHaveLength(1);
    expect(i.warnings).toHaveLength(1);
    expect(normalizeInput({ city: "São Paulo" }).city).toBe("sao-paulo");
  });
  it("rejects unknown countries", () => {
    expect(() => normalizeInput({ country: "xx" })).toThrow(InputError);
  });
});

describe("run", () => {
  const C_SITEMAP =
    "<urlset><url><loc>https://booksy.com/en-us/s/barber-shop/30067_new-york-city</loc></url></urlset>";
  const B_SITEMAP =
    "<urlset>" +
    [
      "https://booksy.com/en-us/1013627_cutbycam_barber-shop_14795_tucson",
      "https://booksy.com/en-us/395507_manhattan-barbershop-nyc_barber-shop_30067_new-york-city",
    ]
      .map((u) => `<url><loc>${u}</loc></url>`)
      .join("") +
    "</urlset>";
  const get = async (url: string): Promise<Page> => {
    const html =
      url === "https://booksy.com/sitemap/sitemap_index.xml"
        ? "<sitemapindex><sitemap><loc>https://booksy.com/sitemap/us/sitemap_category_C_1.xml.gz</loc></sitemap><sitemap><loc>https://booksy.com/sitemap/us/sitemap_business_R_1.xml.gz</loc></sitemap><sitemap><loc>https://booksy.com/sitemap/us/sitemap_business_B_1.xml.gz</loc></sitemap></sitemapindex>"
        : url.endsWith("category_C_1.xml.gz")
          ? C_SITEMAP
          : url.endsWith("business_R_1.xml.gz")
            ? B_SITEMAP
            : url.includes("/s/barber-shop/30067_new-york-city")
              ? LISTING
              : url.includes("395507_")
                ? FULL
                : url.includes("1013627_")
                  ? SMALL
                  : null;
    if (html === null) throw new Error(`unexpected ${url}`);
    return { url, html };
  };

  it("resolves the city and walks the listing", async () => {
    const out: BusinessResult[] = [];
    const urls: string[] = [];
    const stats = await runBusinesses(
      normalizeInput({
        category: "barber-shop",
        city: "new-york-city",
        maxItems: 3,
        includeServices: false,
      }),
      {
        get: (u) => (urls.push(u), get(u)),
        emit: async (r) => (out.push(r), true),
      },
    );
    expect(out).toHaveLength(3);
    expect(stats.stopReason).toBe("maxItems");
    expect(out[0]!.listingUrl).toBe(
      "https://booksy.com/en-us/s/barber-shop/30067_new-york-city",
    );
    expect(urls).not.toContain(expect.stringContaining("395507_"));
  });

  it("filters business sitemaps by city, skipping unclaimed listings", async () => {
    const out: BusinessResult[] = [];
    const urls: string[] = [];
    await runBusinesses(normalizeInput({ city: "tucson" }), {
      get: (u) => (urls.push(u), get(u)),
      emit: async (r) => (out.push(r), true),
    });
    expect(out.map((o) => o.businessId)).toEqual(["1013627"]);
    expect(urls.some((u) => u.includes("_B_1"))).toBe(false);
  });
});
