import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  doCityUrl,
  gsCityUrl,
  isBlockPage,
  parseDoDetail,
  parseDoList,
  parseGsDetail,
  parseGsList,
  parseStartUrl,
} from "../src/directories.js";
import {
  Client,
  HttpError,
  RobotsError,
  USER_AGENT,
  type FetchLike,
  type RawResponse,
} from "../src/http.js";
import { InputError, normalizeInput } from "../src/input.js";
import { merge, runDirectory, type BusinessResult } from "../src/run.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const GS_LIST = fixture("gs-friseur-berlin.html");
const GS_DETAIL = fixture("gs-detail.html");
const DO_LIST = fixture("do-friseur-berlin.html");
const DO_DETAIL = fixture("do-detail.html");
const DO_DETAIL_URL =
  "https://www.dasoertliche.de/Themen/Dream-Team-Inh-Melanie-Golisch-Berlin-Baumschulenweg-Kiefholzstr";
const GS_DETAIL_URL =
  "https://www.gelbeseiten.de/gsbiz/34a107b0-de58-4a66-bd50-87683df0e779";

describe("Gelbe Seiten", () => {
  it("builds city page URLs", () => {
    expect(gsCityUrl("Friseur", "Berlin")).toBe(
      "https://www.gelbeseiten.de/branchen/friseur/berlin",
    );
    expect(gsCityUrl("Zahnarzt", "München")).toBe(
      "https://www.gelbeseiten.de/branchen/zahnarzt/m%C3%BCnchen",
    );
    expect(gsCityUrl("friseur", "Berlin  Bezirk Spandau")).toBe(
      "https://www.gelbeseiten.de/branchen/friseur/berlin%20bezirk%20spandau",
    );
  });

  it("parses a city page", () => {
    const p = parseGsList(GS_LIST);
    expect(p.items).toHaveLength(50);
    expect(p.total).toBe(683);
    expect(p.nextUrl).toBeNull();
    expect(p.items[1]).toMatchObject({
      source: "gelbeseiten",
      id: "34a107b0-de58-4a66-bd50-87683df0e779",
      name: "Ihr Frisör Er Sie Es",
      category: "Friseure",
      street: "Falkenseer Chaussee 31",
      postalCode: "13583",
      city: "Berlin",
      district: "Falkenhagener Feld",
      phone: "030 3 72 17 23",
      website: "https://sellwerk.de/firmenprofil/engst-marion",
      rating: 5,
      reviewCount: 1,
      url: GS_DETAIL_URL,
    });
    expect(p.items.every((b) => b.name && b.url && b.id)).toBe(true);
    expect(p.items.filter((b) => b.postalCode).length).toBeGreaterThan(45);
  });

  it("parses a detail page from JSON-LD", () => {
    const b = parseGsDetail(GS_DETAIL)!;
    expect(b).toMatchObject({
      id: "34a107b0-de58-4a66-bd50-87683df0e779",
      name: "Ihr Frisör Er Sie Es",
      category: "Friseur",
      street: "Falkenseer Chaussee 31",
      postalCode: "13583",
      city: "Berlin",
      latitude: 52.547836,
      longitude: 13.184178,
      phone: "030 3 72 17 23",
      email: "ihr.frisoer.68@googlemail.com",
      rating: 5,
      reviewCount: 1,
    });
    expect(b.openingHours).toContain("Mo 09:00-18:00");
    expect(b.keywords).toContain("Damenfriseur");
    expect(parseGsDetail(GS_LIST)).toBeNull();
  });
});

