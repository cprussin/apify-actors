import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  Client,
  HttpError,
  RobotsError,
  USER_AGENT,
  type FetchLike,
  type RawResponse,
} from "../src/http.js";
import { InputError, normalizeInput } from "../src/input.js";
import {
  resolveKeywords,
  runListings,
  type ListingResult,
} from "../src/run.js";
import {
  matchSlugs,
  parseCategoryPage,
  sitemapLocs,
  slugFromUrl,
  slugify,
} from "../src/tradeindia.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const TAHINI = fixture("tahini-paste.html");
const LED = fixture("led-lights.html");
const INDEX = fixture("sitemap_manufacturers_index.xml");
const SITEMAP1 = fixture("manufacturers_sitemap1.xml");

describe("parseCategoryPage", () => {
  it("parses listings from __NEXT_DATA__", () => {
    const p = parseCategoryPage(TAHINI)!;
    expect(p.title).toBe("tahini paste");
    expect(p.breadcrumbs).toEqual(["Condiments & Sauces"]);
    expect(p.totalListings).toBe(11);
    expect(p.listings).toHaveLength(7);
    expect(p.listings[0]).toMatchObject({
      recordType: "product",
      productId: "13453344",
      productName: "Tahini Paste",
      price: 441,
      priceText: "441 INR (Approx.)",
      currency: "INR",
      priceUnit: "Bottles",
      minOrderQuantity: "100 Bottle/Bottles",
      companyName: "S V FOOD",
      companyId: "161606533",
      companyUrl: "https://www.tradeindia.com/s-v-food-161606533/",
      city: "Rajkot",
      state: "Gujarat",
      country: "India",
      establishedYear: 2025,
      businessType: "Manufacturer | Supplier",
      isManufacturer: true,
      isExporter: false,
      productUrl:
        "https://www.tradeindia.com/products/tahini-paste-c13453344.html",
    });
    expect(p.listings[0]!.specifications.Ingredients).toBe(
      "100% roasted sesame seeds",
    );
    expect(p.listings[0]!.tradeInformation["Delivery Time"]).toBe("1 Days");
    // Escaped CR/LF in descriptions become newlines.
    expect(p.listings[1]!.description).toContain(
      "100% Hulled White Sesame Seeds\nNo Additives.",
    );
  });

  it("keeps supplier-only listings", () => {
    const s = parseCategoryPage(TAHINI)!.listings[6]!;
    expect(s).toMatchObject({
      recordType: "supplier",
      productId: null,
      productName: null,
      companyName: "C. Hema Agro",
      city: "Bengaluru",
      establishedYear: 2014,
      dealsIn: "tahina paste, Sesame paste, Tahini Paste",
    });
  });

  it("parses a large category", () => {
    const p = parseCategoryPage(LED)!;
    expect(p.listings).toHaveLength(28);
    expect(p.totalPages).toBe(669);
    expect(p.listings.filter((l) => l.companyName && l.city).length).toBe(28);
  });

  it("rejects other pages", () => {
    expect(parseCategoryPage("<html></html>")).toBeNull();
  });
});

describe("sitemaps and slugs", () => {
  it("reads sitemap locs", () => {
    const idx = sitemapLocs(INDEX);
    expect(idx).toHaveLength(22);
    expect(idx[0]).toBe(
      "https://www.tradeindia.com/manufacturers_sitemap1.xml",
    );
    expect(sitemapLocs(SITEMAP1)).toContain(
      "https://www.tradeindia.com/manufacturers/tahini-paste.html",
    );
  });

  it("parses category URLs", () => {
    expect(
      slugFromUrl("https://www.tradeindia.com/manufacturers/led-lights.html"),
    ).toBe("led-lights");
    expect(
      slugFromUrl(
        "https://www.tradeindia.com/manufacturers/led-lights.html?page=2",
      ),
    ).toBe("led-lights");
    expect(
      slugFromUrl("https://www.tradeindia.com/suppliers/led.html"),
    ).toBeNull();
    expect(slugFromUrl("https://example.com/manufacturers/x.html")).toBeNull();
    expect(slugify("LED Lights!")).toBe("led-lights");
  });

  it("ranks matching slugs", () => {
    const slugs = [
      "ceramic-led-light",
      "led-lights",
      "led-lighting-strips",
      "high-power-led-lights",
      "tahini-paste",
    ];
    expect(matchSlugs("led light", slugs, 3)).toEqual([
      "led-lights",
      "ceramic-led-light",
      "high-power-led-lights",
    ]);
    expect(matchSlugs("tahini paste", slugs, 5)).toEqual(["tahini-paste"]);
    expect(matchSlugs("nothing here", slugs, 5)).toEqual([]);
  });
});

describe("normalizeInput", () => {
  it("uses defaults", () => {
    expect(normalizeInput({})).toMatchObject({
      keywords: ["basmati rice"],
      categoriesPerKeyword: 1,
      maxItems: 20,
      categoryUrls: [],
    });
  });

  it("normalizes start URLs and drops page parameters", () => {
    const i = normalizeInput({
      startUrls: [
        "https://www.tradeindia.com/manufacturers/led-lights.html?page=3",
        { url: "https://www.tradeindia.com/search/?q=led" },
      ],
    });
    expect(i.keywords).toEqual([]);
    expect(i.categoryUrls).toEqual([
      "https://www.tradeindia.com/manufacturers/led-lights.html",
    ]);
    expect(i.warnings).toHaveLength(1);
  });

  it("rejects empty input", () => {
    expect(() => normalizeInput({ keywords: ["!!"] })).toThrow(InputError);
  });
});

