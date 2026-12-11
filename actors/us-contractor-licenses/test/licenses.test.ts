import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { ADAPTERS, STATE_CODES } from "../src/adapters/index.js";
import { parseCityStateZip } from "../src/adapters/texas.js";
import { buildWhere, type SearchFilters } from "../src/adapters/types.js";
import { InputError, normalizeInput } from "../src/input.js";
import { isoDate, zip, type LicenseRecord, type Row } from "../src/record.js";
import { runFeed } from "../src/run.js";
import {
  resourceUrl,
  SocrataClient,
  USER_AGENT,
  type FetchLike,
  type SoqlQuery,
} from "../src/socrata.js";

const fixture = (name: string): Row[] =>
  JSON.parse(
    readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"),
  ) as Row[];

const FIXTURES: Record<string, Row[]> = {
  "m8qx-ubtq": fixture("wa.json"),
  "g77e-6bhs": fixture("or.json"),
  "7358-krk7": fixture("tx.json"),
  "ngch-56tr": fixture("ct.json"),
};
const TODAY = "2026-11-01";
const none: SearchFilters = {
  activeOnly: false,
  licenseTypes: [],
  cities: [],
  zipCodes: [],
};

/** Fake Socrata: serves each dataset's fixture once (one short page). */
const fakeClient = (overrides: Record<string, () => Row[]> = {}) => {
  const query = vi.fn(async (_d: string, id: string, q: SoqlQuery) => {
    if (overrides[id]) return overrides[id]();
    if (q.offset) return [];
    return structuredClone(FIXTURES[id] ?? []);
  });
  return { query };
};

const collect = async (
  raw: Parameters<typeof normalizeInput>[0],
  client = fakeClient(),
) => {
  const items: LicenseRecord[] = [];
  const stats = await runFeed(normalizeInput(raw), {
    client,
    today: TODAY,
    emit: async (i) => {
      items.push(i);
      return true;
    },
  });
  return { items, stats, client };
};

describe("input", () => {
  it("applies defaults", () => {
    const i = normalizeInput({});
    expect(i.states).toEqual([...STATE_CODES]);
    expect(i.activeOnly).toBe(true);
    expect(i.maxItems).toBe(100);
    expect(i.includeRaw).toBe(false);
    expect(i.issuedAfter).toBeUndefined();
  });

  it("normalizes and validates", () => {
    const i = normalizeInput({
      states: ["wa", "ct"],
      licenseStatus: "all",
      licenseTypes: [" electrical "],
      cities: ["Seattle"],
      issuedAfter: "2026-10-01",
    });
    expect(i.states).toEqual(["WA", "CT"]);
    expect(i.activeOnly).toBe(false);
    expect(i.licenseTypes).toEqual(["ELECTRICAL"]);
    expect(i.cities).toEqual(["SEATTLE"]);
    expect(i.issuedAfter).toBe("2026-10-01");
    expect(() => normalizeInput({ states: ["CA"] })).toThrow(InputError);
    expect(() => normalizeInput({ licenseStatus: "expired" })).toThrow(
      InputError,
    );
    expect(() => normalizeInput({ zipCodes: ["98A"] })).toThrow(InputError);
    expect(() => normalizeInput({ issuedAfter: "10/01/2026" })).toThrow(
      InputError,
    );
    expect(() => normalizeInput({ maxItems: 0 })).toThrow(InputError);
  });
});

describe("helpers", () => {
  it("parses dates, ZIPs and TX city lines", () => {
    expect(isoDate("2026-10-30T00:00:00.000")).toBe("2026-10-30");
    expect(isoDate("5/8/2026")).toBe("2026-05-08");
    expect(isoDate("n/a")).toBeNull();
    expect(zip("064171661")).toBe("06417-1661");
    expect(zip("97071")).toBe("97071");
    expect(parseCityStateZip("SAN ANTONIO TX 78201-1234")).toEqual({
      city: "SAN ANTONIO",
      state: "TX",
      zip: "78201-1234",
    });
  });

  it("builds SODA resource URLs only", () => {
    const url = resourceUrl("data.wa.gov", "m8qx-ubtq", {
      where: "statuscode = 'A'",
      limit: 5,
    });
    expect(url).toBe(
      "https://data.wa.gov/resource/m8qx-ubtq.json?%24where=statuscode+%3D+%27A%27&%24limit=5",
    );
  });
});