describe("Das Örtliche", () => {
  it("builds topic page URLs", () => {
    expect(doCityUrl("Friseur", "Berlin")).toBe(
      "https://www.dasoertliche.de/Themen/Friseur/Berlin.html",
    );
    expect(doCityUrl("Kfz Werkstatt", "Frankfurt am Main")).toBe(
      "https://www.dasoertliche.de/Themen/Kfz-Werkstatt/Frankfurt-am-Main.html",
    );
  });

  it("parses a topic page (JSON-LD + HTML)", () => {
    const p = parseDoList(DO_LIST);
    expect(p.items).toHaveLength(25);
    expect(p.total).toBe(1251);
    expect(p.nextUrl).toBe(
      "https://www.dasoertliche.de/Themen/Friseur/Berlin-Seite-2.html",
    );
    expect(p.items[0]).toMatchObject({
      source: "dasoertliche",
      name: "Dream Team Inh. Melanie Golisch",
      category: "Friseure",
      street: "Kiefholzstr. 270",
      postalCode: "12437",
      city: "Berlin",
      district: "Baumschulenweg",
      phone: "030 47 36 36 57",
      rating: 4.5,
      reviewCount: 3,
      url: DO_DETAIL_URL,
    });
    expect(p.items[0]!.latitude).toBeCloseTo(52.4675, 3);
    expect(p.items.every((b) => b.latitude && b.longitude)).toBe(true);
  });

  it("parses a detail page", () => {
    const b = parseDoDetail(DO_DETAIL, DO_DETAIL_URL)!;
    expect(b).toMatchObject({
      name: "Dream Team Inh. Melanie Golisch",
      email: "mausefaust@arcor.de",
      category: "Friseursalons",
      postalCode: "12437",
      rating: 4.5,
      reviewCount: 3,
    });
    expect(b.openingHours?.[0]).toBe("Montag 09:00 - 19:00 Uhr");
    expect(b.keywords).toContain("Elithair");
    expect(parseDoDetail("<html></html>", DO_DETAIL_URL)).toBeNull();
    // Some entries use schema.org/Organization microdata.
    const org = parseDoDetail(fixture("do-detail-org.html"), DO_DETAIL_URL)!;
    expect(org).toMatchObject({
      name: "Zahnarztpraxis Verdistrasse Florian Pütterich",
      postalCode: "81247",
      city: "München",
    });
    expect(org.phone).toBe("089 81 00 90 41");
  });
});

describe("parseStartUrl", () => {
  it("classifies supported URLs", () => {
    expect(parseStartUrl(GS_DETAIL_URL)).toMatchObject({ kind: "detail" });
    expect(
      parseStartUrl("https://www.gelbeseiten.de/branchen/friseur/berlin"),
    ).toMatchObject({ kind: "list", source: "gelbeseiten" });
    expect(
      parseStartUrl("https://www.dasoertliche.de/Themen/Friseur/Berlin.html"),
    ).toMatchObject({ kind: "list", source: "dasoertliche" });
    expect(parseStartUrl(DO_DETAIL_URL)).toMatchObject({
      kind: "detail",
      source: "dasoertliche",
    });
    // Search pages are disallowed by Gelbe Seiten's robots.txt.
    expect(
      parseStartUrl("https://www.gelbeseiten.de/suche/friseur/berlin"),
    ).toBeNull();
    expect(parseStartUrl("https://example.com/")).toBeNull();
  });

  it("detects block pages", () => {
    expect(isBlockPage("<title>Attention Required! | Cloudflare</title>")).toBe(
      true,
    );
    expect(isBlockPage(GS_LIST)).toBe(false);
  });
});