describe("runListings", () => {
  const pages: Record<string, string> = {
    "https://www.tradeindia.com/sitemap_manufacturers_index.xml": INDEX,
    "https://www.tradeindia.com/manufacturers_sitemap1.xml": SITEMAP1,
    "https://www.tradeindia.com/manufacturers/tahini-paste.html": TAHINI,
    "https://www.tradeindia.com/manufacturers/led-lights.html": LED,
  };
  const requested: string[] = [];
  const get = async (url: string, opts?: { follow?: boolean }) => {
    requested.push(url);
    if (
      url.endsWith("/manufacturers/blind-machine.html") &&
      opts?.follow === false
    )
      throw new HttpError(
        301,
        "https://www.tradeindia.com/manufacturers/",
        url,
      );
    const html = pages[url];
    if (html === undefined) throw new HttpError(404, "", url);
    return { url, html };
  };

  it("resolves keywords from sitemaps, stopping early on exact hits", async () => {
    requested.length = 0;
    const r = await resolveKeywords(["tahini paste"], 1, { get });
    expect(r.matches.get("tahini paste")).toEqual(["tahini-paste"]);
    expect(r.sitemapsRead).toBe(1);
    // Batch of 3: sitemap 1 found, 2 and 3 404 (logged and skipped).
    expect(requested.filter((u) => u.includes("sitemap")).length).toBe(4);
  });

  it("emits listings up to maxItems", async () => {
    const out: ListingResult[] = [];
    const stats = await runListings(
      normalizeInput({
        keywords: ["tahini"],
        startUrls: ["https://www.tradeindia.com/manufacturers/led-lights.html"],
        maxItems: 30,
      }),
      { get, emit: async (r) => (out.push(r), true), log: () => {} },
    );
    expect(out).toHaveLength(30);
    expect(out[0]).toMatchObject({
      keyword: null,
      categoryUrl: "https://www.tradeindia.com/manufacturers/led-lights.html",
      categoryPage: "Led Lights",
    });
    expect(out[29]).toMatchObject({
      keyword: "tahini",
      categoryUrl: "https://www.tradeindia.com/manufacturers/tahini-paste.html",
    });
    expect(stats.stopReason).toBe("maxItems");
    expect(stats.sitemapsRead).toBe(1);
  });

  it("reports unknown categories and keywords", async () => {
    const stats = await runListings(
      normalizeInput({
        keywords: ["zzz unknown"],
        startUrls: [
          "https://www.tradeindia.com/manufacturers/blind-machine.html",
        ],
      }),
      { get, emit: async () => true, log: () => {} },
    );
    expect(stats.unmatchedKeywords).toEqual(["zzz unknown"]);
    expect(stats.categories.map((c) => c.status)).toEqual(["notFound"]);
  });

  it("stops at the budget", async () => {
    let n = 0;
    const stats = await runListings(
      normalizeInput({
        startUrls: ["https://www.tradeindia.com/manufacturers/led-lights.html"],
      }),
      { get, emit: async () => ++n < 2 },
    );
    expect(stats.emitted).toBe(2);
    expect(stats.stopReason).toBe("budget");
  });

  it("fails when every category fails", async () => {
    await expect(
      runListings(
        normalizeInput({
          startUrls: [
            "https://www.tradeindia.com/manufacturers/led-lights.html",
          ],
        }),
        {
          get: async (url) => {
            throw new HttpError(403, "", url);
          },
          emit: async () => true,
        },
      ),
    ).rejects.toThrow(/All category pages failed/);
  });
});

describe("Client", () => {
  const robots = fixture("robots.txt");
  const make = (routes: Record<string, RawResponse>) => {
    const calls: string[] = [];
    const fetch: FetchLike = async (url, init) => {
      calls.push(url);
      expect(init.headers["user-agent"]).toBe(USER_AGENT);
      return routes[url] ?? { status: 404, location: null, body: "" };
    };
    return {
      calls,
      client: new Client({ fetch, sleep: async () => {}, maxRetries: 1 }),
    };
  };
  const base = {
    "https://www.tradeindia.com/robots.txt": {
      status: 200,
      location: null,
      body: robots,
    },
  };

  it("never fetches paths robots.txt disallows", async () => {
    const { client, calls } = make(base);
    for (const u of [
      "https://www.tradeindia.com/manufacturers/led-lights.html?page=2",
      "https://www.tradeindia.com/search/?q=led",
      "https://www.tradeindia.com/suppliers/led-lights.html",
    ])
      await expect(client.get(u)).rejects.toThrow(RobotsError);
    expect(calls).toEqual(["https://www.tradeindia.com/robots.txt"]);
    expect(
      await client.allowed(
        "https://www.tradeindia.com/manufacturers/led-lights.html",
      ),
    ).toBe(true);
    expect(USER_AGENT).not.toMatch(/Chrome|Safari|Firefox/);
  });

  it("can refuse to follow redirects", async () => {
    const { client } = make({
      ...base,
      "https://www.tradeindia.com/manufacturers/xyz.html": {
        status: 301,
        location: "https://www.tradeindia.com/manufacturers/",
        body: "",
      },
    });
    await expect(
      client.get("https://www.tradeindia.com/manufacturers/xyz.html", {
        follow: false,
      }),
    ).rejects.toMatchObject({ status: 301 });
  });
});
