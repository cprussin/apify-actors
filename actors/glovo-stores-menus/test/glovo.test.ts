// Self-test of the Glovo page-data parser. Glovo ships its page data as a
// React Server Components payload whose shape can change with any site deploy;
// these fixtures are real pages (trimmed to their data scripts), so a parser
// regression fails CI before it reaches users.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  etaMinutes,
  extractFlight,
  imageUrl,
  isBlockPage,
  parseCategoryPage,
  parseCityCategories,
  parseFlightRows,
  parseGlovoUrl,
  parseStorePage,
  percent,
  slugify,
} from "../src/glovo.js";
import { InputError, normalizeInput } from "../src/input.js";
import { resolveCategory, runStores, type StoreResult } from "../src/run.js";
import type { Page } from "../src/http.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const CATEGORY = fixture("category-es-madrid-food.html");
const STORE = fixture("store-casa-carola.html");
const GROCERY = fixture("store-grocery-dia.html");
const CITY = fixture("city-es-madrid.html");
const MADRID = { lang: "es", countryCode: "es", city: "madrid" };

describe("flight payload", () => {
  it("joins the pushed chunks", () => {
    const f = extractFlight(STORE);
    expect(f.length).toBeGreaterThan(100_000);
    expect(f.startsWith("1:")).toBe(true);
  });

  it("splits rows, skipping text rows by byte length", () => {
    const text = "Tó\nx"; // 5 bytes in UTF-8, with a newline
    const rows = parseFlightRows(
      `0:{"a":1}\n1:T${Buffer.byteLength(text).toString(16)},${text}2:["b"]\n3:I[1,[],""]\n`,
    );
    expect([...rows.entries()]).toEqual([
      ["0", { a: 1 }],
      ["2", ["b"]],
    ]);
  });

  it("returns no rows for a page without a payload", () => {
    expect(parseFlightRows(extractFlight("<html></html>")).size).toBe(0);
    expect(parseCategoryPage("<html></html>")).toBeNull();
    expect(parseStorePage("<html></html>")).toBeNull();
  });
});

describe("helpers", () => {
  it("builds image URLs", () => {
    expect(imageUrl("dh:stores-glovo/stores/abc")).toBe(
      "https://glovo.dhmedia.io/image/stores-glovo/stores/abc",
    );
    expect(imageUrl("https://x.io/a.png")).toBe("https://x.io/a.png");
    expect(imageUrl(null)).toBeNull();
  });
  it("parses ratings, ETAs and slugs", () => {
    expect(percent("97%")).toBe(97);
    expect(percent("-")).toBeNull();
    expect(etaMinutes("30-40 min")).toEqual([30, 40]);
    expect(etaMinutes("25 min")).toEqual([25, 25]);
    expect(etaMinutes("-")).toBeNull();
    expect(slugify("Asiática ")).toBe("asiatica");
  });
  it("detects block pages", () => {
    expect(isBlockPage("<html>captcha</html>")).toBe(true);
    expect(isBlockPage(CATEGORY)).toBe(false);
  });
});

describe("URLs", () => {
  it("parses store, category and city URLs", () => {
    expect(
      parseGlovoUrl(
        "https://glovoapp.com/es/es/madrid/stores/casa-carola-madrid",
      ),
    ).toMatchObject({
      kind: "store",
      slug: "casa-carola-madrid",
      place: MADRID,
    });
    expect(
      parseGlovoUrl(
        "glovoapp.com/en/it/milano/categories/food_1?type=pizza_34701",
      ),
    ).toMatchObject({
      kind: "category",
      category: "food_1",
      type: "pizza_34701",
      url: "https://glovoapp.com/en/it/milano/categories/food_1?type=pizza_34701",
    });
    expect(parseGlovoUrl("https://glovoapp.com/pt/pt/lisboa/")).toMatchObject({
      kind: "city",
    });
    expect(parseGlovoUrl("https://example.com/es/es/madrid")).toBeNull();
    expect(parseGlovoUrl("https://glovoapp.com/es/es")).toBeNull();
  });
});

