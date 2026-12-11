import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  companyFactsUrl,
  DEFAULT_USER_AGENT,
  frameUrl,
  HttpError,
  parseTickers,
  SecClient,
  type CompanyFacts,
  type Fact,
  type FetchLike,
  type Frame,
  type TickerEntry,
} from "../src/edgar.js";
import {
  buildPeriods,
  companyRecords,
  Resolver,
  type PeriodRecord,
} from "../src/facts.js";
import { InputError, normalizeInput } from "../src/input.js";
import {
  METRIC_BY_KEY,
  OUTPUT_METRICS,
  SCREENER_METRICS,
} from "../src/metrics.js";
import {
  normalizeName,
  resolveCompanies,
  runCompanies,
  runScreener,
  type Client,
} from "../src/run.js";
import {
  framePeriod,
  parseLoc,
  screenFrames,
  screenMetric,
} from "../src/screener.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const aapl = JSON.parse(fixture("companyfacts-aapl.json")) as CompanyFacts;
const frame = JSON.parse(fixture("frames-revenues-cy2024.json")) as Frame;
const APPLE = { cik: "320193", ticker: "AAPL", companyName: "Apple Inc." };
const ALL = {
  periodTypes: ["annual", "quarterly", "ttm"] as const,
  fromYear: null,
  toYear: null,
};
const aaplRecords = () =>
  companyRecords(aapl, APPLE, { ...ALL, periodTypes: [...ALL.periodTypes] });
const find = (
  rs: PeriodRecord[],
  type: string,
  fy: number,
  fp: string,
): PeriodRecord => {
  const r = rs.find(
    (r) =>
      r.periodType === type && r.fiscalYear === fy && r.fiscalPeriod === fp,
  );
  if (!r) throw new Error(`no ${type} ${fy} ${fp}`);
  return r;
};

/** Minimal companyfacts for synthetic cases. */
const facts = (
  tags: Record<string, Partial<Fact>[]>,
  unit = "USD",
): CompanyFacts => ({
  cik: 1,
  entityName: "Test Co",
  facts: {
    "us-gaap": Object.fromEntries(
      Object.entries(tags).map(([tag, fs]) => [
        tag,
        {
          units: {
            [unit]: fs.map((f) => ({
              val: 0,
              form: "10-K",
              filed: "2025-02-01",
              accn: "0000000001-25-000001",
              fy: 2024,
              fp: "FY",
              end: "2024-12-31",
              ...f,
            })),
          },
        },
      ]),
    ),
  },
});
const TENK = {
  accn: "0000000001-25-000001",
  form: "10-K",
  filed: "2025-02-01",
  fy: 2024,
  fp: "FY",
};
const q = (n: 1 | 2 | 3) => ({
  accn: `0000000001-24-00000${n}`,
  form: "10-Q",
  filed: `2024-0${n * 3 + 1}-30`,
  fy: 2024,
  fp: `Q${n}`,
});
const QEND = { 1: "2024-03-31", 2: "2024-06-30", 3: "2024-09-30" } as const;

