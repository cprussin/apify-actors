import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  countrySitemaps,
  decodeEntities,
  durationMinutes,
  isBlockPage,
  LocStream,
  parseVenuePage,
  slugHasCity,
  venueSlug,
} from "../src/fresha.js";
import type { Page } from "../src/http.js";
import { InputError, normalizeInput } from "../src/input.js";
import { inCity, runVenues, type VenueResult } from "../src/run.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const SPA = fixture("venue-spa.html");
const SALON = fixture("venue-salon.html");
const UNRATED = fixture("venue-unrated.html");
const SPA_SLUG = "the-floating-spa-birmingham-23-24-hall-street-sn4l8c7f";
const SALON_SLUG = "rockabelles-northampton-4-dychurch-lane-dc2jts1o";
const UNRATED_SLUG =
  "oxford-hair-beauty-academy-oxford-174a-cowley-road-bullingdon-road-corner-lxu4y6bq";

describe("helpers", () => {
  it("parses durations, entities and slugs", () => {
    expect(durationMinutes("PT1H")).toBe(60);
    expect(durationMinutes("PT1H30M")).toBe(90);
    expect(durationMinutes("PT45M")).toBe(45);
    expect(durationMinutes("P1D")).toBe(1440);
    expect(durationMinutes("1 hour")).toBeNull();
    expect(decodeEntities("A &amp; B &apos;s &#39;x&#x27;")).toBe(
      "A & B 's 'x'",
    );
    expect(venueSlug(`https://www.fresha.com/a/${SPA_SLUG}`)).toBe(SPA_SLUG);
    expect(
      venueSlug(`https://www.fresha.com/en/a/${SPA_SLUG}/booking?x=1`),
    ).toBe(SPA_SLUG);
    expect(venueSlug("https://www.fresha.com/lp/en/x")).toBeNull();
    expect(venueSlug("https://example.com/a/x")).toBeNull();
    expect(slugHasCity(SPA_SLUG, "birmingham")).toBe(true);
    expect(slugHasCity(SPA_SLUG, "birming")).toBe(false);
  });

  it("lists country sitemaps", () => {
    const m = countrySitemaps(
      "<sitemapindex><sitemap><loc>https://sitemaps.fresha.com/www/sitemap-gb-salons-00001.xml</loc></sitemap><sitemap><loc>https://sitemaps.fresha.com/www/sitemap-gb-salons-00002.xml</loc></sitemap><sitemap><loc>https://sitemaps.fresha.com/www/sitemap-us-salons-00001.xml</loc></sitemap></sitemapindex>",
    );
    expect(m.get("gb")).toHaveLength(2);
    expect(m.get("us")).toHaveLength(1);
  });

  it("streams locs across chunk boundaries, skipping image locs", () => {
    const xml =
      `<urlset><url><loc>https://www.fresha.com/a/${SPA_SLUG}</loc>` +
      `<image:image><image:loc>https://images.fresha.com/x.jpg</image:loc></image:image></url>` +
      `<url><loc>https://www.fresha.com/a/${SALON_SLUG}</loc></url></urlset>`;
    for (const size of [1, 7, 33, 1000]) {
      const s = new LocStream();
      const out: string[] = [];
      for (let i = 0; i < xml.length; i += size)
        out.push(...s.push(xml.slice(i, i + size)));
      expect(out, `chunk ${size}`).toEqual([
        `https://www.fresha.com/a/${SPA_SLUG}`,
        `https://www.fresha.com/a/${SALON_SLUG}`,
      ]);
    }
  });
});

