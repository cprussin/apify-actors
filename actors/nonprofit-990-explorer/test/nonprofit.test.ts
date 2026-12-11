import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { InputError, normalizeInput } from "../src/input.js";
import {
  HttpError,
  isUnknown,
  organizationUrl,
  ProPublicaClient,
  searchRecord,
  searchUrl,
  toFiling,
  toRecord,
  type FetchLike,
  type OrganizationResponse,
  type SearchResponse,
} from "../src/propublica.js";
import { matchesRevenue, runSearch, type RunDeps } from "../src/run.js";

const json = <T>(name: string): T =>
  JSON.parse(
    readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"),
  ) as T;
const search = json<SearchResponse>("search.json");
const yolo = json<OrganizationResponse>("org-237111782.json");
const gates = json<OrganizationResponse>("org-562618866.json");

describe("urls", () => {
  it("builds API URLs under /nonprofits/api/v2/", () => {
    expect(
      searchUrl({
        query: "food bank",
        state: "CA",
        nteeGroup: "5",
        subsection: 3,
        page: 2,
      }),
    ).toBe(
      "https://projects.propublica.org/nonprofits/api/v2/search.json?q=food+bank&state%5Bid%5D=CA&ntee%5Bid%5D=5&c_code%5Bid%5D=3&page=2",
    );
    expect(organizationUrl("530196605")).toBe(
      "https://projects.propublica.org/nonprofits/api/v2/organizations/530196605.json",
    );
  });
});

describe("records", () => {
  it("maps a 990 filer with history newest first", () => {
    const r = toRecord(yolo, 3);
    expect(r).toMatchObject({
      ein: "237111782",
      einFormatted: "23-7111782",
      name: "Yolo Food Bank",
      address: "233 HARTER AVE",
      city: "Woodland",
      state: "CA",
      zip: "95776-5917",
      nteeCode: "K31Z",
      nteeCategory: "Food, Agriculture & Nutrition",
      subsectionCode: 3,
      taxExemptStatus: "501(c)(3)",
      deductibleDonations: true,
      rulingDate: "1971-05-01",
      revenueAmount: 20328084,
      profileUrl:
        "https://projects.propublica.org/nonprofits/organizations/237111782",
    });
    expect(r.filings).toHaveLength(3);
    expect(r.filings.map((f) => f.taxPeriod)).toEqual([
      "2023-06",
      "2022-06",
      "2021-06",
    ]);
    expect(r.latestFiling).toEqual(r.filings[0]);
    expect(r.latestFiling).toMatchObject({
      taxYear: 2023,
      formType: "990",
      totalRevenue: 23338085,
      totalExpenses: 23350748,
      totalAssets: 19376488,
      totalLiabilities: 8588506,
      netAssets: 10787982,
      contributions: 22785337,
      officerCompensation: 103333,
    });
    expect(r.otherFilingYears).toContain(2024);
    expect(r.otherFilingYears).not.toContain(2023);
  });

  it("maps a 990-PF private foundation", () => {
    const f = toRecord(gates, 1).latestFiling!;
    expect(f).toMatchObject({
      formType: "990PF",
      totalRevenue: 7810137842,
      totalExpenses: 8837147189,
      contributions: 7797470287,
      officerCompensation: 13590793,
      netAssets: 70420596215,
    });
  });

  it("derives net assets and form names", () => {
    expect(
      toFiling({
        tax_prd: 202412,
        formtype: 1,
        totassetsend: 10,
        totliabend: 4,
      }),
    ).toMatchObject({ formType: "990EZ", netAssets: 6, taxPeriod: "2024-12" });
  });

  it("maps a search hit without financials", () => {
    const r = searchRecord(search.organizations![0]!);
    expect(r).toMatchObject({
      ein: "237111782",
      name: "Yolo Food Bank",
      city: "Woodland",
      taxExemptStatus: "501(c)(3)",
      latestFiling: null,
      filings: [],
    });
  });

  it("detects the placeholder for unknown EINs", () => {
    expect(
      isUnknown({
        organization: {
          ein: 999999999,
          name: "Unknown Organization",
          city: null,
        },
        filings_with_data: [],
        filings_without_data: [],
      }),
    ).toBe(true);
    expect(isUnknown(yolo)).toBe(false);
  });
});

describe("input", () => {
  it("normalizes EINs and filters", () => {
    expect(
      normalizeInput({
        eins: ["53-0196605", " 530196605", "1234"],
        state: "ca",
        subsection: "3",
      }),
    ).toMatchObject({
      eins: ["530196605", "000001234"],
      state: "CA",
      subsection: 3,
      includeFinancials: true,
      maxFilings: 5,
      maxResults: 50,
    });
  });

  it("rejects bad input", () => {
    expect(() => normalizeInput({})).toThrow(InputError);
    expect(() => normalizeInput({ eins: ["abc"] })).toThrow(InputError);
    expect(() => normalizeInput({ query: "x", state: "California" })).toThrow(
      InputError,
    );
    expect(() => normalizeInput({ query: "x", nteeCategory: "11" })).toThrow(
      InputError,
    );
    expect(() => normalizeInput({ query: "x", subsection: 1 })).toThrow(
      InputError,
    );
    expect(() =>
      normalizeInput({ query: "x", includeFinancials: false, minRevenue: 1 }),
    ).toThrow(InputError);
  });
});

