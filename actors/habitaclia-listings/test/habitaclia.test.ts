import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  citySlug,
  isBlockPage,
  parseSearchPage,
  provinceSlug,
  searchUrl,
  slugify,
} from "../src/habitaclia.js";
import { HttpError, type Page } from "../src/http.js";
import { InputError, normalizeInput } from "../src/input.js";
import { Robots } from "../src/robots.js";
import { RobotsError, runHabitaclia, type ListingResult } from "../src/run.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const ROBOTS = fixture("robots.txt");
const P1 = fixture("buy-barcelona-capital-1.html");
const P2 = fixture("buy-barcelona-capital-2.html");
const RENT = fixture("rent-sabadell.html");
const PROVINCE = fixture("buy-province.html");
const BASE = "https://www.habitaclia.com";
const BCN = `${BASE}/comprar/viviendas/barcelona-provincia/barcelona-capital/s`;

describe("URLs and input", () => {
  it("builds slugs and search URLs", () => {
    expect(slugify("Sant Cugat del Vallès")).toBe("sant-cugat-del-valles");
    expect(provinceSlug("Barcelona")).toBe("barcelona-provincia");
    expect(provinceSlug("girona-provincia")).toBe("girona-provincia");
    expect(citySlug("Barcelona", "barcelona-provincia")).toBe(
      "barcelona-capital",
    );
    expect(citySlug("L'Hospitalet de Llobregat", "barcelona-provincia")).toBe(
      "l-hospitalet-de-llobregat",
    );
    expect(searchUrl("buy", "barcelona-provincia", "barcelona-capital")).toBe(
      BCN,
    );
    expect(searchUrl("rent", "barcelona-provincia", "sabadell", 3)).toBe(
      `${BASE}/alquiler/viviendas/barcelona-provincia/sabadell/s/3`,
    );
  });
  it("only fetches what robots.txt allows", () => {
    const r = Robots.parse(ROBOTS);
    for (const p of [
      "/comprar/viviendas/barcelona-provincia/barcelona-capital/s",
      "/comprar/viviendas/barcelona-provincia/barcelona-capital/s/2",
      "/alquiler/viviendas/barcelona-provincia/sabadell/s",
    ])
      expect(r.isAllowed(p), p).toBe(true);
    for (const p of [
      "/comprar/viviendas/barcelona-provincia/s?pag=2",
      "/comprar/viviendas/barcelona-provincia/s?ordenar=precio",
      "/solicitud/vertelefono?id=1",
      "/dotnet/solicitud/vertelefono/1",
    ])
      expect(r.isAllowed(p), p).toBe(false);
  });
  it("normalizes input", () => {
    const n = normalizeInput({});
    expect(n.operation).toBe("buy");
    expect(n.searches).toEqual([
      { url: BCN, province: "barcelona-provincia", city: "barcelona-capital" },
    ]);
    expect(n.maxItems).toBe(20);
    const m = normalizeInput({
      operation: "alquiler",
      province: "Barcelona",
      city: ["Sabadell", "sabadell", "Badalona"],
      maxItems: 99999,
    });
    expect(m.operation).toBe("rent");
    expect(m.searches.map((s) => s.city)).toEqual(["sabadell", "badalona"]);
    expect(m.maxItems).toBe(10000);
    expect(() => normalizeInput({ operation: "swap" })).toThrow(InputError);
    expect(() => normalizeInput({ province: "girona", city: [] })).toThrow(
      InputError,
    );
  });
});

