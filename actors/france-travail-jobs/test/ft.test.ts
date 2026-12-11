import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  departmentOf,
  locationCode,
  parseDetailPage,
  parseSalary,
  parseSearchPage,
  publishedDate,
  searchUrl,
  titleMatches,
} from "../src/ft.js";
import { HttpError, type Page } from "../src/http.js";
import { InputError, normalizeInput } from "../src/input.js";
import { Robots } from "../src/robots.js";
import { RobotsError, runFranceTravail, type JobResult } from "../src/run.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const ROBOTS = fixture("robots.txt");
const P0 = fixture("search-75D-0.html");
const P20 = fixture("search-75D-20.html");
const EMPTY = fixture("search-75D-empty.html");
const D_SALARY = fixture("detail-215WKYS.html");
const D_NOSALARY = fixture("detail-215RSZT.html");
const BASE = "https://candidat.francetravail.fr";
const NOW = new Date("2026-10-30T12:00:00Z");

describe("URLs and input", () => {
  it("normalizes location codes", () => {
    expect(locationCode("75")).toBe("75D");
    expect(locationCode("75d")).toBe("75D");
    expect(locationCode("2a")).toBe("2AD");
    expect(locationCode("971")).toBe("971D");
    expect(locationCode("11R")).toBe("11R");
    expect(locationCode("01")).toBe("01D");
    expect(locationCode("Paris")).toBeNull();
    expect(locationCode("99")).toBeNull();
  });
  it("builds search URLs with range paging", () => {
    expect(searchUrl("75D")).toBe(
      `${BASE}/offres/recherche?lieux=75D&range=0-19`,
    );
    expect(searchUrl("11R", 20)).toBe(
      `${BASE}/offres/recherche?lieux=11R&range=20-39`,
    );
  });
  it("only fetches what robots.txt allows", () => {
    const r = Robots.parse(ROBOTS);
    for (const p of [
      "/offres/recherche?lieux=75D&range=0-19",
      "/offres/recherche?lieux=11R&range=1000-1019",
      "/offres/recherche/detail/215WKYS",
    ])
      expect(r.isAllowed(p), p).toBe(true);
    for (const p of [
      "/offres/recherche?motsCles=serveur&lieux=75D",
      "/offres/recherche/detail.layout.header:clickconnectioncandidat?t:ac=215RSZT",
      "/offres/selection",
      "/espacepersonnel/",
    ])
      expect(r.isAllowed(p), p).toBe(false);
  });
  it("normalizes input", () => {
    const n = normalizeInput({});
    expect(n.locations).toEqual(["75D"]);
    expect(n.maxItems).toBe(20);
    expect(n.includeDetails).toBe(true);
    const m = normalizeInput({
      locations: ["69", "69D", "Lyon", "84R"],
      titleContains: "serveur, cuisinier",
      maxItems: 50000,
      includeDetails: false,
    });
    expect(m.locations).toEqual(["69D", "84R"]);
    expect(m.titleContains).toEqual(["serveur", "cuisinier"]);
    expect(m.maxItems).toBe(10000);
    expect(m.includeDetails).toBe(false);
    expect(m.warnings.length).toBe(2);
    expect(() => normalizeInput({ locations: ["Lyon"] })).toThrow(InputError);
  });
  it("filters titles without case or accents", () => {
    expect(titleMatches("Développeur Java (H/F)", ["developpeur"])).toBe(true);
    expect(titleMatches("SERVEUR / SERVEUSE", ["serveur"])).toBe(true);
    expect(titleMatches("Cuisinier", ["serveur"])).toBe(false);
    expect(titleMatches("Cuisinier", [])).toBe(true);
  });
});