describe("edgar client", () => {
  it("builds companyfacts and frames URLs", () => {
    expect(companyFactsUrl("320193")).toBe(
      "https://data.sec.gov/api/xbrl/companyfacts/CIK0000320193.json",
    );
    expect(
      frameUrl("us-gaap", "EarningsPerShareDiluted", "USD/shares", "CY2024"),
    ).toBe(
      "https://data.sec.gov/api/xbrl/frames/us-gaap/EarningsPerShareDiluted/USD-per-shares/CY2024.json",
    );
  });

  it("parses company_tickers.json in file order", () => {
    const t = parseTickers(
      JSON.stringify({
        0: { cik_str: 320193, ticker: "AAPL", title: "Apple Inc." },
        1: {
          cik_str: 1067983,
          ticker: "brk-b",
          title: "BERKSHIRE HATHAWAY INC",
        },
        2: { ticker: "BAD" },
      }),
    );
    expect(t).toEqual([
      { cik: "320193", ticker: "AAPL", title: "Apple Inc." },
      { cik: "1067983", ticker: "BRK-B", title: "BERKSHIRE HATHAWAY INC" },
    ]);
  });

  it("sends the declared User-Agent, retries 503 and maps 404 frames to null", async () => {
    const calls: { url: string; ua: string }[] = [];
    const responses = [503, 200, 404];
    const fetch: FetchLike = async (url, init) => {
      calls.push({ url, ua: init.headers["user-agent"]! });
      const status = responses.shift()!;
      return {
        ok: status === 200,
        status,
        headers: { get: () => null },
        text: async () => (status === 200 ? JSON.stringify(frame) : "nope"),
      };
    };
    const client = new SecClient({
      fetch,
      sleep: async () => {},
      now: () => 0,
    });
    expect(
      (await client.frame("us-gaap", "Revenues", "USD", "CY2024"))?.ccp,
    ).toBe("CY2024");
    expect(await client.frame("us-gaap", "Nope", "USD", "CY2024")).toBeNull();
    expect(calls).toHaveLength(3);
    expect(calls[0]!.ua).toBe(DEFAULT_USER_AGENT);
    expect(DEFAULT_USER_AGENT).not.toMatch(/@/);
    const custom = new SecClient({
      fetch: async (_u, init) => {
        expect(init.headers["user-agent"]).toBe("Acme admin");
        return {
          ok: false,
          status: 403,
          headers: { get: () => null },
          text: async () => "",
        };
      },
      userAgent: "Acme admin",
    });
    await expect(custom.companyFacts("1")).rejects.toBeInstanceOf(HttpError);
  });
});

describe("periods", () => {
  it("finds fiscal years and quarters (Q4 from the 10-K)", () => {
    const ps = buildPeriods(aapl);
    const fy26 = ps.filter((p) => p.fiscalYear === 2026);
    expect(
      fy26.map((p) => `${p.type}:${p.fiscalPeriod}:${p.start}:${p.end}`),
    ).toEqual([
      "quarterly:Q1:2025-09-28:2025-12-27",
      "quarterly:Q2:2025-12-28:2026-03-28",
      "quarterly:Q3:2026-03-29:2026-06-27",
      "annual:FY:2025-09-28:2026-09-26",
      "quarterly:Q4:2026-06-28:2026-09-26",
    ]);
    const q4 = fy26.at(-1)!;
    expect(q4.report.form).toBe("10-K");
    expect(q4.report.accn).toBe("0000320193-26-000026");
  });
});