describe("venue page", () => {
  it("reads a spa", () => {
    const v = parseVenuePage(SPA, `https://www.fresha.com/a/${SPA_SLUG}`)!;
    expect(v).toMatchObject({
      venueId: "998",
      name: "The Floating Spa",
      businessTypes: ["DaySpa"],
      phone: "+44 121 448 7977",
      address: "23-24 Hall Street",
      city: "Birmingham",
      region: "England",
      postalCode: "B18 6BS",
      country: "GB",
      rating: 5,
      reviewCount: 637,
      priceRange: "GBP 75-400",
      currency: "GBP",
      instagramUrl: "https://www.instagram.com/thefloatingspa/",
      facebookUrl: "https://www.facebook.com/thefloatingspa/",
      website: "http://www.thefloatingspa.com/",
      amenities: ["Instant confirmation"],
      isBookable: true,
    });
    expect(v.latitude).toBeCloseTo(52.4877, 3);
    expect(v.openingHours[0]).toEqual({
      day: "Monday",
      open: "10:00",
      close: "19:00",
    });
    expect(v.openingHours.map((h) => h.day)).not.toContain("Wednesday");
    expect(v.services[0]).toEqual({
      name: "Float 1 hour - Room 1",
      category: "Float",
      price: 75,
      priceFrom: null,
      priceTo: null,
      currency: "GBP",
      durationMinutes: 60,
      description: "Full induction will be provided for your first visit",
    });
    expect(v.serviceCount).toBe(v.services.length);
    expect(v.neighborhoods).toContain("Jewellery Quarter");
    expect(v.imageUrl).toMatch(/^https:\/\/images\.fresha\.com\//);
    // GDPR: no reviewer names or review texts.
    expect(JSON.stringify(v)).not.toContain("James F");
  });

  it("reads a salon with from-prices", () => {
    const v = parseVenuePage(SALON, `https://www.fresha.com/a/${SALON_SLUG}`)!;
    expect(v).toMatchObject({ name: "Rockabelles", city: "Northampton" });
    expect(v.services.length).toBeGreaterThan(100);
    expect(v.services.some((s) => s.priceFrom !== null)).toBe(true);
    expect(v.services.every((s) => s.name && s.currency === "GBP")).toBe(true);
  });

  it("reads an unrated venue and decodes entities", () => {
    const v = parseVenuePage(
      UNRATED,
      `https://www.fresha.com/a/${UNRATED_SLUG}`,
    )!;
    expect(v.rating).toBeNull();
    expect(v.reviewCount).toBeNull();
    expect(v.name).not.toMatch(/&amp;|\| Fresha/);
    expect(v.city).toBe("Oxford");
  });

  it("rejects other pages", () => {
    expect(parseVenuePage("<html></html>", "x")).toBeNull();
    expect(isBlockPage("<p>captcha</p>")).toBe(true);
    expect(isBlockPage(SPA)).toBe(false);
  });
});

describe("input", () => {
  it("needs a country or venue URLs", () => {
    expect(() => normalizeInput({ venueUrls: ["nope"] })).toThrow(InputError);
    expect(() => normalizeInput({ countryCode: "gbr" })).toThrow(InputError);
    expect(
      normalizeInput({ countryCode: "GB", cityFilter: "Kraków" }),
    ).toMatchObject({ countryCode: "gb", city: "krakow", maxItems: 20 });
    const i = normalizeInput({
      venueUrls: [`https://www.fresha.com/a/${SPA_SLUG}`, "nope"],
      cityFilter: "x",
    });
    expect(i.venueSlugs).toEqual([SPA_SLUG]);
    expect(i.city).toBeNull();
    expect(i.warnings).toHaveLength(2);
  });

  it("runs the example search when given nothing, and maps uk to gb", () => {
    for (const raw of [null, {}, { maxItems: 5 }, { venueUrls: [] }]) {
      const i = normalizeInput(raw);
      expect(i).toMatchObject({ countryCode: "gb", city: "london" });
      expect(i.warnings).toHaveLength(1);
    }
    expect(normalizeInput({ cityFilter: "Leeds" })).toMatchObject({
      countryCode: "gb",
      city: "leeds",
    });
    expect(normalizeInput({ countryCode: "UK" })).toMatchObject({
      countryCode: "gb",
      city: null,
      warnings: [],
    });
  });
});

describe("run", () => {
  const pages: Record<string, string> = {
    [`https://www.fresha.com/a/${SPA_SLUG}`]: SPA,
    [`https://www.fresha.com/a/${SALON_SLUG}`]: SALON,
    [`https://www.fresha.com/a/${UNRATED_SLUG}`]: UNRATED,
    "https://sitemaps.fresha.com/www/sitemap-salons.xml":
      "<sitemapindex><sitemap><loc>https://sitemaps.fresha.com/www/sitemap-gb-salons-00001.xml</loc></sitemap></sitemapindex>",
  };
  const get = async (url: string): Promise<Page> => {
    if (!pages[url]) throw new Error(`unexpected ${url}`);
    return { url, html: pages[url]! };
  };
  const sitemap = [
    SPA_SLUG,
    SALON_SLUG,
    UNRATED_SLUG,
    "birmingham-road-salon-oxford-x1",
  ]
    .map((s) => `<url><loc>https://www.fresha.com/a/${s}</loc></url>`)
    .join("");
  async function* stream(): AsyncIterable<string> {
    for (let i = 0; i < sitemap.length; i += 50) yield sitemap.slice(i, i + 50);
  }

  it("streams a country's venues", async () => {
    const out: VenueResult[] = [];
    const stats = await runVenues(
      normalizeInput({ countryCode: "gb", maxItems: 2 }),
      {
        get,
        stream,
        emit: async (r) => (out.push(r), true),
      },
    );
    expect(out.map((v) => v.name)).toEqual(["The Floating Spa", "Rockabelles"]);
    expect(stats.stopReason).toBe("maxItems");
  });

  it("filters by city on the URL, then the address", async () => {
    const out: VenueResult[] = [];
    const logs: string[] = [];
    const stats = await runVenues(
      normalizeInput({ countryCode: "gb", cityFilter: "birmingham" }),
      {
        get,
        stream,
        emit: async (r) => (out.push(r), true),
        log: (m) => logs.push(m),
      },
    );
    expect(out.map((v) => v.city)).toEqual(["Birmingham"]);
    // "birmingham-road-salon-oxford" matched the URL but isn't a fixture page.
    expect(stats.venueErrors).toBe(1);
    expect(inCity(out[0]!, "birmingham")).toBe(true);
    expect(inCity(out[0]!, "oxford")).toBe(false);
  });

  it("reports unknown countries", async () => {
    await expect(
      runVenues(normalizeInput({ countryCode: "zz" }), {
        get,
        stream,
        emit: async () => true,
      }),
    ).rejects.toThrow(/no venue sitemap/);
  });
});