describe("parsing", () => {
  it("parses search pages", () => {
    const p = parseSearchPage(P0)!;
    expect(p.totalResults).toBe(31840);
    expect(p.offers).toHaveLength(20);
    const o = p.offers.find((x) => x.id === "215RSZT")!;
    expect(o).toEqual({
      id: "215RSZT",
      title: "Serveur/serveuse petite brasserie italienne (H/F)",
      employer: "Little Roméo",
      location: "75 - PARIS",
      contractType: "CDI",
      workTime: "Temps plein",
      descriptionSnippet: expect.stringMatching(/^Le Little roméo recherche/),
      publishedText: "Publié il y a 3 jours",
      source: "France Travail",
      url: `${BASE}/offres/recherche/detail/215RSZT`,
    });
    for (const x of p.offers) {
      expect(x.title).toBeTruthy();
      expect(x.location).toMatch(/^\d{2,3} - /);
      expect(x.contractType).toBeTruthy();
    }
    const p2 = parseSearchPage(P20)!;
    expect(p2.offers).toHaveLength(20);
    expect(p2.offers.map((x) => x.id)).not.toContain("215RSZT");
  });
  it("parses empty and non-search pages", () => {
    expect(parseSearchPage(EMPTY)).toEqual({ totalResults: 0, offers: [] });
    expect(parseSearchPage("<html><body>nope</body></html>")).toBeNull();
  });
  it("parses offer pages", () => {
    expect(parseDetailPage(D_SALARY)).toEqual({
      title: "Travailleur Social (H/F)",
      location: "75 - Paris 18e Arrondissement",
      postalCode: "75018",
      communeCode: expect.stringMatching(/^751\d\d$/),
      contractType: "CDI",
      workingHours: "37H30/semaine",
      salary: "Annuel de 31000.0 Euros à 34000.0 Euros",
      salaryMin: 31000,
      salaryMax: 34000,
      salaryPeriod: "year",
      publishedText: "Publié aujourd'hui",
      sector: expect.any(String),
      occupation: expect.any(String),
    });
    const d = parseDetailPage(D_NOSALARY)!;
    expect(d.salary).toBeNull();
    expect(d.workingHours).toBe("39H/semaine");
    expect(d.postalCode).toBe("75008");
    expect(d.sector).toBe("Hôtellerie - Restauration");
    expect(d.occupation).toBe("Serveur");
    expect(parseDetailPage("<html></html>")).toBeNull();
  });
  it("parses salaries, dates and departments", () => {
    expect(parseSalary("Mensuel de 2436.0 Euros")).toEqual({
      min: 2436,
      max: null,
      period: "month",
    });
    expect(parseSalary("Horaire de 11.88 Euros sur 12 mois")).toEqual({
      min: 11.88,
      max: null,
      period: "hour",
    });
    expect(parseSalary(null).min).toBeNull();
    expect(publishedDate("Publié aujourd'hui", NOW)).toBe("2026-10-30");
    expect(publishedDate("Publié hier", NOW)).toBe("2026-10-29");
    expect(publishedDate("Publié il y a 3 jours", NOW)).toBe("2026-10-27");
    expect(publishedDate("Publié il y a plus de 30 jours", NOW)).toBeNull();
    expect(
      publishedDate("Publié aujourd'hui", new Date("2026-10-30T23:30:00Z")),
    ).toBe("2026-10-31");
    expect(departmentOf("75 - Paris 18e Arrondissement")).toBe("75");
    expect(departmentOf("2A - AJACCIO")).toBe("2A");
    expect(departmentOf(null)).toBeNull();
  });
});