describe("company records", () => {
  const rs = aaplRecords();

  it("returns annual figures with traceable sources", () => {
    const fy = find(rs, "annual", 2026, "FY");
    expect(fy).toMatchObject({
      recordType: "company-period",
      cik: "320193",
      ticker: "AAPL",
      periodStart: "2025-09-28",
      periodEnd: "2026-09-26",
      form: "10-K",
      accessionNumber: "0000320193-26-000026",
      filed: "2026-11-03",
      revenue: 478834000000,
      netIncome: 132175000000,
      epsDiluted: 8.98,
      operatingCashFlow: 145097000000,
      totalAssets: 404548000000,
    });
    expect(fy.sources.revenue).toEqual({
      tag: "RevenueFromContractWithCustomerExcludingAssessedTax",
      accn: "0000320193-26-000026",
      form: "10-K",
      filed: "2026-11-03",
      method: "reported",
      accns: ["0000320193-26-000026"],
    });
    for (const k of OUTPUT_METRICS) expect(fy).toHaveProperty(k);
    expect(Object.keys(fy).at(-1)).toBe("sources");
  });

  it("derives Q4 as FY minus 9-month YTD", () => {
    const q4 = find(rs, "quarterly", 2026, "Q4");
    expect(q4.revenue).toBe(478834000000 - 364357000000);
    expect(q4.sources.revenue).toMatchObject({
      method: "ytd-difference",
      accn: "0000320193-26-000026",
      accns: ["0000320193-26-000020", "0000320193-26-000026"],
    });
    // Per-share Q4 is FY minus Q1-Q3 (approximate).
    expect(q4.epsDiluted).toBe(2.11);
    expect(q4.sources.epsDiluted!.method).toBe("approximate");
    // Weighted shares are never derived.
    expect(q4.weightedSharesDiluted).toBeNull();
  });

  it("derives quarterly cash flow from YTD statements", () => {
    const q2 = find(rs, "quarterly", 2026, "Q2");
    expect(q2.operatingCashFlow).toBe(82627000000 - 53925000000);
    expect(q2.sources.operatingCashFlow!.method).toBe("ytd-difference");
    expect(q2.freeCashFlow).toBe(
      (q2.operatingCashFlow as number) - (q2.capitalExpenditures as number),
    );
    expect(q2.sources.freeCashFlow!.method).toBe("computed");
  });

  it("sums four quarters for TTM, and TTM at year end equals FY", () => {
    const ttm = find(rs, "ttm", 2026, "TTM");
    // Two TTM rows in FY2026 with four contiguous quarters; take Q3's.
    const q3ttm = rs.find(
      (r) => r.periodType === "ttm" && r.periodEnd === "2026-06-27",
    )!;
    expect(q3ttm.periodStart).toBe("2025-06-29");
    // FY2025 Q4 (derived) + FY2026 Q1, Q2, Q3.
    expect(q3ttm.revenue).toBe(
      102466000000 + 143756000000 + 111184000000 + 109417000000,
    );
    expect(q3ttm.sources.revenue!.method).toBe("ttm-sum");
    expect(q3ttm.sources.revenue!.accns.length).toBeGreaterThan(2);
    const fy = find(rs, "annual", 2026, "FY");
    expect(ttm.periodEnd).toBe("2026-09-26");
    expect(ttm.revenue).toBe(fy.revenue);
    expect(ttm.sources.revenue!.method).toBe("reported");
    // Instants are the balance sheet at the quarter end.
    expect(q3ttm.totalAssets).toBe(
      find(rs, "quarterly", 2026, "Q3").totalAssets,
    );
  });

  it("skips TTM without four contiguous quarters", () => {
    expect(
      rs.some((r) => r.periodType === "ttm" && r.periodEnd === "2025-12-27"),
    ).toBe(false);
  });

  it("computes total debt and liabilities fallbacks", () => {
    const fy = find(rs, "annual", 2026, "FY");
    expect(fy.shortTermDebt).toBe(11903000000);
    expect(fy.sources.shortTermDebt!.tag).toBe(
      "LongTermDebtCurrent + CommercialPaper",
    );
    expect(fy.totalDebt).toBe(11903000000 + 68208000000);
    expect(fy.sharesOutstanding).toBe(14532259000);
  });

  it("filters by period type and fiscal year, newest first", () => {
    const only = companyRecords(aapl, APPLE, {
      periodTypes: ["quarterly"],
      fromYear: 2026,
      toYear: 2026,
    });
    expect(only.map((r) => r.fiscalPeriod)).toEqual(["Q4", "Q3", "Q2", "Q1"]);
    const annual = companyRecords(aapl, APPLE, {
      periodTypes: ["annual"],
      fromYear: null,
      toYear: 2025,
    });
    expect(annual.map((r) => r.fiscalYear)).toEqual([2025]);
  });
});