describe("where clauses", () => {
  it("applies filters server-side", () => {
    const w = buildWhere(
      ADAPTERS.WA,
      {
        activeOnly: true,
        licenseTypes: ["plumb"],
        cities: ["SEATTLE"],
        zipCodes: ["981"],
        issuedAfter: "2026-10-01",
      },
      TODAY,
    );
    expect(w).toBe(
      "licenseeffectivedate >= '2026-10-01T00:00:00' AND statuscode = 'A'" +
        " AND (upper(contractorlicensetypecodedesc) like '%PLUMB%' OR upper(specialtycode1desc) like '%PLUMB%' OR upper(specialtycode2desc) like '%PLUMB%')" +
        " AND upper(city) = 'SEATTLE' AND zip like '981%'",
    );
  });

  it("uses year pre-filters for text dates", () => {
    expect(
      buildWhere(ADAPTERS.OR, { ...none, issuedAfter: "2025-06-01" }, TODAY),
    ).toBe(
      "(orig_regis_date like '%/2025' OR orig_regis_date like '%/2026' OR orig_regis_date like '%/2027')",
    );
    expect(
      buildWhere(ADAPTERS.TX, { ...none, activeOnly: true }, TODAY),
    ).toMatch(
      /^\(license_type like '%Contractor%'\) AND \(license_expiration_date_mmddccyy like '%\/2026' OR /,
    );
  });

  it("escapes quotes and skips unsupported issuedAfter", () => {
    expect(
      buildWhere(ADAPTERS.CT, { ...none, cities: ["O'HARA"] }, TODAY),
    ).toContain("upper(city) = 'O''HARA'");
    expect(
      buildWhere(ADAPTERS.TX, { ...none, issuedAfter: "2026-01-01" }, TODAY),
    ).toBeNull();
  });
});

describe("adapters", () => {
  it("maps Washington", async () => {
    const { items } = await collect({ states: ["WA"] });
    expect(items).toHaveLength(4);
    expect(items[1]).toEqual({
      state: "WA",
      businessName: "ANDALUSIAN FENCE & LNDSCPN LLC",
      licenseNumber: "ANDALFL748PT",
      licenseType: "CONSTRUCTION CONTRACTOR",
      licenseTypeCode: "CC",
      specialty: "GENERAL",
      status: "ACTIVE",
      active: true,
      issueDate: "2026-10-30",
      expirationDate: "2028-10-30",
      address: "15316 77TH AVE NE",
      city: "ARLINGTON",
      addressState: "WA",
      zip: "98223",
      county: null,
      phone: "2067391615",
      principalName: "GUZMAN MONTES, OSCAR SAUL",
      bondCompany: null,
      bondAmount: null,
      insuranceCompany: null,
      insuranceAmount: null,
      sourceDataset:
        "data.wa.gov/m8qx-ubtq (L&I Contractor License Data - General)",
      sourceUrl:
        "https://data.wa.gov/resource/m8qx-ubtq.json?%24where=contractorlicensenumber+%3D+%27ANDALFL748PT%27",
    });
  });

  it("maps Oregon with bond and insurance", async () => {
    const { items } = await collect({ states: ["OR"] });
    expect(items).toHaveLength(6);
    const [first] = items;
    expect(first).toMatchObject({
      state: "OR",
      businessName: "CARPET ZONE INC",
      licenseNumber: "126902",
      licenseType: "Commercial Specialty Contractor Level 2",
      licenseTypeCode: "CSC2",
      active: true,
      issueDate: "1997-12-31",
      expirationDate: "2027-12-31",
      county: "Marion",
      principalName: "PEDRO AGUILAR AGUILAR",
      bondCompany: "WESTERN SURETY COMPANY",
      bondAmount: 25000,
      insuranceCompany: "SAFECO INSURANCE CO OF OR",
      insuranceAmount: 1000000,
    });
    expect(first!.sourceUrl).toContain("license_type+%3D+%27CSC2%27");
    // Same license, second endorsement: kept as its own record.
    expect(items[1]).toMatchObject({
      licenseNumber: "126902",
      bondAmount: 20000,
    });
  });

  it("maps Texas and derives status from expiration", async () => {
    const { items } = await collect({ states: ["TX"], licenseStatus: "all" });
    expect(items[0]).toMatchObject({
      state: "TX",
      businessName: "OBY'S APPLIANCE INSTALLATION, INC",
      licenseNumber: "100",
      licenseType: "Appliance Installation Contractor",
      licenseTypeCode: "RAIC",
      status: "ACTIVE",
      active: true,
      issueDate: null,
      expirationDate: "2027-02-28",
      address: "8705 DAWNRIDGE CIRCLE",
      city: "AUSTIN",
      addressState: "TX",
      zip: "78757",
      county: "TRAVIS",
      phone: "5124540550",
    });
    expect(items[0]!.sourceUrl).toContain("license_number+%3D+%27100%27");
  });

  it("maps Connecticut", async () => {
    const { items } = await collect({ states: ["CT"] });
    expect(items[0]).toMatchObject({
      state: "CT",
      businessName: "CLIFFORD ALCANTARA",
      licenseNumber: "ELC.0212591-E1",
      licenseType: "ELECTRICAL UNLIMITED CONTRACTOR",
      licenseTypeCode: "ELC",
      specialty: "E1",
      status: "APPROVED",
      active: true,
      issueDate: "2026-10-30",
      zip: "06704-1616",
      principalName: "CLIFFORD ALCANTARA",
    });
  });

  it("adds the raw row only on request", async () => {
    const off = await collect({ states: ["CT"], maxItems: 1 });
    expect(off.items[0]).not.toHaveProperty("raw");
    const on = await collect({ states: ["CT"], maxItems: 1, includeRaw: true });
    expect(on.items[0]!.raw).toMatchObject({ credentialid: "2957195" });
  });
});

describe("runFeed", () => {
  it("interleaves states and stops at maxItems", async () => {
    const { items, stats } = await collect({ maxItems: 5 });
    expect(items.map((i) => i.state)).toEqual(["WA", "OR", "TX", "CT", "WA"]);
    expect(stats.stopReason).toBe("maxItems");
  });

  it("sends filters to Socrata and pages with stable order", async () => {
    const { client } = await collect({
      states: ["WA"],
      cities: ["Arlington"],
      maxItems: 50,
    });
    const [, , q] = client.query.mock.calls[0]!;
    expect(q).toMatchObject({
      order: "licenseeffectivedate DESC, :id",
      limit: 100,
      offset: 0,
    });
    expect(q.where).toContain("upper(city) = 'ARLINGTON'");
  });

  it("issuedAfter: skips TX and filters OR exactly client-side", async () => {
    const { items, stats } = await collect({
      states: ["OR", "TX"],
      issuedAfter: "2026-06-01",
    });
    expect(stats.states.TX!.status).toBe("skipped");
    expect(items.map((i) => i.issueDate)).toEqual(["2026-10-06", "2026-09-22"]);
    expect(stats.states.OR!.skippedFilter).toBe(4);
  });

  it("drops expired TX licenses when active only", async () => {
    const expired = { ...FIXTURES["7358-krk7"]![0]! };
    expired.license_expiration_date_mmddccyy = "01/03/2026";
    const { items } = await collect(
      { states: ["TX"] },
      fakeClient({ "7358-krk7": () => [expired] }),
    );
    expect(items).toEqual([]);
  });

  it("stops when the charge limit is reached", async () => {
    let n = 0;
    const stats = await runFeed(normalizeInput({}), {
      client: fakeClient(),
      today: TODAY,
      emit: async () => ++n < 3,
    });
    expect(n).toBe(3);
    expect(stats.stopReason).toBe("budget");
  });

  it("survives one failing state, fails when all fail", async () => {
    const boom = () => {
      throw new Error("down");
    };
    const { items, stats } = await collect(
      { states: ["WA", "CT"] },
      fakeClient({ "m8qx-ubtq": boom }),
    );
    expect(stats.states.WA!.status).toBe("failed");
    expect(items.every((i) => i.state === "CT")).toBe(true);
    await expect(
      collect({ states: ["WA"] }, fakeClient({ "m8qx-ubtq": boom })),
    ).rejects.toThrow(/All states failed/);
  });
});

describe("SocrataClient", () => {
  const response = (status: number, body: unknown) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => JSON.stringify(body),
  });

  it("sends an honest UA and keeps >= 1 s between requests per host", async () => {
    let t = 0;
    const sleeps: number[] = [];
    const fetch = vi.fn<FetchLike>(async () => response(200, []));
    const c = new SocrataClient({
      fetch,
      now: () => t,
      sleep: async (ms) => {
        sleeps.push(ms);
        t += ms;
      },
    });
    await c.query("data.wa.gov", "m8qx-ubtq", {});
    await c.query("data.ct.gov", "ngch-56tr", {});
    t += 200;
    await c.query("data.wa.gov", "m8qx-ubtq", {});
    expect(sleeps).toEqual([900]);
    expect(fetch.mock.calls[0]![1]!.headers!["user-agent"]).toBe(USER_AGENT);
    expect(fetch.mock.calls[0]![0]).toMatch(/\/resource\/m8qx-ubtq\.json$/);
  });

  it("retries 429 and throws on 400", async () => {
    const fetch = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(response(429, {}))
      .mockResolvedValueOnce(response(200, [{ a: 1 }]))
      .mockResolvedValueOnce(response(400, { message: "bad" }));
    const c = new SocrataClient({ fetch, sleep: async () => {} });
    expect(await c.query("data.ct.gov", "x", {})).toEqual([{ a: 1 }]);
    await expect(c.query("data.ct.gov", "x", {})).rejects.toThrow(/HTTP 400/);
  });
});
