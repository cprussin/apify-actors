import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  HttpError,
  QuintoAndarClient,
  type FetchLike,
  type Page,
} from "../src/http.js";
import { InputError, normalizeInput } from "../src/input.js";
import {
  locationSlug,
  neighbourhoodSitemaps,
  neighbourhoodsIn,
  parseListingPage,
  parseSearchPage,
  parseStartUrl,
} from "../src/quintoandar.js";
import { Robots } from "../src/robots.js";
import { RobotsError, runListings, type ListingResult } from "../src/run.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const ROBOTS = fixture("robots.txt");
const RENT = fixture("rent-sao-paulo.html");
const BUY = fixture("buy-sao-paulo.html");
const PINHEIROS = fixture("rent-pinheiros.html");
const DETAIL = fixture("detail-892807587-rent.html");
const BUY_DETAIL = fixture("detail-895749009-buy.html");
const INDEX = fixture("sitemap-v3.xml");
const HOODS = fixture("sitemap-rent-neighborhoods.xml");

const BASE = "https://www.quintoandar.com.br";

describe("URLs", () => {
  it("normalizes locations", () => {
    expect(locationSlug("sao-paulo-sp-brasil")).toBe("sao-paulo-sp-brasil");
    expect(locationSlug("São Paulo SP")).toBe("sao-paulo-sp-brasil");
    expect(locationSlug("  ")).toBeNull();
  });
  it("parses start URLs", () => {
    expect(
      parseStartUrl(`${BASE}/alugar/imovel/pinheiros-sao-paulo-sp-brasil`),
    ).toEqual({
      kind: "search",
      business: "rent",
      location: "pinheiros-sao-paulo-sp-brasil",
    });
    expect(
      parseStartUrl(
        `${BASE}/imovel/895749009/comprar/apartamento-2-quartos-parque-edu-chaves-sao-paulo`,
      ),
    ).toEqual({ kind: "listing", id: "895749009", business: "buy" });
    expect(parseStartUrl(`${BASE}/imovel/892807587`)).toEqual({
      kind: "listing",
      id: "892807587",
      business: null,
    });
    expect(parseStartUrl(`${BASE}/busca`)).toBeNull();
    expect(parseStartUrl("https://example.com/alugar/imovel/x")).toBeNull();
  });
  it("only fetches what robots.txt allows", () => {
    const r = Robots.parse(ROBOTS);
    for (const p of [
      "/alugar/imovel/sao-paulo-sp-brasil",
      "/comprar/imovel/pinheiros-sao-paulo-sp-brasil",
      "/imovel/892807587/alugar",
      "/imovel/892807587/alugar/apartamento-3-quartos-paraisopolis-sao-paulo",
      "/sitemap-v3.xml",
      "/sitemap-v3-partition-search-alugar-imovel-neighborhood-part-0000.xml",
    ])
      expect(r.isAllowed(p), p).toBe(true);
    for (const p of [
      "/busca",
      "/imovel/892807587/detalhes-imovel",
      "/alugar/imovel/sao-paulo-sp-brasil?filters=true",
      "/alugar/imovel/sao-paulo-sp-brasil?search_id=1",
    ])
      expect(r.isAllowed(p), p).toBe(false);
  });
});

