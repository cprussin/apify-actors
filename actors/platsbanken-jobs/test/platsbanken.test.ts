import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  InputError,
  normalizeDate,
  normalizeInput,
  type NormalizedInput,
} from "../src/input.js";
import {
  HttpError,
  JobTechClient,
  searchUrl,
  toRecord,
  USER_AGENT,
  type ApiAd,
  type FetchLike,
  type JobRecord,
  type SearchParams,
  type SearchResponse,
} from "../src/jobtech.js";
import { runSearch, secondBefore } from "../src/run.js";
import {
  MUNICIPALITIES,
  municipalityId,
  OCCUPATION_FIELDS,
  occupationFieldId,
  REGIONS,
  regionId,
} from "../src/taxonomy.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const search = JSON.parse(fixture("search-python-14.json")) as SearchResponse;
const empty = JSON.parse(fixture("search-empty.json")) as SearchResponse;
const ad = JSON.parse(fixture("ad-31663684.json")) as ApiAd;
const SCRAPED = "2026-10-31T12:00:00.000Z";

describe("taxonomy", () => {
  it("has all regions, municipalities and occupation fields", () => {
    expect(REGIONS).toHaveLength(21);
    expect(MUNICIPALITIES).toHaveLength(290);
    expect(OCCUPATION_FIELDS).toHaveLength(21);
  });

  it("resolves codes, concept IDs and names", () => {
    expect(municipalityId("0180")).toBe("AvNB_uwa_6n6");
    expect(municipalityId("stockholm")).toBe("AvNB_uwa_6n6");
    expect(municipalityId("Goteborg")).toBe("PVZL_BQT_XtL");
    expect(municipalityId("AvNB_uwa_6n6")).toBe("AvNB_uwa_6n6");
    expect(municipalityId("Atlantis")).toBeNull();
    expect(regionId("01")).toBe("CifL_Rzy_Mku");
    expect(regionId("Stockholms län")).toBe("CifL_Rzy_Mku");
    expect(regionId("Stockholm")).toBe("CifL_Rzy_Mku");
    expect(regionId("Västra Götaland")).toBe("zdoY_6u5_Krt");
    expect(regionId("skane")).toBe("CaRE_1nn_cSU");
    expect(occupationFieldId("Data/IT")).toBe("apaJ_2ja_LuF");
    expect(occupationFieldId("data it")).toBe("apaJ_2ja_LuF");
  });
});

describe("normalizeInput", () => {
  it("applies defaults", () => {
    expect(normalizeInput(null)).toEqual({
      query: "",
      municipalities: [],
      regions: [],
      occupationFields: [],
      maxItems: 100,
      includeDescription: false,
      warnings: [],
    });
  });

  it("resolves filters, dates and limits", () => {
    const i = normalizeInput({
      query: " python ",
      municipalities: ["Göteborg", "1480", "Nowhere"],
      regions: "12, Stockholm",
      occupationFields: ["Data/IT"],
      publishedAfter: "2026-10-30",
      maxItems: "999999",
      includeDescription: true,
    });
    expect(i).toMatchObject({
      query: "python",
      municipalities: ["PVZL_BQT_XtL"],
      regions: ["CaRE_1nn_cSU", "CifL_Rzy_Mku"],
      occupationFields: ["apaJ_2ja_LuF"],
      publishedAfter: "2026-10-30T00:00:00",
      maxItems: 50_000,
      includeDescription: true,
    });
    expect(i.warnings).toHaveLength(2);
  });

  it("passes unknown concept IDs through", () => {
    expect(normalizeInput({ regions: ["Abcd_123_xyz"] }).regions).toEqual([
      "Abcd_123_xyz",
    ]);
  });

  it("rejects bad input", () => {
    expect(() => normalizeInput({ publishedAfter: "yesterday" })).toThrow(
      InputError,
    );
    expect(() => normalizeInput({ municipalities: ["Atlantis"] })).toThrow(
      InputError,
    );
    expect(() => normalizeInput({ maxItems: "lots" })).toThrow(InputError);
  });

  it("normalizes dates", () => {
    expect(normalizeDate("2026-10-30T08:15:00Z")).toBe("2026-10-30T08:15:00");
    expect(normalizeDate("2026-10-30T08:15")).toBe("2026-10-30T08:15:00");
    expect(normalizeDate("2026-10-30 08:15:07.123+02:00")).toBe(
      "2026-10-30T08:15:07",
    );
    expect(normalizeDate("2026-02-30")).toBeNull();
  });
});