describe("tag fallback", () => {
  const cf = facts({
    Revenues: [{ start: "2024-01-01", val: 1000 }],
    SalesRevenueNet: [{ start: "2024-01-01", val: 999 }],
    RevenueFromContractWithCustomerExcludingAssessedTax: [
      // Prior-year comparative in the FY2024 10-K.
      { start: "2023-01-01", end: "2023-12-31", val: 700 },
    ],
    NetIncomeLoss: [
      { start: "2024-01-01", val: 100 },
      // Restated comparative; the FY2023 10-K value (90) was filed first.
      { start: "2023-01-01", end: "2023-12-31", val: 95 },
    ],
    Assets: [{ val: 5000 }],
  });
  // A 2023 10-K so FY2023 is a period of its own.
  cf.facts!["us-gaap"]!.Assets!.units!.USD!.push({
    end: "2023-12-31",
    val: 4000,
    accn: "0000000001-24-000009",
    form: "10-K",
    filed: "2024-02-01",
    fy: 2023,
    fp: "FY",
  });
  cf.facts!["us-gaap"]!.NetIncomeLoss!.units!.USD!.push({
    start: "2023-01-01",
    end: "2023-12-31",
    val: 90,
    accn: "0000000001-24-000009",
    form: "10-K",
    filed: "2024-02-01",
    fy: 2023,
    fp: "FY",
  });

  it("uses the first tag that has a value for the period", () => {
    const r = new Resolver(cf);
    const rev = METRIC_BY_KEY.get("revenue")!;
    const [fy23, fy24] = r.periods.filter((p) => p.type === "annual");
    expect(r.resolve(rev, fy24!, "annual")).toMatchObject({
      val: 1000,
      tag: "Revenues",
    });
    // Revenues is missing for 2023: next synonym in priority order.
    expect(r.resolve(rev, fy23!, "annual")).toMatchObject({
      val: 700,
      tag: "RevenueFromContractWithCustomerExcludingAssessedTax",
    });
  });

  it("prefers the value as first filed", () => {
    const r = new Resolver(cf);
    const ni = METRIC_BY_KEY.get("netIncome")!;
    const fy23 = r.periods.find((p) => p.fiscalYear === 2023)!;
    expect(r.resolve(ni, fy23, "annual")).toMatchObject({
      val: 90,
      facts: [{ accn: "0000000001-24-000009" }],
    });
  });

  it("derives Q4 as FY minus Q1-Q3 when there is no 9-month YTD", () => {
    const quarters = ([1, 2, 3] as const).map((n) => ({
      ...q(n),
      start: n === 1 ? "2024-01-01" : n === 2 ? "2024-04-01" : "2024-07-01",
      end: QEND[n],
      val: 100 * n,
    }));
    const cf2 = facts({
      Revenues: [{ ...TENK, start: "2024-01-01", val: 1000 }, ...quarters],
      NetIncomeLoss: [{ ...TENK, start: "2024-01-01", val: 10 }],
      Assets: [{ ...TENK, val: 3 }],
      Liabilities: [{ ...TENK, val: 2 }],
      CashAndCashEquivalentsAtCarryingValue: [{ ...TENK, val: 1 }],
    });
    const rs = companyRecords(cf2, APPLE, {
      periodTypes: ["quarterly", "ttm"],
      fromYear: null,
      toYear: null,
    });
    const q4 = find(rs, "quarterly", 2024, "Q4");
    expect(q4.periodStart).toBe("2024-10-01");
    expect(q4.revenue).toBe(1000 - 100 - 200 - 300);
    expect(q4.sources.revenue!.method).toBe("fy-minus-quarters");
    expect(q4.sources.revenue!.accns).toHaveLength(4);
    // Q1-Q3 have one metric each: below MIN_METRICS, not emitted.
    expect(rs.filter((r) => r.periodType === "quarterly")).toHaveLength(1);
    // TTM at the fiscal year end equals FY.
    expect(find(rs, "ttm", 2024, "TTM").revenue).toBe(1000);
  });

  it("takes per-share values from the latest filing (split-adjusted)", () => {
    const cf2 = facts(
      {
        EarningsPerShareDiluted: [
          { ...TENK, start: "2024-01-01", val: 10 },
          // Restated 10:1 in the next year's 10-K.
          {
            ...TENK,
            start: "2024-01-01",
            val: 1,
            accn: "0000000001-26-000001",
            filed: "2026-02-01",
            fy: 2025,
          },
        ],
      },
      "USD/shares",
    );
    const r = new Resolver(cf2);
    const fy24 = r.periods.find((p) => p.end === "2024-12-31")!;
    expect(
      r.resolve(METRIC_BY_KEY.get("epsDiluted")!, fy24, "annual"),
    ).toMatchObject({ val: 1 });
  });
});

