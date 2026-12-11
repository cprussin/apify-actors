import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  EdgarClient,
  HttpError,
  dailyIndexUrl,
  parseDailyIndex,
  parseTickers,
  pickXmlFile,
  searchUrl,
  submissionRefs,
  submissionsUrl,
  toFilingRef,
  type FetchLike,
  type SearchResponse,
  type Submissions,
} from "../src/edgar.js";
import { parseForm4, type FilingRef, type Form4Record } from "../src/form4.js";
import {
  computeWindow,
  InputError,
  normalizeInput,
  stateParams,
} from "../src/input.js";
import { matches, runFeed, type Client } from "../src/run.js";
import { Seen, stateKey } from "../src/state.js";
import { parseXml, text } from "../src/xml.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const search = JSON.parse(fixture("search.json")) as SearchResponse;
const NOW = new Date("2026-10-28T15:00:00Z");

const APPLE: FilingRef & { xmlFile: string } = {
  accessionNumber: "0001140361-26-040127",
  cik: "320193",
  formType: "4",
  filingDate: "2026-10-19",
  xmlFile: "form4.xml",
};
const SEARS_AMEND: FilingRef & { xmlFile: string } = {
  accessionNumber: "0002159752-26-000007",
  cik: "2159752",
  formType: "4/A",
  filingDate: "2026-10-27",
  xmlFile: "primary_doc.xml",
};
const apple = () =>
  parseForm4(fixture("0001140361-26-040127.xml"), APPLE) as Form4Record;

describe("xml", () => {
  it("parses elements, attributes, entities, CDATA and self-closing tags", () => {
    const doc = parseXml(
      '<?xml version="1.0"?><!-- c --><a x="1"><b>A &amp; B &#38; &#x41;</b><c id="F1"/><d><![CDATA[<raw>]]></d></a>',
    );
    expect(doc.name).toBe("a");
    expect(doc.attrs).toEqual({ x: "1" });
    expect(text(doc, "b")).toBe("A & B & A");
    expect(doc.children[1]).toMatchObject({ name: "c", attrs: { id: "F1" } });
    expect(text(doc, "d")).toBe("<raw>");
    expect(() => parseXml("not xml")).toThrow();
  });
});

describe("parseForm4", () => {
  it("parses issuer, owner, transactions, footnotes and summary", () => {
    const r = apple();
    expect(r).toMatchObject({
      accessionNumber: "0001140361-26-040127",
      formType: "4",
      isAmendment: false,
      filingDate: "2026-10-19",
      periodOfReport: "2026-10-15",
      issuerCik: "320193",
      issuerName: "Apple Inc.",
      issuerTicker: "AAPL",
      insiderName: "Borders Ben",
      insiderCik: "2100523",
      insiderRoles: ["officer"],
      officerTitle: "Principal Accounting Officer",
      rule10b51: true,
      primaryCode: "S",
      sharesPurchased: 0,
      signatureDate: "2026-10-19",
      filingUrl:
        "https://www.sec.gov/Archives/edgar/data/320193/000114036126040127/0001140361-26-040127-index.htm",
      xmlUrl:
        "https://www.sec.gov/Archives/edgar/data/320193/000114036126040127/form4.xml",
    });
    expect(r.reportingOwners[0]!.address).toMatchObject({
      city: "CUPERTINO",
      state: "CA",
      zip: "95014",
    });
    const [m, f, s] = r.transactions;
    expect(m).toMatchObject({
      table: "nonDerivative",
      securityTitle: "Common Stock",
      transactionDate: "2026-10-15",
      transactionCode: "M",
      shares: 1714,
      pricePerShare: null,
      value: null,
      acquiredDisposed: "A",
      sharesOwnedAfter: 40451,
      directOrIndirect: "D",
      footnoteIds: ["F1", "F2"],
    });
    expect(f).toMatchObject({ transactionCode: "F", value: 301986 });
    expect(s).toMatchObject({
      transactionCode: "S",
      transactionDescription: "Open market or private sale",
      shares: 151,
      pricePerShare: 343.08,
      footnoteIds: ["F4", "F5"],
    });
    const rsu = r.transactions.find((t) => t.table === "derivative")!;
    expect(rsu).toMatchObject({
      securityTitle: "Restricted Stock Unit",
      transactionCode: "M",
      acquiredDisposed: "D",
      underlyingSecurityTitle: "Common Stock",
      underlyingShares: 540,
      exerciseDate: null,
      footnoteIds: ["F1", "F8"],
    });
    const sales = r.transactions.filter((t) => t.transactionCode === "S");
    expect(r.sharesSold).toBe(sales.reduce((a, t) => a + t.shares!, 0));
    expect(r.saleValue).toBeGreaterThan(400_000);
    expect(r.netShares).toBe(1714 - 883 - r.sharesSold);
    expect(r.footnotes.F3).toBe(
      "Shares withheld by Apple to satisfy tax withholding requirements on vesting of RSUs.",
    );
    expect(r.footnotes.F1).toContain('("RSU")');
  });

  it("parses an amendment with numeric booleans", () => {
    const r = parseForm4(fixture("0002159752-26-000007.xml"), SEARS_AMEND);
    expect(r).toMatchObject({
      formType: "4/A",
      isAmendment: true,
      dateOfOriginalSubmission: "2026-10-27",
      issuerTicker: "SHOS",
      insiderRoles: ["tenPercentOwner"],
      rule10b51: false,
      primaryCode: "A",
      netShares: 6275000,
      holdings: [],
    });
    expect(r.transactions[0]).toMatchObject({
      deemedExecutionDate: "2026-01-01",
      equitySwapInvolved: false,
      value: 20142750,
    });
  });

  it("rejects non-ownership documents", () => {
    expect(() =>
      parseForm4("<edgarSubmission><x/></edgarSubmission>", APPLE),
    ).toThrow(/Not a Form 4/);
  });
});