describe("parsers", () => {
  it("parses rent search cards", () => {
    const p = parseSearchPage(RENT, "rent")!;
    expect(p.total).toBe(66087);
    expect(p.cards).toHaveLength(24);
    const c = p.cards.find((x) => x.id === "892807587")!;
    expect(c).toMatchObject({
      type: "Apartamento",
      rent: 5000,
      salePrice: 650000,
      totalCost: 7760,
      condoIptu: 2567,
      area: 145,
      bedrooms: 3,
      bathrooms: 3,
      parkingSpots: 3,
      neighbourhood: "Paraisópolis",
      city: "São Paulo",
      street: "Rua Manoel Antônio Pinto",
    });
    expect(c.amenities).toContain("VARANDA");
    expect(c.images[0]).toBe(
      `${BASE}/img/xlg/892807587-700.2911391985862DSC0095.jpg`,
    );
    for (const x of p.cards) expect(x.rent).toBeGreaterThan(0);
  });
  it("parses buy search cards", () => {
    const p = parseSearchPage(BUY, "buy")!;
    expect(p.cards.length).toBe(24);
    for (const x of p.cards) expect(x.salePrice).toBeGreaterThan(0);
    expect(parseSearchPage(PINHEIROS, "rent")!.total).toBe(5771);
  });
  it("parses listing pages", () => {
    const d = parseListingPage(DETAIL, "rent")!;
    expect(d).toMatchObject({
      id: "892807587",
      rent: 5000,
      condoFee: 2000,
      iptu: 567,
      totalCost: 7760,
      salePrice: 650000,
      suites: 3,
      floorMin: 4,
      floorMax: 7,
      acceptsPets: true,
      zipCode: "05663-020",
      state: "SP",
      latitude: -23.6134331,
      longitude: -46.7316731,
      condominiumName: "Edifício casa Grande",
      constructionYear: 1989,
      firstPublishedAt: "2017-08-23T02:01:26Z",
    });
    expect(d.amenities).toContain("VARANDA");
    expect(d.amenities).not.toContain("PISCINA_PRIVATIVA");
    expect(d.amenities).not.toContain("JARDIM"); // NAO_INFORMADO
    expect(d.amenities).toHaveLength(11);
    expect(d.description).toBeTruthy();
    const b = parseListingPage(BUY_DETAIL, "buy")!;
    expect(b).toMatchObject({
      rent: null,
      salePrice: 355000,
      condoFee: 400,
      forRent: false,
    });
    expect(b.description).toContain("Oportunidade");
    expect(parseListingPage(RENT, "rent")).toBeNull();
    expect(parseSearchPage(DETAIL, "rent")).toBeNull();
  });
  it("finds neighbourhoods in the sitemap", () => {
    const parts = neighbourhoodSitemaps(INDEX, "rent");
    expect(parts).toEqual([
      `${BASE}/sitemap-v3-partition-search-alugar-imovel-neighborhood-part-0000.xml`,
    ]);
    expect(neighbourhoodSitemaps(INDEX, "buy")).toHaveLength(1);
    const hoods = neighbourhoodsIn(HOODS, "rent", "sao-paulo-sp-brasil");
    expect(hoods.length).toBeGreaterThan(20);
    for (const h of hoods) expect(h).toMatch(/-sao-paulo-sp-brasil$/);
    expect(neighbourhoodsIn(HOODS, "buy", "sao-paulo-sp-brasil")).toEqual([]);
  });
});