function fakeClient(pages = 3) {
  const calls: string[] = [];
  const client: RunDeps["client"] = {
    async search(p) {
      calls.push(`search ${p.page}`);
      if (p.page >= pages) return { organizations: [] };
      return {
        ...search,
        num_pages: pages,
        organizations: search.organizations!.map((o) => ({
          ...o,
          ein: o.ein + p.page * 1000,
        })),
      };
    },
    async organization(ein) {
      calls.push(`org ${ein}`);
      if (ein === "000000001") return null;
      if (ein === "000000002") throw new HttpError(500, "boom", "x");
      const base = ein === "562618866" ? gates : yolo;
      return {
        ...base,
        organization: { ...base.organization!, ein: Number(ein) },
      };
    },
  };
  return { client, calls };
}

describe("runSearch", () => {
  it("looks up EINs, skipping unknown and failed ones", async () => {
    const { client } = fakeClient();
    const out: string[] = [];
    const stats = await runSearch(
      normalizeInput({ eins: ["562618866", "1", "2", "237111782"] }),
      { client, emit: async (r) => (out.push(r.ein), true) },
    );
    expect(out).toEqual(["562618866", "237111782"]);
    expect(stats).toMatchObject({ notFound: 1, failed: 1, emitted: 2 });
  });

  it("pages through search and fetches details up to maxResults", async () => {
    const { client, calls } = fakeClient();
    const out: string[] = [];
    const stats = await runSearch(
      normalizeInput({ query: "food bank", maxResults: 30 }),
      { client, emit: async (r) => (out.push(r.ein), true) },
    );
    expect(out).toHaveLength(30);
    expect(new Set(out).size).toBe(30);
    expect(calls.filter((c) => c.startsWith("search"))).toEqual([
      "search 0",
      "search 1",
    ]);
    expect(calls.filter((c) => c.startsWith("org"))).toHaveLength(30);
    expect(stats).toMatchObject({ totalResults: 66, stopReason: "maxResults" });
  });

  it("lists without financials using no detail requests", async () => {
    const { client, calls } = fakeClient(2);
    const out: unknown[] = [];
    const stats = await runSearch(
      normalizeInput({
        state: "CA",
        includeFinancials: false,
        maxResults: 100,
      }),
      { client, emit: async (r) => (out.push(r), true) },
    );
    expect(out).toHaveLength(50);
    expect(calls.some((c) => c.startsWith("org"))).toBe(false);
    expect(stats.stopReason).toBe("exhausted");
  });

  it("filters on latest revenue without charging", async () => {
    const input = normalizeInput({ query: "x", minRevenue: 1e9 });
    expect(matchesRevenue(toRecord(yolo, 1), input)).toBe(false);
    expect(matchesRevenue(toRecord(gates, 1), input)).toBe(true);
    const { client } = fakeClient(1);
    const out: unknown[] = [];
    const stats = await runSearch(input, {
      client,
      emit: async (r) => (out.push(r), true),
    });
    expect(out).toHaveLength(0);
    expect(stats.skippedFilter).toBe(25);
  });

  it("stops when the budget runs out", async () => {
    const { client } = fakeClient();
    const stats = await runSearch(normalizeInput({ query: "x" }), {
      client,
      emit: async () => false,
    });
    expect(stats).toMatchObject({ emitted: 1, stopReason: "budget" });
  });
});

describe("ProPublicaClient", () => {
  const res = (status: number, body = "") => ({
    ok: status < 300,
    status,
    headers: { get: () => null },
    text: async () => body,
  });

  it("sends the declared User-Agent, retries 5xx, maps 404 and out-of-range", async () => {
    const agents: string[] = [];
    let n = 0;
    const fetch: FetchLike = async (url, init) => {
      agents.push(init.headers["user-agent"]!);
      if (url.includes("organizations")) return res(404);
      n += 1;
      if (n === 1) return res(503);
      return res(200, '{"error":"Pagination out of range"}');
    };
    const c = new ProPublicaClient({
      fetch,
      sleep: async () => {},
      minIntervalMs: 0,
    });
    expect(await c.search({ query: "x", page: 999 })).toEqual({
      organizations: [],
    });
    expect(await c.organization("123456789")).toBeNull();
    expect(agents[0]).toMatch(/^nonprofit-990-explorer\/0\.1 \(/);
    expect(n).toBe(2);
  });
});
