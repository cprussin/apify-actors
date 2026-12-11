import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Client, HttpError, USER_AGENT, type FetchLike } from "../src/http.js";
import { citySlug, InputError, normalizeInput } from "../src/input.js";
import { runVenues, type VenueResult } from "../src/run.js";
import {
  cityVenues,
  countryVenueSitemaps,
  parseVenuePage,
  parseVenueUrl,
  sitemapCities,
  venueUrl,
} from "../src/wolt.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const SUSHI = fixture("venue-sushinroll.html");
const BUDAPEST = fixture("venue-budapest.html");
const STORE = fixture("venue-k-supermarket.html");
const INDEX = fixture("sitemap.xml");
const VENUES = fixture("venues-fin-1.xml");
const SUSHI_URL = "https://wolt.com/en/fin/helsinki/restaurant/sushinroll";
const STORE_URL = "https://wolt.com/en/fin/helsinki/venue/k-supermarket-viikki";

describe("parseVenuePage", () => {
  it("parses a restaurant with its full menu", () => {
    const v = parseVenuePage(SUSHI, SUSHI_URL)!;
    expect(v).toMatchObject({
      venueId: "68c00aa0a0176418d55abf5b",
      slug: "sushinroll",
      name: "SushiNRoll",
      productLine: "restaurant",
      address: "Kapteeninkatu 7",
      postalCode: "00140",
      city: "Helsinki",
      country: "FIN",
      latitude: 60.1571768,
      longitude: 24.9455299,
      phone: "+358406733071",
      website: "http://sushiandroll.com/",
      rating: 9.4,
      ratingCount: 100,
      priceRange: "€€",
      currency: "EUR",
      deliveryBasePrice: 1.49,
      orderMinimum: 10,
      timezone: "Europe/Helsinki",
      menuComplete: true,
    });
    expect(v.openingHours).toContain("Mo 11:00-19:45");
    expect(v.cuisines).toContain("sushi");
    expect(v.menu.length).toBeGreaterThan(70);
    expect(v.menu.every((m) => m.name && m.price !== null)).toBe(true);
    expect(v.menu[0]!.section).toBeTruthy();
    expect(v.menu.find((m) => m.name === "Extra Inkivääri")).toMatchObject({
      price: 0.6,
      currency: "EUR",
    });
  });

  it("uses 1/100 units for every currency", () => {
    const v = parseVenuePage(
      BUDAPEST,
      "https://wolt.com/en/hun/budapest/restaurant/maharaja-lounge-1",
    )!;
    expect(v.currency).toBe("HUF");
    expect(v.orderMinimum).toBe(3000);
    expect(v.deliveryBasePrice).toBe(349);
    expect(v.menu.find((m) => m.name === "Jeera Aloo")?.price).toBe(3490);
    expect(v.categories).toContain("Indian");
  });

  it("falls back to the shown sections for large stores", () => {
    const v = parseVenuePage(STORE, STORE_URL)!;
    expect(v.productLine).toBe("grocery");
    expect(v.menuComplete).toBe(false);
    expect(v.menu.length).toBeGreaterThan(5);
    expect(v.menu[0]!.section).toBe("Most ordered");
  });

  it("rejects other pages", () => {
    expect(parseVenuePage("<html></html>", SUSHI_URL)).toBeNull();
  });
});

describe("URLs and sitemaps", () => {
  it("parses venue URLs", () => {
    expect(parseVenueUrl(SUSHI_URL)).toEqual({
      lang: "en",
      country: "fin",
      city: "helsinki",
      kind: "restaurant",
      slug: "sushinroll",
    });
    expect(parseVenueUrl("https://wolt.com/en/fin/helsinki")).toBeNull();
    expect(
      parseVenueUrl("https://example.com/en/fin/a/restaurant/b"),
    ).toBeNull();
    expect(venueUrl(parseVenueUrl(SUSHI_URL)!)).toBe(SUSHI_URL);
  });

  it("finds country sitemaps and city venues", () => {
    expect(countryVenueSitemaps(INDEX, "fin")).toEqual([
      "https://wolt.com/sitemap/venues/fin-1.xml",
    ]);
    expect(countryVenueSitemaps(INDEX, "deu")).toHaveLength(2);
    const r = cityVenues(VENUES, "helsinki", ["restaurant"]);
    expect(r.length).toBeGreaterThanOrEqual(5);
    expect(r.every((x) => x.lang === "en" && x.kind === "restaurant")).toBe(
      true,
    );
    expect(new Set(r.map((x) => x.slug)).size).toBe(r.length);
    expect(
      cityVenues(VENUES, "helsinki", ["venue"]).map((x) => x.slug),
    ).toContain("k-supermarket-viikki");
    expect(sitemapCities(VENUES).get("helsinki")).toBeGreaterThanOrEqual(5);
  });
});