describe("input", () => {
  it("defaults to São Paulo rentals with details", () => {
    const i = normalizeInput({});
    expect(i.searches).toEqual([
      { business: "rent", location: "sao-paulo-sp-brasil" },
    ]);
    expect(i.includeDetails).toBe(true);
    expect(i.includeNeighbourhoods).toBe(true);
  });
  it("mixes locations and URLs", () => {
    const i = normalizeInput({
      locations: ["Campinas SP", `${BASE}/comprar/imovel/sao-paulo-sp-brasil`],
      startUrls: [{ url: `${BASE}/imovel/892807587` }, "https://x.test"],
      businessType: "buy",
      minPrice: 900,
      maxPrice: 100,
    });
    expect(i.searches).toEqual([
      { business: "buy", location: "campinas-sp-brasil" },
      { business: "buy", location: "sao-paulo-sp-brasil" },
    ]);
    expect(i.listings).toEqual([{ id: "892807587", business: "buy" }]);
    expect([i.minPrice, i.maxPrice]).toEqual([100, 900]);
    expect(i.warnings).toHaveLength(2);
  });
  it("rejects bad input", () => {
    expect(() => normalizeInput({ businessType: "lease" })).toThrow(InputError);
    expect(() => normalizeInput({ locations: ["!!!"] })).toThrow(InputError);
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

const FIRST_HOOD = neighbourhoodsIn(HOODS, "rent", "sao-paulo-sp-brasil")[0]!;

describe("run", () => {
  const routes = {
    [`${BASE}/robots.txt`]: ROBOTS,
    [`${BASE}/alugar/imovel/sao-paulo-sp-brasil`]: RENT,
    [`${BASE}/alugar/imovel/${FIRST_HOOD}`]: PINHEIROS,
    [`${BASE}/sitemap-v3.xml`]: INDEX,
    [`${BASE}/sitemap-v3-partition-search-alugar-imovel-neighborhood-part-0000.xml`]:
      HOODS,
    [`${BASE}/imovel/892807587/alugar`]: DETAIL,
  };

  it("continues into neighbourhood pages", async () => {
    const out: ListingResult[] = [];
    const calls: string[] = [];
    const stats = await runListings(
      normalizeInput({ maxItems: 40, includeDetails: false }),
      {
        get: fakeGet(routes, calls),
        emit: async (r) => (out.push(r), true),
        now: () => new Date("2026-10-29T00:00:00Z"),
      },
    );
    expect(out).toHaveLength(40);
    expect(new Set(out.map((o) => o.id)).size).toBe(40);
    expect(stats.stopReason).toBe("maxItems");
    expect(stats.searches[0]!.neighbourhoods).toBeGreaterThan(20);
    expect(calls).toContain(`${BASE}/alugar/imovel/${FIRST_HOOD}`);
    expect(out[0]).toMatchObject({
      businessType: "rent",
      currency: "BRL",
      url: `${BASE}/imovel/${out[0]!.id}/alugar`,
      latitude: null,
      scrapedAt: "2026-10-29T00:00:00.000Z",
    });
  });

  it("adds listing details and applies filters", async () => {
    const out: ListingResult[] = [];
    const stats = await runListings(
      normalizeInput({
        maxItems: 24,
        minPrice: 4000,
        includeNeighbourhoods: false,
      }),
      { get: fakeGet(routes), emit: async (r) => (out.push(r), true) },
    );
    for (const o of out) expect(o.rent).toBeGreaterThanOrEqual(4000);
    expect(stats.filtered).toBeGreaterThan(0);
    const d = out.find((o) => o.id === "892807587")!;
    expect(d).toMatchObject({
      condoFee: 2000,
      iptu: 567,
      condoIptu: 2567,
      latitude: -23.6134331,
    });
    // Other listing pages 404: card data is kept.
    expect(out.some((o) => o.latitude === null && o.rent !== null)).toBe(true);
  });

  it("stops at the budget", async () => {
    const out: ListingResult[] = [];
    const stats = await runListings(
      normalizeInput({ maxItems: 50, includeDetails: false }),
      {
        get: fakeGet(routes),
        emit: async (r) => (out.push(r), out.length < 2),
      },
    );
    expect(out).toHaveLength(2);
    expect(stats.stopReason).toBe("budget");
  });

  it("refuses to crawl without a verifiable robots.txt", async () => {
    await expect(
      runListings(normalizeInput({}), {
        get: async (u) => {
          throw new HttpError(503, "down", u);
        },
        emit: async () => true,
      }),
    ).rejects.toThrow(RobotsError);
  });
});

describe("client", () => {
  const res = (status: number, body: string, location?: string) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (n: string) => (n === "location" ? (location ?? null) : null),
    },
    text: async () => body,
  });

  it("follows allowed redirects and refuses disallowed ones", async () => {
    const fetch: FetchLike = async (url) =>
      url.endsWith("/imovel/1/alugar")
        ? res(301, "", "/imovel/1/alugar/casa-x")
        : url.endsWith("/imovel/2/alugar")
          ? res(301, "", "/imovel/2/indisponivel")
          : res(200, `<html>${url}</html>`);
    const c = new QuintoAndarClient({ fetch, maxRetries: 0 });
    const r = Robots.parse(ROBOTS);
    c.allow = (u) => r.isAllowed(new URL(u).pathname);
    expect((await c.get(`${BASE}/imovel/1/alugar`)).url).toBe(
      `${BASE}/imovel/1/alugar/casa-x`,
    );
    await expect(c.get(`${BASE}/imovel/2/alugar`)).rejects.toMatchObject({
      status: 451,
    });
  });
});