describe("normalizeInput", () => {
  it("uses defaults", () => {
    const i = normalizeInput({});
    expect(i.searches.map((s) => s.url)).toEqual([
      "https://www.gelbeseiten.de/branchen/friseur/berlin",
      "https://www.dasoertliche.de/Themen/Friseur/Berlin.html",
    ]);
    expect(i.maxItemsPerSearch).toBe(10);
    expect(i.includeDetails).toBe(false);
  });

  it("crosses categories, cities and sources", () => {
    const i = normalizeInput({
      categories: ["Zahnarzt", "Friseur"],
      cities: ["Hamburg"],
      sources: ["dasoertliche"],
    });
    expect(i.searches.map((s) => s.url)).toEqual([
      "https://www.dasoertliche.de/Themen/Zahnarzt/Hamburg.html",
      "https://www.dasoertliche.de/Themen/Friseur/Hamburg.html",
    ]);
  });

  it("handles start URLs and bad input", () => {
    const i = normalizeInput({
      startUrls: [GS_DETAIL_URL, { url: "https://example.com" }],
    });
    expect(i.searches).toHaveLength(0);
    expect(i.detailUrls).toHaveLength(1);
    expect(i.warnings[0]).toMatch(/Skipped start URL/);
    expect(() => normalizeInput({ categories: ["Friseur"] })).toThrow(
      InputError,
    );
    expect(() => normalizeInput({ sources: ["yelp"] })).toThrow(InputError);
    expect(normalizeInput({ maxItems: 0 }).maxItems).toBe(1);
  });
});

describe("merge", () => {
  it("prefers detail fields and keeps list-only ones", () => {
    const list = parseDoList(DO_LIST).items[0]!;
    const det = parseDoDetail(DO_DETAIL, DO_DETAIL_URL)!;
    const m = merge(list, det);
    expect(m.latitude).toBe(list.latitude);
    expect(m.email).toBe("mausefaust@arcor.de");
    expect(m.category).toBe("Friseure");
  });
});

describe("runDirectory", () => {
  const pages: Record<string, string> = {
    "https://www.gelbeseiten.de/branchen/friseur/berlin": GS_LIST,
    "https://www.dasoertliche.de/Themen/Friseur/Berlin.html": DO_LIST,
    "https://www.dasoertliche.de/Themen/Friseur/Berlin-Seite-2.html":
      DO_LIST.replace(
        /Dream-Team|Lefevre-Carola|Abboud|Abdullah|Abschnitt/g,
        "P2",
      ),
    [GS_DETAIL_URL]: GS_DETAIL,
    [DO_DETAIL_URL]: DO_DETAIL,
  };
  const get = async (url: string) => {
    const html = pages[url];
    if (!html) throw new HttpError(404, "", url);
    return { url, html };
  };

  it("runs searches with per-search and total limits", async () => {
    const out: [BusinessResult, string][] = [];
    const stats = await runDirectory(normalizeInput({}), {
      get,
      emit: async (r, e) => (out.push([r, e]), true),
    });
    expect(out).toHaveLength(20);
    expect(out.filter(([r]) => r.source === "gelbeseiten")).toHaveLength(10);
    expect(out.every(([, e]) => e === "listing")).toBe(true);
    expect(out[0]![0]).toMatchObject({
      searchCategory: "Friseur",
      searchCity: "Berlin",
      hasDetails: false,
    });
    expect(stats.searches.map((s) => s.status)).toEqual(["done", "done"]);
  });

  it("paginates Das Örtliche and fetches details", async () => {
    const out: [BusinessResult, string][] = [];
    const stats = await runDirectory(
      normalizeInput({
        sources: ["dasoertliche"],
        maxItemsPerSearch: 30,
        includeDetails: true,
      }),
      { get, emit: async (r, e) => (out.push([r, e]), true) },
    );
    expect(stats.pages).toBe(2);
    expect(out.length).toBeGreaterThan(25);
    const first = out[0]!;
    expect(first[1]).toBe("listing-with-details");
    expect(first[0].email).toBe("mausefaust@arcor.de");
    // Missing detail pages keep the list data and bill as a plain row.
    expect(out[1]![1]).toBe("listing");
    expect(stats.detailErrors).toBeGreaterThan(0);
  });

  it("reports unknown categories as not found", async () => {
    const stats = await runDirectory(
      normalizeInput({ categories: ["Xyz"], cities: ["Berlin"] }),
      {
        get: async (url) => {
          if (url.includes("gelbeseiten")) throw new RobotsError(url);
          throw new HttpError(410, "", url);
        },
        emit: async () => true,
      },
    );
    expect(stats.searches.map((s) => s.status)).toEqual([
      "notFound",
      "notFound",
    ]);
  });

  it("fails when every search fails", async () => {
    await expect(
      runDirectory(normalizeInput({}), {
        get: async (url) => {
          throw new HttpError(403, "", url);
        },
        emit: async () => true,
      }),
    ).rejects.toThrow(/All searches failed/);
  });

  it("stops at the budget", async () => {
    let n = 0;
    const stats = await runDirectory(normalizeInput({}), {
      get,
      emit: async () => ++n < 3,
    });
    expect(n).toBe(3);
    expect(stats.stopReason).toBe("budget");
  });
});