describe("input schema", () => {
  it("lists every screener metric", () => {
    const schema = JSON.parse(
      readFileSync(
        new URL("../.actor/input_schema.json", import.meta.url),
        "utf8",
      ),
    ) as { properties: { metric: { enum: string[] } } };
    expect(schema.properties.metric.enum).toEqual(
      SCREENER_METRICS.map((m) => m.key),
    );
  });
});

describe("screener", () => {
  const rev = screenMetric(METRIC_BY_KEY.get("revenue")!);
  const base = {
    minValue: null,
    maxValue: null,
    states: [],
    sortBy: "valueDesc" as const,
  };
  const tickers = new Map([["2969", "APD"]]);

  it("returns one row per filer, sorted by value", () => {
    const rows = screenFrames([frame], rev, base, tickers);
    expect(rows).toHaveLength(frame.data.length);
    expect(rows[0]).toEqual({
      recordType: "frame-row",
      cik: "2969",
      ticker: "APD",
      companyName: "AIR PRODUCTS AND CHEMICALS, INC.",
      metric: "revenue",
      value: 12100600000,
      unit: "USD",
      period: "CY2024",
      periodStart: "2023-10-01",
      periodEnd: "2024-09-30",
      state: "PA",
      country: "US",
      location: "US-PA",
      accessionNumber: "0000002969-25-000055",
      filingUrl:
        "https://www.sec.gov/Archives/edgar/data/2969/000000296925000055/0000002969-25-000055-index.htm",
      sources: { value: { tag: "Revenues", accn: "0000002969-25-000055" } },
    });
    const byName = screenFrames(
      [frame],
      rev,
      { ...base, sortBy: "name" },
      tickers,
    );
    expect(byName[0]!.companyName).toBe("ACME UNITED CORP");
  });

  it("filters by value range and state or country", () => {
    const rows = screenFrames(
      [frame],
      rev,
      {
        ...base,
        minValue: 1e8,
        maxValue: 5e9,
        states: ["CT", "CA", "BM", "PA"],
      },
      tickers,
    );
    // CT 194M passes; PA 12.1B is above max; Bermuda and Ontario ("CA-ON")
    // are not US states.
    expect(rows.map((r) => r.companyName)).toEqual(["ACME UNITED CORP"]);
    expect(
      screenFrames([frame], rev, { ...base, maxValue: 0 }, tickers).map(
        (r) => r.value,
      ),
    ).toEqual([0]);
  });

  it("merges synonym frames, first tag wins per company", () => {
    const other: Frame = {
      ...frame,
      tag: "RevenueFromContractWithCustomerExcludingAssessedTax",
      data: [
        { ...frame.data[0]!, val: 1 },
        {
          accn: "0000320193-25-000079",
          cik: 320193,
          entityName: "Apple Inc.",
          loc: "US-CA",
          start: "2023-10-01",
          end: "2024-09-28",
          val: 391035000000,
        },
      ],
    };
    const rows = screenFrames([frame, null, other], rev, base, tickers);
    expect(rows).toHaveLength(frame.data.length + 1);
    expect(rows[0]!.sources.value.tag).toBe(
      "RevenueFromContractWithCustomerExcludingAssessedTax",
    );
    const acme = rows.find((r) => r.cik === String(frame.data[0]!.cik))!;
    expect(acme.value).toBe(frame.data[0]!.val);
  });

  it("normalizes frame periods and locations", () => {
    expect(framePeriod("cy2024", false)).toEqual({
      period: "CY2024",
      adjusted: false,
    });
    expect(framePeriod("CY2024", true)).toEqual({
      period: "CY2024Q4I",
      adjusted: true,
    });
    expect(framePeriod("CY2024Q2I", false)).toEqual({
      period: "CY2024Q2",
      adjusted: true,
    });
    expect(framePeriod("CY2024Q2I", true)).toEqual({
      period: "CY2024Q2I",
      adjusted: false,
    });
    expect(framePeriod("2024", false)).toBeNull();
    expect(parseLoc("US-NY")).toEqual({ state: "NY", country: "US" });
    expect(parseLoc("BM-")).toEqual({ state: null, country: "BM" });
    expect(parseLoc(null)).toEqual({ state: null, country: null });
  });
});