describe("city page", () => {
  it("lists the city's categories", () => {
    const cats = parseCityCategories(CITY, MADRID);
    expect(cats.map((c) => c.slug)).toEqual(
      expect.arrayContaining(["comida_1", "supermercados_4", "tiendas_22"]),
    );
    expect(resolveCategory("food", cats)).toBe("comida_1");
    expect(resolveCategory("groceries", cats)).toBe("supermercados_4");
    expect(resolveCategory("pharmacy", cats)).toBe("farmacia-y-belleza_3");
    expect(resolveCategory("supermercados", cats)).toBe("supermercados_4");
    expect(resolveCategory("zzz", cats)).toBeNull();
    expect(resolveCategory("food", [])).toBe("c_1");
  });
});

describe("category page", () => {
  const page = parseCategoryPage(CATEGORY)!;
  it("reads the store list", () => {
    expect(page.categoryId).toBe(1);
    expect(page.categoryTitle).toBe("Comida");
    expect(page.cityName).toBe("Madrid");
    expect(page.totalStores).toBeGreaterThan(1000);
    expect(page.stores).toHaveLength(50);
    expect(new Set(page.stores.map((s) => s.id)).size).toBe(50);
  });
  it("reads store cards", () => {
    const vicio = page.stores.find((s) => s.slug === "vicio-madrid")!;
    expect(vicio).toMatchObject({
      id: "171604",
      name: "VICIO",
      cuisine: "Americana",
      ratingText: "97%",
      ratingVotes: "2k+",
      eta: "30-40 min",
      deliveryFee: 0.49,
      deliveryFeeText: "0,49 €",
      deliveryFeeNowText: "Gratis",
      currency: "EUR",
      status: "OPEN",
      isSponsored: false,
    });
    expect(vicio.imageUrl).toMatch(/^https:\/\/glovo\.dhmedia\.io\/image\//);
    const withName = page.stores.filter((s) => s.name && s.ratingText);
    expect(withName.length).toBeGreaterThan(40);
    expect(page.stores.some((s) => s.promotions.length)).toBe(true);
  });
  it("reads cuisine filters", () => {
    expect(page.filters.length).toBeGreaterThan(20);
    expect(page.filters).toContainEqual({
      id: "34789",
      title: "Hamburguesas",
      type: "hamburguesas_34789",
    });
  });
});

describe("store page", () => {
  it("reads a restaurant with its menu", () => {
    const s = parseStorePage(STORE)!;
    expect(s).toMatchObject({
      id: "225340",
      name: "Casa Carola",
      slug: "casa-carola-madrid",
      storeType: "RESTAURANT",
      categoryId: 1,
      cityCode: "MAD",
      cuisines: ["Mediterránea"],
      ratingText: "98%",
      deliveryFee: 1.99,
      categoryPath: "/es/es/madrid/categories/comida_1",
    });
    // Top sellers repeat products: each product appears once, in its section.
    expect(new Set(s.menu.map((m) => m.productId)).size).toBe(s.menu.length);
    expect(s.menu.length).toBe(26);
    const cocido = s.menu.find(
      (m) => m.name === "Cocido Completo (x persona)",
    )!;
    expect(cocido).toMatchObject({
      productId: "2896203302",
      price: 35,
      currency: "EUR",
      priceText: "35,00 €",
      section: "Cocido",
    });
    expect(cocido.description).toMatch(/^Sopa de fideos/);
    expect(cocido.imageUrl).toMatch(/^https:\/\/glovo\.dhmedia\.io\/image\//);
    expect(s.menu.every((m) => m.price !== null && m.currency === "EUR")).toBe(
      true,
    );
    expect(s.menu.some((m) => m.section === "Lo más vendido")).toBe(false);
  });

  it("reads a grocery store's product carousels", () => {
    const s = parseStorePage(GROCERY)!;
    expect(s).toMatchObject({ id: "726", storeType: "SUPER-MARKET" });
    expect(s.menu.length).toBeGreaterThan(30);
    const promo = s.menu.find((m) => m.promoPrice !== null)!;
    expect(promo.promotion).toMatch(/%/);
    expect(promo.promoPrice!).toBeLessThan(promo.price!);
  });
});

describe("input", () => {
  it("defaults to every category of Madrid", () => {
    const i = normalizeInput({});
    expect(i.place).toEqual({ lang: "en", countryCode: "es", city: "madrid" });
    expect(i.allCategories).toBe(true);
    expect(i.categories).toEqual([
      { place: i.place, category: null, name: "*", type: null },
    ]);
  });
  it("accepts slugs, ids, names and URLs", () => {
    const i = normalizeInput({
      city: "Milano",
      countryCode: "IT",
      categories: [
        "food_1",
        "4",
        "Groceries",
        "https://glovoapp.com/es/es/madrid/categories/comida_1?type=pizza_34701",
        "https://glovoapp.com/es/es/madrid/stores/vicio-madrid",
      ],
      storeUrls: [
        { url: "https://glovoapp.com/es/es/madrid/stores/goiko-madrid" },
        "nope",
      ],
    });
    expect(i.categories.map((c) => [c.category, c.name, c.type])).toEqual([
      ["food_1", null, null],
      ["c_4", null, null],
      [null, "groceries", null],
      ["comida_1", null, "pizza_34701"],
    ]);
    expect(i.storeUrls.map((s) => s.slug)).toEqual([
      "goiko-madrid",
      "vicio-madrid",
    ]);
    expect(i.warnings).toHaveLength(1);
  });
  it("rejects bad codes and empty input", () => {
    expect(() => normalizeInput({ countryCode: "spain" })).toThrow(InputError);
    expect(() => normalizeInput({ city: "", countryCode: "" })).toThrow(
      InputError,
    );
  });
  it("clamps maxStores", () => {
    expect(normalizeInput({ maxStores: 0 }).maxStores).toBe(1);
  });
});

describe("run", () => {
  const pages: Record<string, string> = {
    "https://glovoapp.com/es/es/madrid": CITY,
    "https://glovoapp.com/es/es/madrid/categories/comida_1": CATEGORY,
  };
  const get = async (url: string): Promise<Page> => {
    if (pages[url]) return { url, html: pages[url]! };
    if (url.includes("/stores/casa-carola-madrid")) return { url, html: STORE };
    if (url.includes("/stores/"))
      return { url, html: STORE.replace(/initialStoreContent/g, "x") };
    if (url.includes("?type=")) return { url, html: CATEGORY };
    return { url: "https://glovoapp.com/es/es", html: "<html></html>" };
  };

  it("lists stores with menus from a category, then cuisine filters", async () => {
    const out: StoreResult[] = [];
    const urls: string[] = [];
    const stats = await runStores(
      normalizeInput({
        city: "madrid",
        countryCode: "es",
        lang: "es",
        categories: ["food"],
        maxStores: 3,
      }),
      {
        get: (u) => (urls.push(u), get(u)),
        emit: async (r) => (out.push(r), true),
      },
    );
    expect(out).toHaveLength(3);
    expect(stats.stopReason).toBe("maxStores");
    expect(out[0]).toMatchObject({
      category: "Comida",
      categoryId: 1,
      city: "Madrid",
      citySlug: "madrid",
      countryCode: "ES",
      currency: "EUR",
      listingUrl: "https://glovoapp.com/es/es/madrid/categories/comida_1",
    });
    expect(out[0]!.url).toMatch(
      /^https:\/\/glovoapp\.com\/es\/es\/madrid\/stores\//,
    );
    expect(out.every((o) => Array.isArray(o.menu))).toBe(true);
    expect(urls[0]).toBe("https://glovoapp.com/es/es/madrid");
  });

  it("skips store pages without menus and handles unknown cities", async () => {
    const out: StoreResult[] = [];
    const logs: string[] = [];
    const stats = await runStores(
      normalizeInput({
        city: "nowhere",
        countryCode: "es",
        storeUrls: [
          "https://glovoapp.com/es/es/madrid/stores/casa-carola-madrid",
        ],
        categories: ["food"],
        includeMenu: false,
      }),
      { get, emit: async (r) => (out.push(r), true), log: (m) => logs.push(m) },
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ storeId: "225340", name: "Casa Carola" });
    expect(out[0]).not.toHaveProperty("menu");
    expect(stats.listings[0]!.status).toBe("notFound");
    expect(logs.join(" ")).toMatch(/City "nowhere" not found/);
  });
});