describe("searchUrl", () => {
  it("builds the query", () => {
    const u = new URL(
      searchUrl({
        q: "python",
        municipalities: ["AvNB_uwa_6n6"],
        regions: ["CifL_Rzy_Mku", "CaRE_1nn_cSU"],
        occupationFields: ["apaJ_2ja_LuF"],
        publishedAfter: "2026-10-30T00:00:00",
        publishedBefore: "2026-10-31T00:00:00",
        offset: 100,
        limit: 50,
      }),
    );
    expect(u.origin + u.pathname).toBe(
      "https://jobsearch.api.jobtechdev.se/search",
    );
    expect(u.searchParams.get("q")).toBe("python");
    expect(u.searchParams.getAll("region")).toEqual([
      "CifL_Rzy_Mku",
      "CaRE_1nn_cSU",
    ]);
    expect(u.searchParams.get("municipality")).toBe("AvNB_uwa_6n6");
    expect(u.searchParams.get("occupation-field")).toBe("apaJ_2ja_LuF");
    expect(u.searchParams.get("published-after")).toBe("2026-10-30T00:00:00");
    expect(u.searchParams.get("published-before")).toBe("2026-10-31T00:00:00");
    expect(u.searchParams.get("sort")).toBe("pubdate-desc");
    expect(u.searchParams.get("offset")).toBe("100");
    expect(u.searchParams.get("limit")).toBe("50");
  });
});

describe("toRecord", () => {
  it("maps a search hit", () => {
    const r = toRecord(search.hits[0]!, {
      includeDescription: false,
      scrapedAt: SCRAPED,
    });
    expect(r).toEqual({
      id: "31667517",
      headline: "Embedded Software Engineer – Java",
      employerName: "Agile Resources AB",
      employerOrgNumber: "5593595258",
      workplaceName: "Agile Resources AB",
      occupation: "Mjukvaruutvecklare",
      occupationConceptId: "rQds_YGd_quU",
      occupationGroup: "Mjukvaru- och systemutvecklare m.fl.",
      occupationGroupConceptId: "DJh5_yyF_hEM",
      occupationField: "Data/IT",
      occupationFieldConceptId: "apaJ_2ja_LuF",
      municipality: "Göteborg",
      municipalityCode: "1480",
      region: "Västra Götalands län",
      regionCode: "14",
      country: "Sverige",
      city: "Göteborg",
      postcode: "41753",
      latitude: 57.70834641547789,
      longitude: 11.937006084431701,
      workplaceModel: null,
      employmentType: "Vanlig anställning",
      duration: "Tills vidare",
      workingHours: "Heltid",
      scopeOfWorkMin: 100,
      scopeOfWorkMax: 100,
      numberOfVacancies: 1,
      salaryType: "Fast månads- vecko- eller timlön",
      salaryDescription: null,
      experienceRequired: true,
      drivingLicenceRequired: false,
      drivingLicences: [],
      ownCarRequired: false,
      mustHaveSkills: [],
      niceToHaveSkills: [],
      mustHaveLanguages: [],
      niceToHaveLanguages: [],
      mustHaveExperience: [],
      publicationDate: "2026-10-30T15:23:15",
      applicationDeadline: "2026-11-29T23:59:59",
      applicationUrl:
        "https://recruit.agile.nu/apply/jp-00c10e3cf8e3d860?source=platsbanken",
      webpageUrl: "https://arbetsformedlingen.se/platsbanken/annonser/31667517",
      scrapedAt: SCRAPED,
    } satisfies JobRecord);
  });

  it("maps skills, licences, missing coordinates and description", () => {
    const r = toRecord(ad, { includeDescription: true, scrapedAt: SCRAPED });
    expect(r).toMatchObject({
      id: "31663684",
      employerName: "Fjärdens bygg o underhåll AB",
      employerOrgNumber: "5591670814",
      municipality: "Tyresö",
      regionCode: "01",
      latitude: null,
      longitude: null,
      drivingLicenceRequired: true,
      drivingLicences: ["B"],
      mustHaveLanguages: ["Svenska"],
      niceToHaveSkills: ["Grovarbete, bygg"],
      applicationUrl: null,
    });
    expect(r.description).toMatch(/^Fjärdens bygg ab söker/);
    // No personal contact data in the output.
    expect(JSON.stringify(r)).not.toContain("0735025137");
  });
});

const ok = (body: string) => ({
  ok: true,
  status: 200,
  headers: { get: () => null },
  text: async () => body,
});