describe("run", () => {
  const page = (url: string, html: string): Page => ({ url, html });
  const site = (overrides: Record<string, string> = {}) => {
    const requested: string[] = [];
    const get = async (url: string): Promise<Page> => {
      requested.push(url);
      if (url in overrides) return page(url, overrides[url]!);
      if (url === `${BASE}/robots.txt`) return page(url, ROBOTS);
      if (url.includes("range=0-19")) return page(url, P0);
      if (url.includes("range=20-39")) return page(url, P20);
      if (url.includes("/offres/recherche?")) return page(url, EMPTY);
      if (url.includes("/detail/215WKYS")) return page(url, D_SALARY);
      if (url.includes("/detail/")) return page(url, D_NOSALARY);
      throw new HttpError(404, "", url);
    };
    return { get, requested };
  };

  it("pages through results, fetches details and dedupes", async () => {
    const s = site();
    const out: JobResult[] = [];
    const stats = await runFranceTravail(
      normalizeInput({ locations: ["75", "11R"], maxItems: 100 }),
      { get: s.get, emit: async (r) => (out.push(r), true), now: () => NOW },
    );
    // 75D: pages 0, 20 and an empty 40; 11R serves the same offers again.
    expect(out).toHaveLength(40);
    expect(new Set(out.map((o) => o.id)).size).toBe(40);
    expect(stats.duplicates).toBe(40);
    expect(stats.searches.map((x) => x.status)).toEqual(["done", "empty"]);
    const w = out.find((o) => o.id === "215WKYS")!;
    expect(w).toMatchObject({
      employer: "ALFI",
      salaryMin: 31000,
      salaryPeriod: "year",
      department: "75",
      postalCode: "75018",
      publishedDate: "2026-10-30",
      searchLocation: "75D",
    });
    for (const u of s.requested) {
      expect(
        Robots.parse(ROBOTS).isAllowed(new URL(u).pathname + new URL(u).search),
      ).toBe(true);
      expect(u).not.toMatch(/motsCles/);
    }
  });

  it("filters titles before opening offers and stops at maxItems", async () => {
    const s = site();
    const out: JobResult[] = [];
    const stats = await runFranceTravail(
      normalizeInput({
        locations: ["75"],
        titleContains: ["serveur"],
        maxItems: 2,
      }),
      { get: s.get, emit: async (r) => (out.push(r), true), now: () => NOW },
    );
    expect(out.length).toBeGreaterThan(0);
    expect(out.length).toBeLessThanOrEqual(2);
    for (const o of out) expect(o.title).toMatch(/serveu/i);
    expect(stats.detailPages).toBe(out.length);
    expect(stats.filteredOut).toBeGreaterThan(0);
  });

  it("skips details when off and stops on budget", async () => {
    const s = site();
    const out: JobResult[] = [];
    const stats = await runFranceTravail(
      normalizeInput({
        locations: ["75"],
        maxItems: 100,
        includeDetails: false,
      }),
      {
        get: s.get,
        emit: async (r) => (out.push(r), out.length < 5),
        now: () => NOW,
      },
    );
    expect(out).toHaveLength(5);
    expect(stats.stopReason).toBe("budget");
    expect(stats.detailPages).toBe(0);
    expect(out[0]!.salary).toBeNull();
  });

  it("aborts when robots.txt is unverifiable or disallows everything", async () => {
    const fail = async (url: string): Promise<Page> => {
      throw new HttpError(503, "", url);
    };
    await expect(
      runFranceTravail(normalizeInput({}), {
        get: fail,
        emit: async () => true,
      }),
    ).rejects.toThrow(RobotsError);
    const s = site({
      [`${BASE}/robots.txt`]: "User-agent: *\nDisallow: /offres/",
    });
    await expect(
      runFranceTravail(normalizeInput({}), {
        get: s.get,
        emit: async () => true,
      }),
    ).rejects.toThrow(RobotsError);
    expect(s.requested).toEqual([`${BASE}/robots.txt`]);
    const c = site({
      [`${BASE}/robots.txt`]: "User-agent: france-travail-jobs\nDisallow: /",
    });
    await expect(
      runFranceTravail(normalizeInput({}), {
        get: c.get,
        emit: async () => true,
        robotsAgent: "france-travail-jobs",
      }),
    ).rejects.toThrow(RobotsError);
  });

  it("reports a failed search", async () => {
    const s = site({
      [`${BASE}/offres/recherche?lieux=75D&range=0-19`]:
        "<html>Access Denied</html>",
    });
    await expect(
      runFranceTravail(normalizeInput({}), {
        get: s.get,
        emit: async () => true,
      }),
    ).rejects.toThrow(/All searches failed: Blocked/);
  });
});