describe("input", () => {
  const NOW = new Date("2026-11-05T00:00:00Z");

  it("defaults company mode to annual periods", () => {
    expect(normalizeInput({ companies: ["aapl", " 320193 "] }, NOW)).toEqual({
      mode: "company",
      companies: ["aapl", "320193"],
      periodTypes: ["annual"],
      fromYear: null,
      toYear: null,
      maxItems: 100,
      warnings: [],
    });
  });

  it("validates company input", () => {
    expect(() => normalizeInput({}, NOW)).toThrow(InputError);
    expect(() =>
      normalizeInput({ companies: ["A"], periodTypes: ["weekly"] }),
    ).toThrow(/period type/);
    expect(() =>
      normalizeInput({ companies: ["A"], fromYear: 2025, toYear: 2020 }),
    ).toThrow(/toYear/);
    expect(() => normalizeInput({ companies: ["A"], maxItems: 0 })).toThrow(
      /maxItems/,
    );
  });

  it("builds screener input with the previous year by default", () => {
    const i = normalizeInput(
      {
        mode: "screener",
        metric: "totalAssets",
        minValue: "1,000,000",
        states: ["ca"],
      },
      NOW,
    );
    expect(i).toMatchObject({
      mode: "screener",
      metric: { key: "totalAssets", tags: ["Assets"], unit: "USD" },
      period: "CY2025Q4I",
      minValue: 1_000_000,
      maxValue: null,
      states: ["CA"],
      sortBy: "valueDesc",
    });
    expect(i.warnings[0]).toMatch(/CY2025Q4I/);
    expect(
      normalizeInput(
        { mode: "screener", customTag: "Goodwill", period: "CY2024Q4I" },
        NOW,
      ),
    ).toMatchObject({
      metric: { key: "Goodwill", tags: ["Goodwill"], unit: "USD" },
      period: "CY2024Q4I",
    });
    expect(() =>
      normalizeInput({ mode: "screener", metric: "freeCashFlow" }),
    ).toThrow(/Unknown screener metric/);
    expect(() =>
      normalizeInput({ mode: "screener", period: "FY2024" }),
    ).toThrow(/period/);
    expect(() =>
      normalizeInput({ mode: "screener", minValue: 5, maxValue: 1 }),
    ).toThrow(/maxValue/);
  });
});