describe("edgar indexes", () => {
  it("builds search and daily-index URLs", () => {
    expect(searchUrl({ date: "2026-10-27", from: 200 })).toBe(
      "https://efts.sec.gov/LATEST/search-index?forms=4&dateRange=custom&startdt=2026-10-27&enddt=2026-10-27&from=200",
    );
    expect(dailyIndexUrl("2026-10-27")).toBe(
      "https://www.sec.gov/Archives/edgar/daily-index/2026/QTR4/form.20261027.idx",
    );
    expect(dailyIndexUrl("2026-03-31")).toContain("/2026/QTR1/");
    expect(submissionsUrl("320193")).toBe(
      "https://data.sec.gov/submissions/CIK0000320193.json",
    );
  });

  it("maps search hits with their XML file name", () => {
    const refs = search.hits.hits.map(toFilingRef);
    expect(refs).toContainEqual({
      accessionNumber: "0002148390-26-000013",
      cik: "2148390",
      formType: "4",
      filingDate: "2026-10-27",
      xmlFile: "wk-form4_1793131341.xml",
    });
    expect(refs.every((r) => r !== null)).toBe(true);
    expect(
      toFilingRef({
        _id: "0002148390-26-000013:ex24.htm",
        _source: { ciks: ["1"], form: "4" },
      }),
    ).toBeNull();
  });

  it("parses the daily index (Form 4 only, one row per accession)", () => {
    const refs = parseDailyIndex(fixture("form.20261027.idx"), "2026-10-27");
    expect(refs.map((r) => r.accessionNumber)).toEqual([
      "0001493152-26-048754",
      "0001493152-26-048755",
      "0001193485-26-000004",
      "0001302261-26-000012",
      "0001753926-26-002009",
      "0000320335-26-000228",
    ]);
    expect(refs[0]).toEqual({
      accessionNumber: "0001493152-26-048754",
      cik: "2162362",
      formType: "4",
      filingDate: "2026-10-27",
      xmlFile: null,
    });
    expect(refs[4]!.formType).toBe("4/A");
  });

  it("reads Form 4s from submissions and strips the XSL prefix", () => {
    const sub = JSON.parse(fixture("submissions-aapl.json")) as Submissions;
    const refs = submissionRefs(
      sub.filings?.recent,
      "320193",
      "2026-10-05",
      "2026-10-19",
    );
    expect(refs.length).toBe(8);
    expect(refs[0]).toEqual({
      accessionNumber: "0001140361-26-040127",
      cik: "320193",
      formType: "4",
      filingDate: "2026-10-19",
      xmlFile: "form4.xml",
    });
  });

  it("picks the ownership XML from a directory listing", () => {
    expect(
      pickXmlFile(
        JSON.stringify({
          directory: {
            item: [
              { name: "0001-index.html" },
              { name: "FilingSummary.xml" },
              { name: "wk-form4_1.xml" },
            ],
          },
        }),
      ),
    ).toBe("wk-form4_1.xml");
    expect(pickXmlFile("{}")).toBeNull();
  });

  it("parses company tickers", () => {
    const m = parseTickers(
      '{"0":{"cik_str":320193,"ticker":"AAPL","title":"Apple Inc."},"1":{"cik_str":1067983,"ticker":"BRK-B","title":"BERKSHIRE"}}',
    );
    expect(m.get("AAPL")).toBe("320193");
    expect(m.get("BRK-B")).toBe("1067983");
  });
});