describe("JobTechClient", () => {
  it("sends the actor UA and retries 5xx/429", async () => {
    const calls: Record<string, string>[] = [];
    let n = 0;
    const fetch: FetchLike = async (_url, init) => {
      calls.push(init.headers);
      n += 1;
      if (n === 1)
        return {
          ok: false,
          status: 429,
          headers: { get: (h) => (h === "retry-after" ? "1" : null) },
          text: async () => "slow down",
        };
      if (n === 2) throw new Error("socket hang up");
      return ok(fixture("search-empty.json"));
    };
    const sleeps: number[] = [];
    const c = new JobTechClient({
      fetch,
      sleep: async (ms) => void sleeps.push(ms),
    });
    const res = await c.search({
      municipalities: [],
      regions: [],
      occupationFields: [],
      offset: 0,
      limit: 10,
    });
    expect(res.total.value).toBe(0);
    expect(c.requests).toBe(3);
    expect(sleeps[0]).toBe(1000);
    expect(calls[0]!["user-agent"]).toBe(USER_AGENT);
  });

  it("does not retry 400", async () => {
    const c = new JobTechClient({
      fetch: async () => ({
        ok: false,
        status: 400,
        headers: { get: () => null },
        text: async () => '{"cause":"bad"}',
      }),
    });
    await expect(c.get("https://x")).rejects.toBeInstanceOf(HttpError);
    expect(c.requests).toBe(1);
  });
});

const input = (over: Partial<NormalizedInput> = {}): NormalizedInput => ({
  ...normalizeInput({}),
  ...over,
});

/** Fake API: `n` ads, one per minute, newest first; honours offset caps. */
function fakeApi(n: number, sameSecond = false) {
  const ads: ApiAd[] = Array.from({ length: n }, (_, i) => ({
    ...search.hits[0]!,
    id: String(100000 + i),
    publication_date: sameSecond
      ? "2026-10-30T12:00:00"
      : new Date(Date.UTC(2026, 9, 30, 12, 0) - i * 60_000)
          .toISOString()
          .slice(0, 19),
  }));
  const calls: SearchParams[] = [];
  const fn = async (p: SearchParams): Promise<SearchResponse> => {
    calls.push(p);
    if (p.offset > 2000 || p.limit > 100) throw new Error("API cap");
    const matching = ads.filter(
      (a) =>
        (!p.publishedBefore || a.publication_date! <= p.publishedBefore) &&
        (!p.publishedAfter || a.publication_date! >= p.publishedAfter),
    );
    return {
      total: { value: matching.length },
      hits: matching.slice(p.offset, p.offset + p.limit),
    };
  };
  return { fn, calls };
}

describe("runSearch", () => {
  it("stops at maxItems with a small last page", async () => {
    const api = fakeApi(500);
    const out: JobRecord[] = [];
    const stats = await runSearch(input({ maxItems: 150 }), {
      search: api.fn,
      emit: async (r) => (out.push(r), true),
    });
    expect(out).toHaveLength(150);
    expect(api.calls.map((c) => [c.offset, c.limit])).toEqual([
      [0, 100],
      [100, 50],
    ]);
    expect(stats).toMatchObject({
      total: 500,
      emitted: 150,
      pages: 2,
      stopReason: "maxItems",
    });
  });

  it("pages past the 2,000 offset cap with a published-before cursor", async () => {
    const api = fakeApi(5000);
    const out: JobRecord[] = [];
    const stats = await runSearch(input({ maxItems: 10_000 }), {
      search: api.fn,
      emit: async (r) => (out.push(r), true),
    });
    expect(out).toHaveLength(5000);
    expect(new Set(out.map((r) => r.id)).size).toBe(5000);
    expect(stats.stopReason).toBe("end");
    expect(stats.windows).toBe(3);
    expect(api.calls.every((c) => c.offset <= 2000)).toBe(true);
  });

  it("steps past a window where every ad has the same second", async () => {
    const api = fakeApi(2500, true);
    const out: JobRecord[] = [];
    const stats = await runSearch(input({ maxItems: 10_000 }), {
      search: api.fn,
      emit: async (r) => (out.push(r), true),
    });
    expect(out).toHaveLength(2100);
    expect(stats.stopReason).toBe("end");
    expect(api.calls.at(-1)!.publishedBefore).toBe("2026-10-30T11:59:59");
  });

  it("stops when the charge limit is reached", async () => {
    const api = fakeApi(50);
    let n = 0;
    const stats = await runSearch(input(), {
      search: api.fn,
      emit: async () => ++n < 3,
    });
    expect(stats).toMatchObject({ emitted: 2, stopReason: "budget" });
  });

  it("handles no results and passes filters", async () => {
    const calls: SearchParams[] = [];
    const stats = await runSearch(
      input({
        query: "zzz",
        regions: ["CifL_Rzy_Mku"],
        publishedAfter: "2026-10-30T00:00:00",
      }),
      {
        search: async (p) => (calls.push(p), empty),
        emit: async () => true,
      },
    );
    expect(stats).toMatchObject({ total: 0, emitted: 0, pages: 1 });
    expect(calls[0]).toMatchObject({
      q: "zzz",
      regions: ["CifL_Rzy_Mku"],
      publishedAfter: "2026-10-30T00:00:00",
      offset: 0,
      limit: 100,
    });
  });

  it("secondBefore crosses minute and day boundaries", () => {
    expect(secondBefore("2026-11-01T00:00:00")).toBe("2026-10-31T23:59:59");
  });
});
