import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  BlockedError,
  classify,
  HttpError,
  parseRetryAfter,
  USER_AGENT,
  WellfoundClient,
  type FetchLike,
} from "../src/http.js";
import { InputError, normalizeInput, type RawInput } from "../src/input.js";
import {
  runJobs,
  toResult,
  type CompanyResult,
  type JobResult,
} from "../src/run.js";
import { Seen } from "../src/state.js";
import {
  companySize,
  isBlockPage,
  listingUrl,
  parseCompensation,
  parseListingPage,
  parseListingUrl,
  slugify,
  workplace,
} from "../src/wellfound.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const SF = "software-engineer-san-francisco.html";
const SF2 = "software-engineer-san-francisco-p2.html";
const REMOTE = "data-analyst-remote.html";
const NY = "location-new-york.html";

describe("URLs", () => {
  it("builds listing URLs for every page type", () => {
    const s = { role: "software-engineer", location: "san-francisco" };
    expect(listingUrl(s)).toBe(
      "https://wellfound.com/role/l/software-engineer/san-francisco",
    );
    expect(listingUrl(s, 3)).toBe(
      "https://wellfound.com/role/l/software-engineer/san-francisco?page=3",
    );
    expect(listingUrl({ role: "data-analyst", location: "remote" })).toBe(
      "https://wellfound.com/role/r/data-analyst",
    );
    expect(listingUrl({ role: "data-analyst", location: null })).toBe(
      "https://wellfound.com/role/data-analyst",
    );
    expect(listingUrl({ role: null, location: "new-york" }, 2)).toBe(
      "https://wellfound.com/location/new-york?page=2",
    );
    expect(listingUrl({ role: null, location: "remote" }, 2)).toBe(
      "https://wellfound.com/remote?page=2",
    );
    expect(() => listingUrl({ role: null, location: null })).toThrow();
  });

  it("parses listing URLs", () => {
    expect(
      parseListingUrl(
        "https://wellfound.com/role/l/software-engineer/san-francisco?page=4",
      ),
    ).toEqual({
      search: { role: "software-engineer", location: "san-francisco" },
      page: 4,
    });
    expect(parseListingUrl("wellfound.com/role/r/data-analyst/")).toEqual({
      search: { role: "data-analyst", location: "remote" },
      page: 1,
    });
    expect(parseListingUrl("https://wellfound.com/role/designer")).toEqual({
      search: { role: "designer", location: null },
      page: 1,
    });
    expect(parseListingUrl("https://wellfound.com/location/london")).toEqual({
      search: { role: null, location: "london" },
      page: 1,
    });
    expect(parseListingUrl("https://wellfound.com/remote?page=3")).toEqual({
      search: { role: null, location: "remote" },
      page: 3,
    });
    expect(parseListingUrl("https://wellfound.com/jobs/123-x")).toBeNull();
    expect(parseListingUrl("https://example.com/role/x")).toBeNull();
  });

  it("slugifies names", () => {
    expect(slugify("San Francisco")).toBe("san-francisco");
    expect(slugify(" Software Engineer ")).toBe("software-engineer");
    expect(slugify("São Paulo")).toBe("sao-paulo");
  });
});

describe("compensation", () => {
  it.each([
    [
      "$160k – $200k • 0.5% – 1.0%",
      { salaryMin: 160000, salaryMax: 200000, salaryCurrency: "USD" },
      { equityMin: 0.5, equityMax: 1, hasEquity: true },
    ],
    [
      "$130k – $140k CAD",
      { salaryMin: 130000, salaryMax: 140000, salaryCurrency: "CAD" },
      { equityMin: null, equityMax: null, hasEquity: null },
    ],
    [
      "₹5L – ₹8L • No equity",
      { salaryMin: 500000, salaryMax: 800000, salaryCurrency: "INR" },
      { equityMin: null, equityMax: null, hasEquity: false },
    ],
    [
      "Up to $150k",
      { salaryMin: null, salaryMax: 150000, salaryCurrency: "USD" },
      { equityMin: null, equityMax: null, hasEquity: null },
    ],
    [
      "€60k – €80k",
      { salaryMin: 60000, salaryMax: 80000, salaryCurrency: "EUR" },
      { equityMin: null, equityMax: null, hasEquity: null },
    ],
    [
      "£1.2M – £1.5M • 0.0% – 0.3%",
      { salaryMin: 1200000, salaryMax: 1500000, salaryCurrency: "GBP" },
      { equityMin: 0, equityMax: 0.3, hasEquity: true },
    ],
    [
      "0.0% – 0.3%",
      { salaryMin: null, salaryMax: null, salaryCurrency: null },
      { equityMin: 0, equityMax: 0.3, hasEquity: true },
    ],
    [
      "",
      { salaryMin: null, salaryMax: null, salaryCurrency: null },
      { equityMin: null, equityMax: null, hasEquity: null },
    ],
  ])("parses %j", (raw, salary, equity) => {
    expect(parseCompensation(raw)).toEqual({ ...salary, ...equity });
  });
});