describe("input", () => {
  it("applies defaults and normalizes", () => {
    const i = normalizeInput({
      tickers: [" aapl", "0000320193", "brk.b"],
      transactionCodes: ["p", "S"],
    });
    expect(i).toMatchObject({
      tickers: ["AAPL", "320193", "BRK.B"],
      lastNDays: 3,
      transactionCodes: ["P", "S"],
      includeAmendments: true,
      maxResults: 100,
      onlyNew: false,
    });
    expect(computeWindow(normalizeInput({}), NOW)).toEqual({
      from: "2026-10-26",
      to: "2026-10-28",
    });
  });

  it("rejects bad values", () => {
    expect(() => normalizeInput({ transactionCodes: ["Q"] })).toThrow(
      InputError,
    );
    expect(() => normalizeInput({ insiderRoles: ["ceo"] })).toThrow(InputError);
    expect(() => normalizeInput({ tickers: ["not a ticker"] })).toThrow(
      InputError,
    );
    expect(() => normalizeInput({ startDate: "2001-01-01" })).toThrow(
      InputError,
    );
    expect(() =>
      normalizeInput({ startDate: "2026-10-05", endDate: "2026-10-01" }),
    ).toThrow(InputError);
  });

  it("keys delta state by filters only", () => {
    const a = stateKey(
      stateParams(normalizeInput({ tickers: ["MSFT", "AAPL"], lastNDays: 1 })),
    );
    const b = stateKey(
      stateParams(normalizeInput({ tickers: ["aapl", "msft"], lastNDays: 9 })),
    );
    expect(a).toBe(b);
    expect(a).not.toBe(stateKey(stateParams(normalizeInput({}))));
  });
});

describe("matches", () => {
  const r = apple();
  it("filters by code, role, value, amendment and issuer", () => {
    expect(matches(r, normalizeInput({ transactionCodes: ["S"] }))).toBe(true);
    expect(matches(r, normalizeInput({ transactionCodes: ["P"] }))).toBe(false);
    expect(matches(r, normalizeInput({ insiderRoles: ["director"] }))).toBe(
      false,
    );
    expect(matches(r, normalizeInput({ insiderRoles: ["officer"] }))).toBe(
      true,
    );
    expect(
      matches(
        r,
        normalizeInput({
          transactionCodes: ["F"],
          minTransactionValue: 400_000,
        }),
      ),
    ).toBe(false);
    expect(
      matches(
        r,
        normalizeInput({
          transactionCodes: ["S"],
          minTransactionValue: 400_000,
        }),
      ),
    ).toBe(true);
    const amend = parseForm4(fixture("0002159752-26-000007.xml"), SEARS_AMEND);
    expect(matches(amend, normalizeInput({ includeAmendments: false }))).toBe(
      false,
    );
    expect(matches(r, normalizeInput({}), new Set(["1"]))).toBe(false);
    expect(matches(r, normalizeInput({}), new Set(["320193"]))).toBe(true);
  });
});

/** Fake EDGAR serving the fixtures. */
function fakeClient(opts: { searchFails?: boolean } = {}) {
  const calls: string[] = [];
  const docs: Record<string, string> = {
    "0001140361-26-040127": fixture("0001140361-26-040127.xml"),
    "0002159752-26-000007": fixture("0002159752-26-000007.xml"),
    "0002159752-26-000006": fixture("0002159752-26-000007.xml").replace(
      "<documentType>4/A</documentType>",
      "<documentType>4</documentType>",
    ),
    "0002148390-26-000013": fixture("0002148390-26-000013.xml"),
  };
  const client: Client = {
    async search(p) {
      calls.push(`search ${p.date} ${p.from}`);
      if (opts.searchFails) throw new HttpError(500, "down", "efts");
      return p.date === "2026-10-27"
        ? search
        : { hits: { total: { value: 0 }, hits: [] } };
    },
    async dailyIndex(date) {
      calls.push(`index ${date}`);
      if (date !== "2026-10-27") return null;
      return [
        {
          accessionNumber: "0002148390-26-000013",
          cik: "2148390",
          formType: "4",
          filingDate: date,
          xmlFile: null,
        },
      ];
    },
    async submissions(cik) {
      calls.push(`submissions ${cik}`);
      return JSON.parse(fixture("submissions-aapl.json")) as Submissions;
    },
    async tickers() {
      calls.push("tickers");
      return new Map([["AAPL", "320193"]]);
    },
    async xmlFile(ref) {
      calls.push(`dir ${ref.accessionNumber}`);
      return "wk-form4_1793131341.xml";
    },
    async ownershipXml(ref) {
      calls.push(`xml ${ref.accessionNumber}`);
      const d = docs[ref.accessionNumber];
      if (!d) throw new HttpError(404, "", ref.xmlFile);
      return d;
    },
  };
  return { client, calls };
}