describe("normalizeInput", () => {
  it("uses defaults", () => {
    expect(normalizeInput({})).toMatchObject({
      country: "fin",
      city: "helsinki",
      kinds: ["restaurant"],
      includeMenu: true,
      maxVenues: 10,
    });
  });

  it("maps country codes and city names", () => {
    expect(normalizeInput({ country: "DE", city: "Berlin" })).toMatchObject({
      country: "deu",
      city: "berlin",
    });
    expect(citySlug("Tel Aviv")).toBe("tel-aviv");
    expect(
      normalizeInput({ country: "isr", city: "x", venueTypes: "all" }).kinds,
    ).toEqual(["restaurant", "venue"]);
  });

  it("accepts venue URLs alone and rejects bad input", () => {
    const i = normalizeInput({ venueUrls: [SUSHI_URL, "https://wolt.com/x"] });
    expect(i.city).toBeNull();
    expect(i.venueRefs).toHaveLength(1);
    expect(i.warnings).toHaveLength(1);
    expect(() => normalizeInput({ country: "zz", city: "x" })).toThrow(
      InputError,
    );
    expect(() => normalizeInput({ country: "fin" })).toThrow(InputError);
  });
});

describe("runVenues", () => {
  const pages: Record<string, string> = {
    "https://wolt.com/sitemap.xml": INDEX,
    "https://wolt.com/sitemap/venues/fin-1.xml": VENUES,
    [SUSHI_URL]: SUSHI,
    [STORE_URL]: STORE,
  };
  const get = async (url: string) => {
    const html = pages[url];
    if (html === undefined) throw new HttpError(404, "", url);
    return { url, html };
  };

  it("discovers venues and caps menus", async () => {
    const out: VenueResult[] = [];
    const stats = await runVenues(
      normalizeInput({
        country: "fin",
        city: "helsinki",
        venueTypes: "all",
        maxVenues: 5,
        maxMenuItemsPerVenue: 3,
      }),
      { get, emit: async (r) => (out.push(r), true), log: () => {} },
    );
    // Only two venues of the fixture sitemap have pages; the rest 404.
    expect(out.map((v) => v.slug).sort()).toEqual([
      "k-supermarket-viikki",
      "sushinroll",
    ]);
    const s = out.find((v) => v.slug === "sushinroll")!;
    expect(s.menu).toHaveLength(3);
    expect(s.menuItemCount).toBeGreaterThan(70);
    expect(s.menuSections.length).toBeGreaterThan(3);
    expect(s).toMatchObject({ countryCode: "fin", citySlug: "helsinki" });
    expect(stats.missingVenues).toBeGreaterThan(0);
    expect(stats.menuItems).toBe(6);
  });

  it("omits menus when turned off and stops at the budget", async () => {
    const out: VenueResult[] = [];
    const stats = await runVenues(
      normalizeInput({
        venueUrls: [SUSHI_URL, STORE_URL],
        includeMenu: false,
      }),
      { get, emit: async (r) => (out.push(r), false) },
    );
    expect(out).toHaveLength(1);
    expect("menu" in out[0]!).toBe(false);
    expect(stats.stopReason).toBe("budget");
  });

  it("explains an unknown city", async () => {
    await expect(
      runVenues(normalizeInput({ country: "fin", city: "atlantis" }), {
        get,
        emit: async () => true,
      }),
    ).rejects.toThrow(/No restaurant venues for city "atlantis".*helsinki/);
  });

  it("fails when every venue page fails", async () => {
    await expect(
      runVenues(normalizeInput({ venueUrls: [SUSHI_URL] }), {
        get: async (url) => {
          throw new HttpError(403, "", url);
        },
        emit: async () => true,
        log: () => {},
      }),
    ).rejects.toThrow(/All venue pages failed/);
  });
});

describe("Client", () => {
  it("checks robots.txt and sends the honest user agent", async () => {
    const calls: string[] = [];
    const fetch: FetchLike = async (url, init) => {
      calls.push(url);
      expect(init.headers["user-agent"]).toBe(USER_AGENT);
      if (url.endsWith("/robots.txt"))
        return { status: 200, location: null, body: fixture("robots.txt") };
      return { status: 200, location: null, body: "ok" };
    };
    const client = new Client({ fetch, sleep: async () => {} });
    expect((await client.get(SUSHI_URL)).html).toBe("ok");
    expect(calls).toEqual(["https://wolt.com/robots.txt", SUSHI_URL]);
    expect(USER_AGENT).not.toMatch(/Chrome|Safari|Firefox/);
  });
});