describe("parsing (fixtures)", () => {
  it("parses a role + location page", () => {
    const page = parseListingPage(fixture(SF))!;
    expect(page).toMatchObject({
      role: "software-engineer",
      location: "san-francisco",
      remote: false,
      page: 1,
      pageCount: 15,
      totalJobCount: 775,
      totalStartupCount: 285,
    });
    expect(page.jobs.length).toBe(46);
    expect(new Set(page.jobs.map((j) => j.startup.id)).size).toBe(20);
    const { job, startup } = page.jobs[0]!;
    const { description, ...item } = toResult(
      job,
      startup,
      { role: "software-engineer", location: "san-francisco" },
      "https://wellfound.com/role/l/software-engineer/san-francisco",
      "2026-10-01T00:00:00.000Z",
    );
    expect(description).toMatch(/Nextdoor/);
    expect(item).toEqual({
      jobId: "4692045",
      title: "Software Engineer",
      role: "Software Engineer",
      jobUrl: "https://wellfound.com/jobs/4692045-software-engineer",
      jobType: "full-time",
      postedAt: "2026-09-09T08:09:39.000Z",
      locations: ["San Francisco"],
      remote: false,
      workplace: "onsite",
      remoteLocations: [],
      compensation: "$185k – $210k",
      salaryMin: 185000,
      salaryMax: 210000,
      salaryCurrency: "USD",
      equityMin: null,
      equityMax: null,
      hasEquity: null,
      yearsExperienceMin: null,
      yearsExperienceMax: null,
      companyId: "50223",
      companyName: "Nextdoor",
      companySlug: "nextdoor",
      companyUrl: "https://wellfound.com/company/nextdoor",
      companyLogoUrl: expect.stringMatching(/^https:\/\/photos\.wellfound/),
      companySize: "501-1000",
      companyStage: "Public Stage",
      companyOneLiner:
        "Nextdoor is the private social network for your neighborhood",
      companyBadges: [
        "Actively Hiring",
        "B2C",
        "Top Investors",
        "Highly rated",
      ],
      searchRole: "software-engineer",
      searchLocation: "san-francisco",
      searchUrl: "https://wellfound.com/role/l/software-engineer/san-francisco",
      scrapedAt: "2026-10-01T00:00:00.000Z",
    });
  });

  it("parses every job into a complete item", () => {
    for (const f of [SF, SF2, REMOTE, NY]) {
      const page = parseListingPage(fixture(f))!;
      expect(page.jobs.length).toBeGreaterThan(30);
      for (const { job, startup } of page.jobs) {
        const r = toResult(job, startup, { role: "x", location: null }, "", "");
        expect(r.jobUrl).toMatch(/^https:\/\/wellfound\.com\/jobs\/\d+-/);
        expect(r.title).toBeTruthy();
        expect(r.companyName).toBeTruthy();
        expect(r.companyUrl).toMatch(/^https:\/\/wellfound\.com\/company\//);
        expect(r.postedAt).toMatch(/^20\d\d-/);
        if (r.salaryMax !== null)
          expect(r.salaryCurrency).toMatch(/^[A-Z]{3}$/);
      }
    }
  });

  it("parses a remote page", () => {
    const page = parseListingPage(fixture(REMOTE))!;
    expect(page).toMatchObject({
      role: "data-analyst",
      location: null,
      remote: true,
      pageCount: 10,
    });
    expect(page.jobs.every((j) => j.job.remote)).toBe(true);
    const r = page.jobs.find((j) => j.job.acceptedRemoteLocationNames?.length);
    expect(r).toBeDefined();
    expect(workplace(r!.job)).toBe("remote");
  });

  it("parses a location page and page 2", () => {
    expect(parseListingPage(fixture(NY))).toMatchObject({
      role: null,
      location: "new-york",
      pageCount: 50,
    });
    expect(parseListingPage(fixture(SF2))).toMatchObject({
      page: 2,
      pageCount: 15,
    });
  });

  it("omits the description when asked", () => {
    const { job, startup } = parseListingPage(fixture(SF))!.jobs[0]!;
    const r = toResult(
      job,
      startup,
      { role: "a", location: null },
      "",
      "",
      false,
    );
    expect("description" in r).toBe(false);
  });

  it("returns null for pages without job data", () => {
    expect(parseListingPage("<html><body>hi</body></html>")).toBeNull();
    expect(
      parseListingPage(
        '<script id="__NEXT_DATA__">{"props":{"pageProps":{}}}</script>',
      ),
    ).toBeNull();
  });

  it("maps company sizes", () => {
    expect(companySize("SIZE_1_10")).toBe("1-10");
    expect(companySize("SIZE_10001_PLUS")).toBe("10001+");
    expect(companySize(null)).toBeNull();
  });

  it("detects block pages", () => {
    expect(isBlockPage("<title>Just a moment...</title>")).toBe(true);
    expect(
      isBlockPage('<script src="https://geo.captcha-delivery.com/x">'),
    ).toBe(true);
    expect(isBlockPage(fixture(SF))).toBe(false);
  });
});

describe("input", () => {
  it("defaults to one small role + location", () => {
    expect(normalizeInput({})).toEqual({
      searches: [
        { role: "software-engineer", location: "san-francisco", startPage: 1 },
      ],
      outputMode: "jobs",
      maxJobs: 20,
      maxPages: 5,
      includeDescription: true,
      onlyNew: false,
      filters: {
        remoteOnly: false,
        jobTypes: [],
        minSalary: null,
        keywords: [],
        excludeKeywords: [],
        companies: [],
        excludeCompanies: [],
        postedWithinDays: null,
        companyStages: [],
        companyBadges: [],
      },
      warnings: [],
    });
  });

  it("normalizes filters", () => {
    expect(
      normalizeInput({
        remoteOnly: true,
        jobTypes: ["Full Time", "contract", "contract"],
        minSalary: "150000",
        keywords: ["Senior", " TypeScript ", ""],
        postedWithinDays: 7,
      }).filters,
    ).toEqual({
      remoteOnly: true,
      jobTypes: ["full-time", "contract"],
      minSalary: 150000,
      keywords: ["senior", "typescript"],
      excludeKeywords: [],
      companies: [],
      excludeCompanies: [],
      postedWithinDays: 7,
      companyStages: [],
      companyBadges: [],
    });
    expect(
      normalizeInput({
        excludeKeywords: "Clearance, PHP\nphp",
        companies: [
          " Khan Academy ",
          "https://wellfound.com/company/assured-claims/jobs",
          "khan academy",
          "",
          null,
        ],
        excludeCompanies: ["LawnStarter", "constructor-io"],
      }).filters,
    ).toMatchObject({
      excludeKeywords: ["clearance", "php"],
      companies: ["khan academy", "assured-claims"],
      excludeCompanies: ["lawnstarter", "constructor-io"],
    });
    expect(
      normalizeInput({
        companyStages: ["Early Stage", "growth", "early"],
        companyBadges: ["YC Funded", "unicorn", "recently-funded"],
      }).filters,
    ).toMatchObject({
      companyStages: ["early", "growth"],
      companyBadges: ["yc", "valuation-1b", "recently-funded"],
    });
    expect(() => normalizeInput({ companyStages: ["seed"] })).toThrow(
      InputError,
    );
    expect(() => normalizeInput({ companyBadges: ["unknown"] })).toThrow(
      InputError,
    );
    expect(
      normalizeInput({ minSalary: 0, postedWithinDays: null }).filters,
    ).toMatchObject({ minSalary: null, postedWithinDays: null });
    expect(() => normalizeInput({ minSalary: -1 })).toThrow(InputError);
    expect(() => normalizeInput({ postedWithinDays: "x" })).toThrow(InputError);
  });

  it("crosses roles and locations, normalizes names and dedupes", () => {
    const { searches } = normalizeInput({
      roles: ["Software Engineer", "product-manager"],
      locations: ["New York", "Remote"],
      startUrls: [
        { url: "https://wellfound.com/role/r/software-engineer?page=2" },
      ],
    });
    expect(searches).toEqual([
      { role: "software-engineer", location: "remote", startPage: 2 },
      { role: "software-engineer", location: "new-york", startPage: 1 },
      { role: "product-manager", location: "new-york", startPage: 1 },
      { role: "product-manager", location: "remote", startPage: 1 },
    ]);
  });

  it("uses only start URLs when given alone", () => {
    expect(
      normalizeInput({ startUrls: ["https://wellfound.com/location/london"] })
        .searches,
    ).toEqual([{ role: null, location: "london", startPage: 1 }]);
  });

  it("supports role-only and location-only searches", () => {
    expect(normalizeInput({ roles: ["designer"] }).searches).toEqual([
      { role: "designer", location: null, startPage: 1 },
    ]);
    expect(normalizeInput({ locations: ["austin"] }).searches).toEqual([
      { role: null, location: "austin", startPage: 1 },
    ]);
  });

  it("skips unsupported start URLs when other searches remain", () => {
    const input = normalizeInput({
      roles: ["designer"],
      startUrls: ["https://wellfound.com/company/acme/jobs"],
    });
    expect(input.searches).toEqual([
      { role: "designer", location: null, startPage: 1 },
    ]);
    expect(input.warnings).toEqual([
      expect.stringMatching(/^Start URL ".*acme\/jobs" is not .* Skipped\.$/),
    ]);
  });

  it("searches all remote jobs for a remote location without a role", () => {
    expect(normalizeInput({ locations: ["Remote"] }).searches).toEqual([
      { role: null, location: "remote", startPage: 1 },
    ]);
  });

  it("maps common names to Wellfound slugs", () => {
    const input = normalizeInput({
      roles: ["Frontend Developer", "data-analyst"],
      locations: [
        "NYC",
        "New York City",
        "San Francisco, CA",
        "Washington, DC",
        "London, UK",
        "Remote (US)",
        "USA",
      ],
    });
    expect(input.searches.filter((s) => s.role === "data-analyst")).toEqual(
      [
        "new-york",
        "san-francisco",
        "washington-dc",
        "london",
        "remote",
        "united-states",
      ].map((location) => ({ role: "data-analyst", location, startPage: 1 })),
    );
    expect(input.searches[0]!.role).toBe("frontend-engineer");
    expect(input.warnings).toContain(
      'Location "San Francisco, CA" is searched as "san-francisco".',
    );
    expect(input.warnings).toContain(
      'Role "Frontend Developer" is searched as "frontend-engineer".',
    );
  });

  it("reads URLs given as roles or locations as start URLs", () => {
    const input = normalizeInput({
      roles: ["https://wellfound.com/role/l/designer/london"],
      locations: ["wellfound.com/remote"],
    });
    expect(input.searches).toEqual([
      { role: "designer", location: "london", startPage: 1 },
      { role: null, location: "remote", startPage: 1 },
    ]);
  });

  it("skips unusable roles and locations when other searches remain", () => {
    const input = normalizeInput({
      roles: ["designer", "???"],
      locations: ["東京", "austin"],
    });
    expect(input.searches).toEqual([
      { role: "designer", location: "austin", startPage: 1 },
    ]);
    expect(input.warnings).toEqual([
      'Role "???" is not a valid role. Skipped.',
      'Location "東京" is not a valid location. Skipped.',
    ]);
    expect(() => normalizeInput({ locations: ["東京"] })).toThrow(
      'Location "東京" is not a valid location.',
    );
  });

  it("rejects bad input", () => {
    expect(() =>
      normalizeInput({ startUrls: ["https://wellfound.com/jobs/1"] }),
    ).toThrow(InputError);
    expect(() => normalizeInput({ maxJobs: 0 })).toThrow(InputError);
    expect(() => normalizeInput({ maxPages: 101 })).toThrow(InputError);
    expect(() => normalizeInput({ outputMode: "people" })).toThrow(
      /outputMode: "people" is not supported/,
    );
  });

  it("normalizes the output mode", () => {
    expect(normalizeInput({}).outputMode).toBe("jobs");
    expect(normalizeInput({ outputMode: null }).outputMode).toBe("jobs");
    expect(normalizeInput({ outputMode: "Companies" }).outputMode).toBe(
      "companies",
    );
    expect(normalizeInput({ outputMode: "company" }).outputMode).toBe(
      "companies",
    );
  });
});

describe("run", () => {
  const pages: Record<string, string> = {
    "https://wellfound.com/role/l/software-engineer/san-francisco": fixture(SF),
    "https://wellfound.com/role/l/software-engineer/san-francisco?page=2":
      fixture(SF2),
    "https://wellfound.com/role/r/data-analyst": fixture(REMOTE),
  };
  const get = vi.fn(async (url: string) => {
    const html = pages[url];
    if (!html) throw new HttpError(404, "not found", url);
    return { url, html };
  });

  it("paginates, dedupes and stops at maxJobs", async () => {
    const out: JobResult[] = [];
    const stats = await runJobs(
      normalizeInput({
        roles: ["software-engineer"],
        locations: ["san-francisco"],
        maxJobs: 60,
      }),
      { get, emit: async (r) => (out.push(r), true) },
    );
    expect(out.length).toBe(60);
    expect(new Set(out.map((r) => r.jobId)).size).toBe(60);
    expect(stats).toMatchObject({
      pages: 2,
      emitted: 60,
      stopReason: "maxJobs",
    });
    expect(out[59]!.searchUrl).toMatch(/page=2$/);
  });

  it("onlyNew: skips (and doesn't charge) jobs returned before", async () => {
    const go = async (maxJobs: number, state: unknown) => {
      const seen = new Seen(state);
      const out: string[] = [];
      const stats = await runJobs(
        normalizeInput({
          roles: ["data-analyst"],
          locations: ["remote"],
          maxJobs,
          onlyNew: true,
        }),
        { get, seen, emit: async (r) => (out.push(r.jobId), true) },
      );
      return { out, stats, state: seen.toJSON() };
    };
    const r1 = await go(5, undefined);
    expect(r1.out).toHaveLength(5);
    const r2 = await go(5, r1.state);
    expect(r2.out).toHaveLength(5);
    expect(r2.out.some((id) => r1.out.includes(id))).toBe(false);
    expect(r2.stats.skippedSeen).toBe(5);
    const all = await go(1000, r2.state);
    const none = await go(1000, all.state);
    expect(none.out).toEqual([]);
    expect(none.stats.skippedSeen).toBeGreaterThan(0);
  });

  it("filters before charging; maxJobs counts matches across pages", async () => {
    const out: JobResult[] = [];
    const stats = await runJobs(
      normalizeInput({
        roles: ["software-engineer"],
        locations: ["san-francisco"],
        remoteOnly: true,
        maxJobs: 20,
      }),
      { get, emit: async (r) => (out.push(r), true) },
    );
    // Page 1 has fewer than 20 remote jobs, so page 2 is read too.
    expect(out.length).toBe(20);
    expect(out.every((r) => r.remote)).toBe(true);
    expect(stats).toMatchObject({
      pages: 2,
      emitted: 20,
      stopReason: "maxJobs",
    });
    expect(stats.filtered).toBeGreaterThan(0);
    expect(stats.searches[0]!.filtered).toBe(stats.filtered);
  });

  it("combines filters", async () => {
    const now = new Date("2026-10-01T00:00:00Z");
    const out: JobResult[] = [];
    const stats = await runJobs(
      normalizeInput({
        roles: ["data-analyst"],
        locations: ["remote"],
        jobTypes: ["full-time"],
        minSalary: 100000,
        keywords: ["SENIOR"],
        postedWithinDays: 365,
        maxPages: 1,
        maxJobs: 1000,
      }),
      { get, now: () => now, emit: async (r) => (out.push(r), true) },
    );
    expect(out.length).toBeGreaterThan(0);
    for (const r of out) {
      expect(r.jobType).toBe("full-time");
      expect(r.salaryMax ?? r.salaryMin).toBeGreaterThanOrEqual(100000);
      expect(`${r.title}\n${r.description}`.toLowerCase()).toContain("senior");
      expect(Date.parse(r.postedAt!)).toBeGreaterThanOrEqual(
        now.getTime() - 365 * 86_400_000,
      );
    }
    expect(stats.emitted + stats.filtered).toBe(32);
  });

  it("filters by company stage and badges", async () => {
    const out: JobResult[] = [];
    const stats = await runJobs(
      normalizeInput({
        roles: ["software-engineer"],
        locations: ["san-francisco"],
        companyStages: ["early", "growth"],
        companyBadges: ["yc", "valuation-500m"],
        maxPages: 1,
        maxJobs: 1000,
      }),
      { get, emit: async (r) => (out.push(r), true) },
    );
    expect(out.length).toBeGreaterThan(0);
    expect(stats.filtered).toBeGreaterThan(0);
    for (const r of out) {
      expect(["Early Stage", "Growth Stage"]).toContain(r.companyStage);
      expect(
        r.companyBadges.some((b) =>
          ["YC Funded", "Valuation $500M+", "Valuation $1B+"].includes(b),
        ),
      ).toBe(true);
    }
  });

  it("filters by excluded keywords", async () => {
    const out: JobResult[] = [];
    const stats = await runJobs(
      normalizeInput({
        roles: ["data-analyst"],
        locations: ["remote"],
        excludeKeywords: ["SENIOR", "lead"],
        maxPages: 1,
        maxJobs: 1000,
      }),
      { get, emit: async (r) => (out.push(r), true) },
    );
    expect(out.length).toBeGreaterThan(0);
    expect(stats.filtered).toBeGreaterThan(0);
    expect(stats.emitted + stats.filtered).toBe(32);
    for (const r of out) {
      const text = `${r.title}\n${r.description}`.toLowerCase();
      expect(text).not.toContain("senior");
      expect(text).not.toContain("lead");
    }

    // An excluded keyword wins over an included one.
    const both: JobResult[] = [];
    await runJobs(
      normalizeInput({
        roles: ["data-analyst"],
        locations: ["remote"],
        keywords: ["senior"],
        excludeKeywords: ["senior"],
        maxPages: 1,
      }),
      { get, emit: async (r) => (both.push(r), true) },
    );
    expect(both).toEqual([]);
  });

  it("filters by company name, slug or URL", async () => {
    const run = async (filters: Parameters<typeof normalizeInput>[0]) => {
      const out: JobResult[] = [];
      const stats = await runJobs(
        normalizeInput({
          roles: ["data-analyst"],
          locations: ["remote"],
          maxPages: 1,
          maxJobs: 1000,
          ...filters,
        }),
        { get, emit: async (r) => (out.push(r), true) },
      );
      return { out, stats };
    };

    const inc = await run({
      companies: [
        "YIPITDATA",
        "khan-academy",
        "Virta Health",
        "https://wellfound.com/company/assured-claims",
        "Pave",
        "no-such-company",
      ],
    });
    expect(new Set(inc.out.map((r) => r.companySlug))).toEqual(
      new Set([
        "yipitdata",
        "khan-academy",
        "virta-health",
        "assured-claims",
        "pave-financial",
      ]),
    );
    expect(inc.out).toHaveLength(10);
    expect(inc.stats.filtered).toBe(22);

    const exc = await run({
      excludeCompanies: ["LawnStarter", "constructor-io"],
    });
    expect(exc.out).toHaveLength(26);
    expect(
      exc.out.some((r) =>
        ["lawnstarter", "constructor-io"].includes(r.companySlug ?? ""),
      ),
    ).toBe(false);

    const both = await run({
      companies: ["yipitdata", "roofr"],
      excludeCompanies: ["Roofr"],
    });
    expect(both.out.map((r) => r.companySlug)).toEqual([
      "yipitdata",
      "yipitdata",
      "yipitdata",
    ]);
  });

  it("logs searches where nothing matched, and doesn't remember filtered jobs", async () => {
    const logs: string[] = [];
    const seen = new Seen(undefined);
    const stats = await runJobs(
      normalizeInput({
        roles: ["data-analyst"],
        locations: ["remote"],
        keywords: ["no-such-keyword-anywhere"],
        onlyNew: true,
        maxPages: 1,
      }),
      { get, seen, emit: async () => true, log: (m) => logs.push(m) },
    );
    expect(stats).toMatchObject({ emitted: 0, filtered: 32 });
    expect(stats.searches[0]!.status).toBe("empty");
    expect(logs).toEqual([
      expect.stringMatching(/no jobs matched the filters/),
    ]);
    expect(seen.size).toBe(0);
  });

  it("stops when the charge limit is reached", async () => {
    let n = 0;
    const stats = await runJobs(
      normalizeInput({ roles: ["data-analyst"], locations: ["remote"] }),
      { get, emit: async () => ++n < 3 },
    );
    expect(n).toBe(3);
    expect(stats).toMatchObject({ emitted: 3, stopReason: "budget" });
  });

  it("fails a search that was redirected to another page", async () => {
    const logs: string[] = [];
    const redirect = async (_url: string) => ({
      url: "https://wellfound.com/location/san-francisco",
      html: fixture(NY),
    });
    await expect(
      runJobs(
        normalizeInput({ roles: ["nope"], locations: ["san-francisco"] }),
        {
          get: redirect,
          emit: async () => true,
          log: (m) => logs.push(m),
        },
      ),
    ).rejects.toThrow(
      /All searches failed: Wellfound has no listing page for role "nope" \(redirected to .*location\/san-francisco\)/,
    );
  });

  it("names the unknown slug in the error", async () => {
    const redirect = async (_url: string) => ({
      url: "https://wellfound.com/role/software-engineer",
      html: fixture(NY),
    });
    await expect(
      runJobs(
        normalizeInput({
          roles: ["software-engineer"],
          locations: ["atlantis"],
        }),
        { get: redirect, emit: async () => true },
      ),
    ).rejects.toThrow(/no listing page for location "atlantis"/);
    await expect(
      runJobs(normalizeInput({ roles: ["sales-ninja"] }), {
        get,
        emit: async () => true,
      }),
    ).rejects.toThrow(
      /no listing page for role "sales-ninja" \(HTTP 404\)\. Use slugs/,
    );
  });

  it("stops at a start page past the last page (redirected to page 1)", async () => {
    const out: JobResult[] = [];
    const logs: string[] = [];
    const stats = await runJobs(
      normalizeInput({
        startUrls: [
          "https://wellfound.com/role/l/software-engineer/san-francisco?page=99",
        ],
      }),
      {
        get: async () => ({
          url: "https://wellfound.com/role/l/software-engineer/san-francisco",
          html: fixture(SF),
        }),
        emit: async (r) => (out.push(r), true),
        log: (m) => logs.push(m),
      },
    );
    expect(out).toEqual([]);
    expect(stats.searches[0]!.status).toBe("empty");
    expect(logs[0]).toMatch(/page 99 is past the last page \(15\)/);
  });

  it("scrapes all remote jobs (/remote)", async () => {
    const html = fixture(REMOTE).replace(
      '\\"remote\\":true,\\"role\\":\\"data-analyst\\"',
      '\\"remote\\":true',
    );
    const urls: string[] = [];
    const out: JobResult[] = [];
    await runJobs(normalizeInput({ locations: ["remote"], maxPages: 1 }), {
      get: async (url) => (urls.push(url), { url, html }),
      emit: async (r) => (out.push(r), true),
    });
    expect(urls).toEqual(["https://wellfound.com/remote"]);
    expect(out.length).toBe(20);
    expect(out[0]).toMatchObject({
      searchRole: null,
      searchLocation: "remote",
    });
  });

  it("ends a run that was only blocked without failing it", async () => {
    const logs: string[] = [];
    const out: JobResult[] = [];
    const blockedGet = async (url: string) => {
      throw new BlockedError(403, "", url);
    };
    const stats = await runJobs(
      normalizeInput({
        startUrls: [
          "https://wellfound.com/role/r/designer",
          "https://wellfound.com/role/r/data-analyst",
        ],
      }),
      {
        get: blockedGet,
        emit: async (r) => (out.push(r), true),
        log: (m) => logs.push(m),
      },
    );
    expect(out).toEqual([]);
    expect(stats).toMatchObject({ emitted: 0, stopReason: "blocked" });
    expect(stats.searches.map((s) => s.status)).toEqual(["blocked", "blocked"]);
    expect(logs[0]).toMatch(/Wellfound blocked this request/);
  });

  it("treats a block page in a 200 response as a block", async () => {
    const stats = await runJobs(
      normalizeInput({ startUrls: ["https://wellfound.com/role/r/designer"] }),
      {
        get: async (url) => ({ url, html: "<title>Just a moment...</title>" }),
        emit: async () => true,
      },
    );
    expect(stats.stopReason).toBe("blocked");
  });

  it("still fails when a search fails for another reason and nothing was found", async () => {
    let n = 0;
    const mixed = async (url: string) => {
      if (n++ === 0)
        return { url: "https://wellfound.com/location/x", html: fixture(NY) };
      throw new BlockedError(403, "", url);
    };
    await expect(
      runJobs(
        normalizeInput({
          startUrls: [
            "https://wellfound.com/role/l/nope/x",
            "https://wellfound.com/role/r/data-analyst",
          ],
        }),
        { get: mixed, emit: async () => true },
      ),
    ).rejects.toThrow(/All searches failed: .*no listing page/);
  });

  it("keeps going when one search fails", async () => {
    const out: JobResult[] = [];
    const logs: string[] = [];
    const stats = await runJobs(
      normalizeInput({
        startUrls: [
          "https://wellfound.com/role/r/designer",
          "https://wellfound.com/role/r/data-analyst",
        ],
        maxPages: 1,
        maxJobs: 1000,
      }),
      { get, emit: async (r) => (out.push(r), true), log: (m) => logs.push(m) },
    );
    expect(out.length).toBe(32);
    expect(stats.searches.map((s) => s.status)).toEqual(["failed", "done"]);
    expect(logs[0]).toMatch(/HTTP 404/);
  });

  describe("companies mode", () => {
    const companiesRun = async (raw: RawInput, more = () => true) => {
      const jobs: JobResult[] = [];
      const out: CompanyResult[] = [];
      const stats = await runJobs(
        normalizeInput({ ...raw, outputMode: "companies" }),
        {
          get,
          emit: async (r) => (jobs.push(r), true),
          emitCompany: async (c) => (out.push(c), more()),
        },
      );
      expect(jobs).toEqual([]);
      return { out, stats };
    };

    it("emits one item per company, counting its matching jobs across pages", async () => {
      const raw: RawInput = {
        roles: ["software-engineer"],
        locations: ["san-francisco"],
        maxJobs: 1000,
      };
      const jobs: JobResult[] = [];
      await runJobs(normalizeInput(raw), {
        get,
        emit: async (r) => (jobs.push(r), true),
      });
      const { out, stats } = await companiesRun(raw);

      const byCompany = new Map<string, JobResult[]>();
      for (const j of jobs)
        byCompany.set(j.companyId, [...(byCompany.get(j.companyId) ?? []), j]);
      expect(out.map((c) => c.companyId)).toEqual([...byCompany.keys()]);
      expect(stats).toMatchObject({
        pages: 2,
        emitted: byCompany.size,
        matchedJobs: jobs.length,
        stopReason: "done",
      });
      for (const c of out) {
        const cj = byCompany.get(c.companyId)!;
        expect(c.matchingJobs).toBe(cj.length);
        expect(c.jobUrls).toEqual(cj.slice(0, 5).map((j) => j.jobUrl));
        expect(c.jobTitles.length).toBeGreaterThan(0);
        expect(c.jobTitles.length).toBeLessThanOrEqual(5);
        expect(c.companyName).toBe(cj[0]!.companyName);
        expect(c.companyUrl).toBe(cj[0]!.companyUrl);
        expect(c.companySize).toBe(cj[0]!.companySize);
        expect(c.companyStage).toBe(cj[0]!.companyStage);
        expect(c.companyBadges).toEqual(cj[0]!.companyBadges);
        expect(c.hasRemoteJobs).toBe(cj.some((j) => j.remote));
        expect(new Set(c.jobLocations)).toEqual(
          new Set(cj.flatMap((j) => j.locations)),
        );
        expect(c.searches).toEqual(["software-engineer @ san-francisco"]);
        expect(c).not.toHaveProperty("description");
      }
    });

    it("caps companies at maxJobs, finishing the current page", async () => {
      const { out, stats } = await companiesRun({
        roles: ["software-engineer"],
        locations: ["san-francisco"],
        maxJobs: 5,
      });
      expect(out).toHaveLength(5);
      expect(stats).toMatchObject({
        pages: 1,
        emitted: 5,
        stopReason: "maxJobs",
      });
      const page1 = parseListingPage(fixture(SF))!;
      for (const c of out)
        expect(c.matchingJobs).toBe(
          page1.jobs.filter((j) => String(j.startup.id) === c.companyId).length,
        );
    });

    it("applies job filters before grouping", async () => {
      const { out, stats } = await companiesRun({
        roles: ["software-engineer"],
        locations: ["san-francisco"],
        remoteOnly: true,
        maxPages: 1,
        maxJobs: 1000,
      });
      expect(out.length).toBeGreaterThan(0);
      expect(stats.filtered).toBeGreaterThan(0);
      for (const c of out) expect(c.hasRemoteJobs).toBe(true);
    });

    it("stops when the charge limit is reached", async () => {
      let n = 0;
      const { out, stats } = await companiesRun(
        { roles: ["data-analyst"], locations: ["remote"], maxJobs: 1000 },
        () => ++n < 2,
      );
      expect(out).toHaveLength(2);
      expect(stats).toMatchObject({ emitted: 2, stopReason: "budget" });
    });

    it("onlyNew: returns companies only for jobs not returned before", async () => {
      const seen = new Seen(undefined);
      const go = async () => {
        const out: CompanyResult[] = [];
        await runJobs(
          normalizeInput({
            roles: ["data-analyst"],
            locations: ["remote"],
            outputMode: "companies",
            maxJobs: 1000,
            onlyNew: true,
          }),
          {
            get,
            seen,
            emit: async () => true,
            emitCompany: async (c) => (out.push(c), true),
          },
        );
        return out;
      };
      expect((await go()).length).toBeGreaterThan(0);
      expect(await go()).toEqual([]);
    });

    it("emits and charges nothing when blocked", async () => {
      const out: CompanyResult[] = [];
      const stats = await runJobs(
        normalizeInput({
          startUrls: ["https://wellfound.com/role/r/designer"],
          outputMode: "companies",
        }),
        {
          get: async (url) => {
            throw new BlockedError(403, "", url);
          },
          emit: async () => true,
          emitCompany: async (c) => (out.push(c), true),
        },
      );
      expect(out).toEqual([]);
      expect(stats).toMatchObject({ emitted: 0, stopReason: "blocked" });
    });
  });
});

describe("http client", () => {
  const ok = (body: string) => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () => body,
  });
  const status = (s: number, body = "") => ({
    ok: false,
    status: s,
    headers: { get: () => null },
    text: async () => body,
  });

  it("classifies failures", () => {
    expect(classify(new HttpError(403, "", ""))).toBe("blocked");
    expect(classify(new HttpError(429, "", ""))).toBe("blocked");
    expect(classify(new HttpError(503, "", ""))).toBe("transient");
    expect(classify(new HttpError(404, "", ""))).toBe("fatal");
    expect(classify(new Error("ECONNRESET"))).toBe("transient");
  });

  it("parses Retry-After", () => {
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter("7")).toBe(7000);
    expect(parseRetryAfter("Thu, 01 Jan 1970 00:00:10 GMT", 4000)).toBe(6000);
    expect(parseRetryAfter("soon")).toBeNull();
  });

  it("retries blocks on the last route with backoff, then gives up", async () => {
    const delays: number[] = [];
    const fetch = vi.fn(async () => status(403)) as unknown as FetchLike;
    const client = new WellfoundClient({
      fetch,
      sleep: async (ms) => void delays.push(ms),
    });
    await expect(client.get("https://wellfound.com/x")).rejects.toThrow(
      BlockedError,
    );
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(delays).toHaveLength(2);
    expect(delays[0]).toBeGreaterThanOrEqual(7500);
    expect(delays[0]).toBeLessThanOrEqual(12_500);
    expect(delays[1]).toBeGreaterThanOrEqual(22_500);
    expect(delays[1]).toBeLessThanOrEqual(37_500);
    expect(client.blocks).toBe(3);
  });

  it("gets through when a block clears, honouring Retry-After", async () => {
    const delays: number[] = [];
    const responses = [
      () => ({
        ...status(429),
        headers: { get: (n: string) => (n === "retry-after" ? "3" : null) },
      }),
      () => ok("fine"),
    ];
    const fetch = vi.fn(async () =>
      responses.shift()!(),
    ) as unknown as FetchLike;
    const client = new WellfoundClient({
      fetch,
      sleep: async (ms) => void delays.push(ms),
    });
    expect((await client.get("https://wellfound.com/x")).html).toBe("fine");
    expect(delays).toEqual([3000]);
  });

  it("does not wait past the request deadline for a block", async () => {
    const fetch = vi.fn(async () => status(403)) as unknown as FetchLike;
    const client = new WellfoundClient({
      fetch,
      maxRequestMs: 5000,
      sleep: async () => {},
    });
    await expect(client.get("https://wellfound.com/x")).rejects.toThrow(
      BlockedError,
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("fails blocks and captchas without retrying when told to", async () => {
    for (const res of [
      status(403),
      status(429),
      ok("<title>Just a moment...</title>"),
      {
        ...status(403),
        headers: {
          get: (n: string) => (n === "cf-mitigated" ? "challenge" : null),
        },
      },
    ]) {
      const fetch = vi.fn(async () => res) as unknown as FetchLike;
      const client = new WellfoundClient({
        fetch,
        blockRetries: 0,
        sleep: async () => {},
      });
      const err = await client.get("https://wellfound.com/x").catch((e) => e);
      expect(err).toBeInstanceOf(BlockedError);
      expect(err.message).toMatch(
        /^Wellfound blocked this request \(Cloudflare\)/,
      );
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(client.blocks).toBe(1);
    }
  });

  it("retries 5xx and network errors", async () => {
    const responses: (() => unknown)[] = [
      () => status(503),
      () => {
        throw new Error("ECONNRESET");
      },
      () => ok("fine"),
    ];
    const fetch = vi.fn(async () =>
      responses.shift()!(),
    ) as unknown as FetchLike;
    const client = new WellfoundClient({ fetch, sleep: async () => {} });
    expect((await client.get("https://wellfound.com/x")).html).toBe("fine");
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(client.errors).toBe(2);
  });

  it("sends an honest User-Agent", async () => {
    const fetch = vi.fn(async () => ok("fine"));
    const client = new WellfoundClient({
      fetch: fetch as unknown as FetchLike,
    });
    await client.get("https://wellfound.com/x");
    const init = (fetch.mock.calls[0] as unknown[])[1] as {
      headers: Record<string, string>;
    };
    expect(init.headers["user-agent"]).toBe(USER_AGENT);
    expect(USER_AGENT).toBe(
      "Mozilla/5.0 (compatible; wellfound-jobs/0.1; +https://apify.com/cprussin/wellfound-jobs)",
    );
  });

  describe("routes", () => {
    const route = (name: string, ...responses: (() => unknown)[]) => ({
      name,
      fetch: vi.fn(async () => {
        const next = responses.length > 1 ? responses.shift()! : responses[0]!;
        return next();
      }) as unknown as FetchLike & ReturnType<typeof vi.fn>,
    });
    const blocked = () => status(403, "<title>Just a moment...</title>");
    const fine = () => ok("fine");
    const make = (...routes: ReturnType<typeof route>[]) => {
      const logs: string[] = [];
      const client = new WellfoundClient({
        routes,
        sleep: async () => {},
        log: (m) => logs.push(m),
      });
      return { client, logs };
    };

    it("falls back to the next route on a block and keeps using it", async () => {
      const proxy = route("proxy", blocked);
      const direct = route("direct", fine);
      const fresh = route("fresh", fine);
      const { client, logs } = make(proxy, direct, fresh);
      expect((await client.get("https://wellfound.com/a")).html).toBe("fine");
      expect((await client.get("https://wellfound.com/b")).html).toBe("fine");
      expect(proxy.fetch).toHaveBeenCalledTimes(1);
      expect(direct.fetch).toHaveBeenCalledTimes(2);
      expect(fresh.fetch).not.toHaveBeenCalled();
      expect(client.routeName).toBe("direct");
      expect(client.blocks).toBe(1);
      expect(client.blockedRequests).toBe(0);
      expect(logs.join("\n")).toMatch(/Blocked via proxy.*trying direct/);
    });

    it("falls back when the proxy cannot connect", async () => {
      const proxy = route("proxy", () => {
        throw new Error("Proxy responded with 590");
      });
      const direct = route("direct", fine);
      const client = new WellfoundClient({
        routes: [proxy, direct],
        sleep: async () => {},
        maxRetries: 1,
      });
      expect((await client.get("https://wellfound.com/a")).html).toBe("fine");
      // Retried once on the proxy, then direct.
      expect(proxy.fetch).toHaveBeenCalledTimes(2);
      expect(client.routeName).toBe("direct");
    });

    it("tries every route, retries the last, then fails fast", async () => {
      const routes = [
        route("proxy", blocked),
        route("direct", blocked),
        route("fresh", blocked),
      ];
      const { client } = make(...routes);
      const err = await client.get("https://wellfound.com/a").catch((e) => e);
      expect(err).toBeInstanceOf(BlockedError);
      expect(err.message).toMatch(
        /^Wellfound blocked this request \(Cloudflare\): HTTP 403 .* \(tried proxy, direct, fresh\)$/,
      );
      const calls = () => routes.map((r) => r.fetch.mock.calls.length);
      // Only the last route, with nowhere left to go, is retried (2x).
      expect(calls()).toEqual([1, 1, 3]);
      await expect(client.get("https://wellfound.com/b")).rejects.toThrow(
        BlockedError,
      );
      expect(calls()).toEqual([1, 1, 3]);
      expect(client.blocks).toBe(5);
      expect(client.blockedRequests).toBe(2);
    });

    it("does not switch routes on Wellfound's own errors", async () => {
      const proxy = route("proxy", () => status(404));
      const direct = route("direct", fine);
      const { client } = make(proxy, direct);
      await expect(client.get("https://wellfound.com/a")).rejects.toThrow(
        /HTTP 404/,
      );
      expect(direct.fetch).not.toHaveBeenCalled();
      expect(client.routeName).toBe("proxy");
    });
  });

  it("does not retry 404", async () => {
    const fetch = vi.fn(async () => status(404)) as unknown as FetchLike;
    const client = new WellfoundClient({ fetch, sleep: async () => {} });
    await expect(client.get("https://wellfound.com/x")).rejects.toThrow(
      /HTTP 404/,
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