describe("runFeed", () => {
  const window = { from: "2026-10-26", to: "2026-10-28" };

  it("streams the daily feed newest day first", async () => {
    const { client, calls } = fakeClient();
    const out: Form4Record[] = [];
    const stats = await runFeed(normalizeInput({}), window, {
      client,
      emit: async (r) => (out.push(r), true),
    });
    expect(out.map((r) => r.accessionNumber).sort()).toEqual([
      "0002148390-26-000013",
      "0002159752-26-000006",
      "0002159752-26-000007",
    ]);
    expect(calls.filter((c) => c.startsWith("search"))).toEqual([
      "search 2026-10-28 0",
      "search 2026-10-27 0",
      "search 2026-10-26 0",
    ]);
    expect(stats).toMatchObject({
      emitted: 3,
      days: 3,
      stopReason: "exhausted",
    });
  });

  it("skips amendments before download and honors maxResults", async () => {
    const { client, calls } = fakeClient();
    const out: Form4Record[] = [];
    const stats = await runFeed(
      normalizeInput({ includeAmendments: false, maxResults: 1 }),
      window,
      { client, emit: async (r) => (out.push(r), true) },
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.isAmendment).toBe(false);
    expect(calls).not.toContain("xml 0002159752-26-000007");
    expect(stats.stopReason).toBe("maxResults");
  });

  it("falls back to the daily index when search fails", async () => {
    const { client, calls } = fakeClient({ searchFails: true });
    const out: Form4Record[] = [];
    const logs: string[] = [];
    const stats = await runFeed(normalizeInput({}), window, {
      client,
      log: (m) => logs.push(m),
      emit: async (r) => (out.push(r), true),
    });
    expect(out.map((r) => r.accessionNumber)).toEqual(["0002148390-26-000013"]);
    expect(out[0]!.xmlUrl).toContain("/wk-form4_1793131341.xml");
    expect(calls).toContain("dir 0002148390-26-000013");
    expect(stats.indexFallbacks).toBe(3);
  });

  it("queries tickers through submissions and keeps only that issuer", async () => {
    const { client, calls } = fakeClient();
    const out: Form4Record[] = [];
    const stats = await runFeed(
      normalizeInput({ tickers: ["AAPL"] }),
      { from: "2026-10-05", to: "2026-10-22" },
      { client, emit: async (r) => (out.push(r), true) },
    );
    expect(calls.slice(0, 2)).toEqual(["tickers", "submissions 320193"]);
    expect(out.map((r) => r.accessionNumber)).toEqual(["0001140361-26-040127"]);
    // The other refs 404 in the fake.
    expect(stats.failed).toBe(stats.scanned - 1);
  });

  it("skips seen filings in delta mode", async () => {
    const { client } = fakeClient();
    const seen = new Seen();
    seen.add("0002159752-26-000007");
    const out: Form4Record[] = [];
    const stats = await runFeed(normalizeInput({ onlyNew: true }), window, {
      client,
      seen,
      emit: async (r) => (out.push(r), true),
    });
    expect(out).toHaveLength(2);
    expect(stats.skippedSeen).toBe(1);
    expect(seen.size).toBe(3);
  });

  it("stops when the budget runs out", async () => {
    const { client } = fakeClient();
    const stats = await runFeed(normalizeInput({}), window, {
      client,
      emit: async () => false,
    });
    expect(stats).toMatchObject({ emitted: 1, stopReason: "budget" });
  });
});

describe("EdgarClient", () => {
  const res = (
    status: number,
    body = "",
    headers: Record<string, string> = {},
  ) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
    text: async () => body,
  });

  it("sends the declared User-Agent and retries 429/5xx", async () => {
    const seen: string[] = [];
    let n = 0;
    const fetch: FetchLike = async (url, init) => {
      seen.push(init.headers["user-agent"]!);
      n += 1;
      return n < 3
        ? res(n === 1 ? 429 : 503, "", { "retry-after": "1" })
        : res(200, "ok");
    };
    const sleeps: number[] = [];
    const c = new EdgarClient({
      fetch,
      sleep: async (ms) => void sleeps.push(ms),
      minIntervalMs: 0,
    });
    expect(await c.get("https://x", "text/plain")).toBe("ok");
    expect(seen[0]).toMatch(/^sec-form-4-insider-trades\/0\.1 \(/);
    expect(n).toBe(3);
    expect(sleeps.filter((ms) => ms === 1000).length).toBeGreaterThanOrEqual(2);
  });

  it("does not retry 403 and maps a missing daily index to null", async () => {
    let n = 0;
    const c = new EdgarClient({
      fetch: async (url) => (n++, res(url.endsWith(".idx") ? 404 : 403)),
      sleep: async () => {},
      minIntervalMs: 0,
    });
    await expect(c.get("https://x", "a")).rejects.toThrow(/403/);
    expect(n).toBe(1);
    expect(await c.dailyIndex("2026-10-25")).toBeNull();
  });
});