describe("parsing", () => {
  it("parses search pages without contact details", () => {
    const p = parseSearchPage(P1)!;
    expect(p.geography).toEqual({
      layer: "municipality",
      name: "Barcelona Capital",
      slug: "barcelona-capital",
    });
    expect(p.operation).toBe("buy");
    expect(p.page).toBe(1);
    expect(p.totalPages).toBeGreaterThan(100);
    expect(p.totalResults).toBeGreaterThan(10000);
    expect(p.listings).toHaveLength(29);
    for (const l of p.listings) {
      expect(l.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(l.url).toMatch(/^https:\/\/www\.habitaclia\.com\/.+\/d$/);
      expect(l.operation).toBe("buy");
      expect(l.city).toBe("Barcelona Capital");
      const text = JSON.stringify(l);
      expect(text).not.toMatch(/example\.com|\+34600000000|phone|email/i);
    }
    const dropped = p.listings.find((l) => l.priceDrop !== null)!;
    expect(dropped.previousPrice).toBe(dropped.price! + dropped.priceDrop!);
    expect(p.listings.some((l) => l.energyConsumption)).toBe(true);
    expect(p.listings.some((l) => l.agency)).toBe(true);
    expect(p.listings.every((l) => l.imageUrl?.startsWith("https://"))).toBe(
      true,
    );
  });
  it("parses rent pages and non-search pages", () => {
    const p = parseSearchPage(RENT)!;
    expect(p.operation).toBe("rent");
    expect(p.totalPages).toBe(1);
    expect(p.listings).toHaveLength(18);
    const l = p.listings[0]!;
    expect(l).toMatchObject({
      operation: "rent",
      price: 3850,
      rooms: 7,
      bathrooms: 5,
      surfaceM2: 320,
      floor: "SECOND",
      agency: "AAINMO VIDA NOVA",
      privateSeller: false,
      currency: "EUR",
    });
    expect(l.pricePerM2).toBe(12);
    expect(parseSearchPage("<html>Request blocked</html>")).toBeNull();
    expect(isBlockPage("<html>Request blocked</html>")).toBe(true);
    expect(isBlockPage(ROBOTS)).toBe(false);
    expect(isBlockPage(P1)).toBe(false);
  });
});

describe("run", () => {
  const page = (url: string, html: string): Page => ({ url, html });
  const site = (overrides: Record<string, Page> = {}) => {
    const requested: string[] = [];
    const get = async (url: string): Promise<Page> => {
      requested.push(url);
      if (url in overrides) return overrides[url]!;
      if (url === `${BASE}/robots.txt`) return page(url, ROBOTS);
      if (url === BCN) return page(url, P1);
      if (url === `${BCN}/2`) return page(url, P2);
      if (url.startsWith(BCN)) return page(url, P2);
      if (url.includes("/alquiler/viviendas/barcelona-provincia/sabadell/s"))
        return page(url, RENT);
      throw new HttpError(404, "", url);
    };
    return { get, requested };
  };

  it("pages through results and stops at maxItems", async () => {
    const s = site();
    const out: ListingResult[] = [];
    const stats = await runHabitaclia(normalizeInput({ maxItems: 40 }), {
      get: s.get,
      emit: async (r) => (out.push(r), true),
    });
    expect(out).toHaveLength(40);
    expect(new Set(out.map((o) => o.id)).size).toBe(40);
    expect(stats.stopReason).toBe("maxItems");
    expect(s.requested).toEqual([`${BASE}/robots.txt`, BCN, `${BCN}/2`]);
    expect(out[0]!.searchUrl).toBe(BCN);
    expect(out[35]!.searchUrl).toBe(`${BCN}/2`);
    for (const u of s.requested) expect(u).not.toMatch(/[?&]|pag=|telefono/);
  });

  it("stops on the last page and on budget", async () => {
    const s = site();
    const out: ListingResult[] = [];
    const stats = await runHabitaclia(
      normalizeInput({ operation: "rent", city: "sabadell", maxItems: 100 }),
      { get: s.get, emit: async (r) => (out.push(r), true) },
    );
    expect(out).toHaveLength(18);
    expect(stats.stopReason).toBe("done");
    expect(stats.pages).toBe(1);
    const b: ListingResult[] = [];
    const st2 = await runHabitaclia(normalizeInput({ maxItems: 100 }), {
      get: site().get,
      emit: async (r) => (b.push(r), b.length < 3),
    });
    expect(b).toHaveLength(3);
    expect(st2.stopReason).toBe("budget");
  });

  it("rejects unknown cities that redirect to the province", async () => {
    const bad = `${BASE}/comprar/viviendas/barcelona-provincia/foobarville/s`;
    const s = site({
      [bad]: page(`${BASE}/comprar/viviendas/barcelona-provincia/s`, PROVINCE),
    });
    await expect(
      runHabitaclia(normalizeInput({ city: "foobarville" }), {
        get: s.get,
        emit: async () => true,
      }),
    ).rejects.toThrow(/not a Habitaclia city or comarca/);
  });

  it("aborts when robots.txt is unverifiable or disallows", async () => {
    const fail = async (url: string): Promise<Page> => {
      throw new HttpError(503, "", url);
    };
    await expect(
      runHabitaclia(normalizeInput({}), { get: fail, emit: async () => true }),
    ).rejects.toThrow(RobotsError);
    const s = site({
      [`${BASE}/robots.txt`]: page(
        `${BASE}/robots.txt`,
        "User-agent: habitaclia-listings\nDisallow: /comprar/",
      ),
    });
    await expect(
      runHabitaclia(normalizeInput({}), {
        get: s.get,
        emit: async () => true,
        robotsAgent: "habitaclia-listings",
      }),
    ).rejects.toThrow(RobotsError);
    expect(s.requested).toEqual([`${BASE}/robots.txt`]);
  });

  it("reports blocked searches", async () => {
    const s = site({
      [BCN]: page(BCN, "<html><title>ERROR: Request blocked</title></html>"),
    });
    await expect(
      runHabitaclia(normalizeInput({}), { get: s.get, emit: async () => true }),
    ).rejects.toThrow(/All searches failed: Blocked/);
  });
});