describe("Client", () => {
  const robots =
    "User-agent: *\nDisallow: /suche\nDisallow: /prg\n\nUser-agent: other\nDisallow: /\n";
  const make = (routes: Record<string, RawResponse>) => {
    const calls: string[] = [];
    const agents: string[] = [];
    const fetch: FetchLike = async (url, init) => {
      calls.push(url);
      agents.push(init.headers["user-agent"]!);
      return routes[url] ?? { status: 404, location: null, body: "" };
    };
    return {
      calls,
      agents,
      client: new Client({ fetch, sleep: async () => {}, maxRetries: 2 }),
    };
  };

  it("never follows a redirect into a disallowed path", async () => {
    const { client, calls, agents } = make({
      "https://www.gelbeseiten.de/robots.txt": {
        status: 200,
        location: null,
        body: robots,
      },
      "https://www.gelbeseiten.de/branchen/xyz/berlin": {
        status: 301,
        location: "https://www.gelbeseiten.de/suche/xyz/berlin",
        body: "",
      },
    });
    await expect(
      client.get("https://www.gelbeseiten.de/branchen/xyz/berlin"),
    ).rejects.toThrow(RobotsError);
    expect(calls).not.toContain("https://www.gelbeseiten.de/suche/xyz/berlin");
    expect(agents.every((a) => a === USER_AGENT)).toBe(true);
    expect(USER_AGENT).not.toMatch(/Chrome|Safari|Firefox/);
  });

  it("follows allowed redirects", async () => {
    const { client } = make({
      "https://www.dasoertliche.de/robots.txt": {
        status: 200,
        location: null,
        body: "User-agent: *\nDisallow:\n",
      },
      "https://www.dasoertliche.de/Themen/friseur/berlin.html": {
        status: 301,
        location: "/Themen/Friseur/Berlin.html",
        body: "",
      },
      "https://www.dasoertliche.de/Themen/Friseur/Berlin.html": {
        status: 200,
        location: null,
        body: "ok",
      },
    });
    const p = await client.get(
      "https://www.dasoertliche.de/Themen/friseur/berlin.html",
    );
    expect(p).toEqual({
      url: "https://www.dasoertliche.de/Themen/Friseur/Berlin.html",
      html: "ok",
    });
  });

  it("disallows everything when robots.txt is unreachable", async () => {
    const { client, calls } = make({
      "https://www.gelbeseiten.de/robots.txt": {
        status: 503,
        location: null,
        body: "",
      },
    });
    await expect(
      client.get("https://www.gelbeseiten.de/branchen/friseur/berlin"),
    ).rejects.toThrow(RobotsError);
    expect(calls.every((c) => c.endsWith("/robots.txt"))).toBe(true);
  });

  it("retries blocks and gives up", async () => {
    const { client, calls } = make({
      "https://www.gelbeseiten.de/robots.txt": {
        status: 404,
        location: null,
        body: "",
      },
      "https://www.gelbeseiten.de/branchen/friseur/berlin": {
        status: 403,
        location: null,
        body: "blocked",
      },
    });
    await expect(
      client.get("https://www.gelbeseiten.de/branchen/friseur/berlin"),
    ).rejects.toThrow(HttpError);
    expect(calls.filter((c) => c.includes("/branchen/")).length).toBe(3);
  });
});