describe("company resolution", () => {
  const tickers: TickerEntry[] = [
    { cik: "320193", ticker: "AAPL", title: "Apple Inc." },
    { cik: "1067983", ticker: "BRK-B", title: "BERKSHIRE HATHAWAY INC" },
    { cik: "1067983", ticker: "BRK-A", title: "BERKSHIRE HATHAWAY INC" },
    { cik: "21344", ticker: "KO", title: "COCA COLA CO" },
    { cik: "1", ticker: "APLE", title: "Apple Hospitality REIT, Inc." },
    { cik: "2", ticker: "BHLB", title: "Berkshire Hills Bancorp Inc" },
  ];

  it("resolves tickers, CIKs and names", () => {
    const logs: string[] = [];
    const out = resolveCompanies(
      ["AAPL", "brk.b", "CIK0000021344", "Coca-Cola Company", "apple", "ZZZZ"],
      tickers,
      (m) => logs.push(m),
    );
    expect(out).toEqual([
      { cik: "320193", ticker: "AAPL", title: "Apple Inc." },
      { cik: "1067983", ticker: "BRK-B", title: "BERKSHIRE HATHAWAY INC" },
      { cik: "21344", ticker: "KO", title: "COCA COLA CO" },
    ]);
    expect(logs).toEqual([
      expect.stringMatching(/No SEC company found for "ZZZZ"/),
    ]);
    expect(normalizeName("The Coca-Cola Co.")).toBe("coca cola");
  });

  it("warns on ambiguous names and picks the first listed", () => {
    const logs: string[] = [];
    const out = resolveCompanies(["Berkshire"], tickers, (m) => logs.push(m));
    expect(out[0]!.cik).toBe("1067983");
    expect(logs).toEqual([
      expect.stringMatching(/several companies.*Berkshire Hills Bancorp/),
    ]);
    // Exact name matches never warn.
    resolveCompanies(["Berkshire Hathaway"], tickers, (m) => logs.push(m));
    expect(logs).toHaveLength(1);
  });
});

describe("runs", () => {
  const client = (over: Partial<Client> = {}): Client => ({
    companyFacts: async (cik) => {
      if (cik === "320193") return aapl;
      throw new HttpError(404, "", "x");
    },
    frame: async (_t, tag) => (tag === "Revenues" ? frame : null),
    tickers: async () => [
      { cik: "320193", ticker: "AAPL", title: "Apple Inc." },
    ],
    ...over,
  });

  it("emits company periods up to maxItems and skips CIKs without data", async () => {
    const out: unknown[] = [];
    const logs: string[] = [];
    const stats = await runCompanies(
      {
        mode: "company",
        companies: ["999", "AAPL"],
        periodTypes: ["annual"],
        fromYear: null,
        toYear: null,
        maxItems: 1,
      },
      {
        client: client(),
        emit: async (r) => (out.push(r), true),
        log: (m) => logs.push(m),
      },
    );
    expect(stats).toMatchObject({
      emitted: 1,
      failed: 1,
      stopReason: "maxItems",
    });
    expect(out[0]).toMatchObject({ ticker: "AAPL", fiscalYear: 2026 });
    expect(logs[0]).toMatch(/CIK 999: no XBRL financial data/);
  });

  it("stops the screener when the budget runs out", async () => {
    const stats = await runScreener(
      {
        mode: "screener",
        metric: screenMetric(METRIC_BY_KEY.get("revenue")!),
        period: "CY2024",
        minValue: null,
        maxValue: null,
        states: [],
        sortBy: "valueDesc",
        maxItems: 100,
      },
      { client: client(), emit: async () => false },
    );
    expect(stats).toMatchObject({
      emitted: 1,
      frames: 1,
      matched: 7,
      stopReason: "budget",
    });
  });

  it("works without company_tickers.json for numeric CIKs", async () => {
    const logs: string[] = [];
    const out: PeriodRecord[] = [];
    await runCompanies(
      {
        mode: "company",
        companies: ["320193"],
        periodTypes: ["annual"],
        fromYear: 2026,
        toYear: null,
        maxItems: 10,
      },
      {
        client: client({
          tickers: async () => {
            throw new HttpError(403, "", "x");
          },
        }),
        emit: async (r) => (out.push(r as PeriodRecord), true),
        log: (m) => logs.push(m),
      },
    );
    expect(out.map((r) => [r.ticker, r.companyName])).toEqual([
      [null, "Apple Inc."],
    ]);
    expect(logs[0]).toMatch(/company_tickers/);
  });
});
