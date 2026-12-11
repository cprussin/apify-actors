import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  EdgarClient,
  HttpError,
  parseDisplayName,
  parseTickers,
  searchUrl,
  submissionRefs,
  toFilingRef,
  type FetchLike,
  type SearchResponse,
  type Submissions,
} from "../src/edgar.js";
import {
  exhibitNumber,
  normalizeItem,
  parseDocument,
  toRecord,
  type EventRecord,
  type FilingRef,
} from "../src/eightk.js";
import {
  computeWindow,
  InputError,
  normalizeInput,
  stateParams,
} from "../src/input.js";
import { matches, runFeed, type Client } from "../src/run.js";
import { Seen, stateKey } from "../src/state.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const search = JSON.parse(fixture("search.json")) as SearchResponse;
const aapl = JSON.parse(fixture("submissions-aapl.json")) as Submissions;
const NOW = new Date("2026-10-28T15:00:00Z");
const refs = () => search.hits.hits.map(toFilingRef) as FilingRef[];

describe("search hits", () => {
  it("builds the search URL", () => {
    expect(
      searchUrl({ date: "2026-10-27", states: ["CA", "NY"], from: 100 }),
    ).toBe(
      "https://efts.sec.gov/LATEST/search-index?forms=8-K&dateRange=custom&startdt=2026-10-27&enddt=2026-10-27&locationCodes=CA%2CNY&from=100",
    );
  });

  it("parses display names with and without tickers", () => {
    expect(
      parseDisplayName(
        "Terrestrial Energy Inc. /DE/  (IMSR, IMSRW)  (CIK 0002019804)",
      ),
    ).toEqual({
      name: "Terrestrial Energy Inc. /DE/",
      tickers: ["IMSR", "IMSRW"],
    });
    expect(
      parseDisplayName(
        "Carlyle Private Equity Partners Fund, L.P.  (CIK 0002065337)",
      ),
    ).toEqual({
      name: "Carlyle Private Equity Partners Fund, L.P.",
      tickers: [],
    });
    expect(parseDisplayName(undefined)).toEqual({ name: null, tickers: [] });
  });

  it("maps hits to refs", () => {
    const [wccb, , , wneb] = refs();
    expect(wccb).toEqual({
      accessionNumber: "0002105965-26-000040",
      cik: "2105965",
      formType: "8-K",
      filingDate: "2026-10-27",
      acceptedAt: null,
      reportDate: "2026-10-27",
      companyName: "West Coast Community Bancorp",
      tickers: ["WCCB"],
      items: ["2.02", "7.01", "9.01"],
      state: "CA",
      location: "Santa Cruz, CA",
      stateOfIncorporation: "CA",
      sic: "6022",
      fileNumber: "001-43470",
      primaryDocument: "wccb-20261027.htm",
    });
    // Filed by an agent: the archive path uses the company CIK.
    expect(wneb!.cik).toBe("1157647");
    expect(refs().at(-1)!.formType).toBe("8-K/A");
    const exhibit = structuredClone(search.hits.hits[0]!);
    exhibit._id = "0002105965-26-000040:ex991.htm";
    exhibit._source.file_type = "EX-99.1";
    expect(toFilingRef(exhibit)).toBeNull();
  });
});

describe("submissions", () => {
  it("reads 8-Ks with items and acceptance time", () => {
    const r = submissionRefs(
      aapl.filings?.recent,
      aapl,
      "320193",
      "2026-04-01",
      "2026-10-28",
    );
    expect(r.map((x) => [x.formType, x.items.join(",")])).toEqual([
      ["8-K/A", "5.02"],
      ["8-K", "2.02,9.01"],
      ["8-K", "2.02,9.01"],
      ["8-K", "5.02"],
    ]);
    expect(r[1]).toMatchObject({
      companyName: "Apple Inc.",
      tickers: ["AAPL"],
      state: "CA",
      location: "CUPERTINO, CA",
      filingDate: "2026-07-30",
    });
    expect(r[1]!.acceptedAt).toMatch(/^2026-07-30T/);
    expect(r[1]!.primaryDocument).toMatch(/\.htm$/);
  });

  it("parses company tickers", () => {
    expect(
      parseTickers(
        '{"0":{"cik_str":320193,"ticker":"AAPL","title":"Apple"}}',
      ).get("AAPL"),
    ).toBe("320193");
  });
});

describe("items", () => {
  it("normalizes item codes", () => {
    expect(normalizeItem("2.02")).toBe("2.02");
    expect(normalizeItem("Item 5.2")).toBe("5.02");
    expect(normalizeItem("105")).toBe("1.05");
    expect(normalizeItem("4.09")).toBeNull();
  });

  it("guesses exhibit numbers from file names", () => {
    expect(exhibitNumber("q32026earningsrelease-ex991.htm")).toBe("99.1");
    expect(exhibitNumber("ex10-1.htm")).toBe("10.1");
    expect(exhibitNumber("d123ex99.htm")).toBe("99");
    expect(exhibitNumber("exhibit_99.2.htm")).toBe("99.2");
    expect(exhibitNumber("investorpresentationq320.htm")).toBeNull();
  });
});

describe("parseDocument", () => {
  const dir =
    "https://www.sec.gov/Archives/edgar/data/2105965/000210596526000040";

  it("extracts item text and exhibit links", () => {
    const { text, exhibits } = parseDocument(fixture("wccb-20261027.htm"), dir);
    expect(text).toMatch(/^Item 2\.02/);
    expect(text).toContain("Item 7.01");
    expect(text).not.toMatch(/SIGNATURE/);
    expect(exhibits).toEqual([
      {
        number: "99.1",
        description: "Press Release, dated October 27, 2026",
        url: `${dir}/q32026earningsrelease-ex991.htm`,
      },
      {
        number: null,
        description: "Investor Presentation, Third Quarter 2026",
        url: `${dir}/investorpresentationq320.htm`,
      },
    ]);
  });

  it("handles a filing without exhibits and truncates long text", () => {
    const { text, exhibits } = parseDocument(
      fixture("skyi-20261021_8k.htm"),
      "https://www.sec.gov/Archives/edgar/data/1952670/000195267026000020",
      200,
    );
    expect(text).toMatch(/^Item 5\.02 Departure of Directors/);
    expect(text!.length).toBe(201);
    expect(exhibits).toEqual([]);
  });

  it("builds records with item titles and URLs", () => {
    const r = toRecord(refs()[0]!);
    expect(r).toMatchObject({
      isAmendment: false,
      eventDate: "2026-10-27",
      items: ["2.02", "7.01", "9.01"],
      itemTitles: [
        "Results of Operations and Financial Condition",
        "Regulation FD Disclosure",
        "Financial Statements and Exhibits",
      ],
      text: null,
      exhibits: null,
      filingUrl:
        "https://www.sec.gov/Archives/edgar/data/2105965/000210596526000040/0002105965-26-000040-index.htm",
      documentUrl:
        "https://www.sec.gov/Archives/edgar/data/2105965/000210596526000040/wccb-20261027.htm",
    });
  });
});

describe("input", () => {
  it("applies defaults and normalizes", () => {
    expect(
      normalizeInput({
        tickers: ["msft", "0000320193"],
        items: ["2.2", "Item 5.02"],
      }),
    ).toMatchObject({
      tickers: ["MSFT", "320193"],
      items: ["2.02", "5.02"],
      lastNDays: 3,
      includeAmendments: true,
      includeDetails: false,
      maxResults: 100,
    });
    expect(computeWindow(normalizeInput({ lastNDays: 2 }), NOW)).toEqual({
      from: "2026-10-27",
      to: "2026-10-28",
    });
  });

  it("rejects bad values", () => {
    expect(() => normalizeInput({ items: ["9.99"] })).toThrow(InputError);
    expect(() => normalizeInput({ states: ["California"] })).toThrow(
      InputError,
    );
    expect(() => normalizeInput({ tickers: ["no spaces"] })).toThrow(
      InputError,
    );
    expect(() => normalizeInput({ startDate: "2000-01-01" })).toThrow(
      InputError,
    );
  });

  it("keys delta state by filters only", () => {
    const a = stateKey(
      stateParams(normalizeInput({ items: ["5.02", "2.02"], lastNDays: 1 })),
    );
    const b = stateKey(
      stateParams(normalizeInput({ items: ["2.02", "5.02"], lastNDays: 5 })),
    );
    expect(a).toBe(b);
  });
});

describe("matches", () => {
  it("filters on items, amendments and state", () => {
    const [wccb] = refs();
    const amend = refs().at(-1)!;
    expect(matches(wccb!, normalizeInput({ items: ["2.02"] }))).toBe(true);
    expect(matches(wccb!, normalizeInput({ items: ["5.02"] }))).toBe(false);
    expect(matches(amend, normalizeInput({ includeAmendments: false }))).toBe(
      false,
    );
    expect(matches(wccb!, normalizeInput({ states: ["NY"] }))).toBe(false);
  });
});

function fakeClient() {
  const calls: string[] = [];
  const client: Client = {
    async search(p) {
      calls.push(`search ${p.date} ${p.from}`);
      return p.date === "2026-10-27"
        ? search
        : { hits: { total: { value: 0 }, hits: [] } };
    },
    async submissions(cik) {
      calls.push(`submissions ${cik}`);
      return aapl;
    },
    async submissionsPage(name) {
      calls.push(`page ${name}`);
      return {};
    },
    async tickers() {
      calls.push("tickers");
      return new Map([["AAPL", "320193"]]);
    },
    async document(ref) {
      calls.push(`doc ${ref.primaryDocument}`);
      if (ref.primaryDocument === "wccb-20261027.htm")
        return fixture("wccb-20261027.htm");
      throw new HttpError(404, "", ref.primaryDocument);
    },
  };
  return { client, calls };
}

describe("runFeed", () => {
  const window = { from: "2026-10-26", to: "2026-10-28" };

  it("returns the daily feed from the index without downloads", async () => {
    const { client, calls } = fakeClient();
    const out: EventRecord[] = [];
    const stats = await runFeed(
      normalizeInput({ items: ["2.02", "5.02"] }),
      window,
      {
        client,
        emit: async (r) => (out.push(r), true),
      },
    );
    expect(out.map((r) => r.tickers[0])).toEqual(["WCCB", "WNEB", "TVCN"]);
    expect(calls).toEqual([
      "search 2026-10-28 0",
      "search 2026-10-27 0",
      "search 2026-10-26 0",
    ]);
    expect(stats).toMatchObject({ emitted: 3, scanned: 6, skippedFilter: 3 });
  });

  it("adds details when asked and survives a failed download", async () => {
    const { client } = fakeClient();
    const out: EventRecord[] = [];
    const logs: string[] = [];
    const stats = await runFeed(
      normalizeInput({ includeDetails: true, maxResults: 2 }),
      window,
      {
        client,
        log: (m) => logs.push(m),
        emit: async (r) => (out.push(r), true),
      },
    );
    expect(out[0]!.exhibits).toHaveLength(2);
    expect(out[0]!.text).toMatch(/^Item 2\.02/);
    expect(out[1]!.text).toBeNull();
    expect(stats).toMatchObject({
      emitted: 2,
      failed: 1,
      stopReason: "maxResults",
    });
  });

  it("uses submissions for tickers, newest first", async () => {
    const { client, calls } = fakeClient();
    const out: EventRecord[] = [];
    await runFeed(
      normalizeInput({ tickers: ["AAPL"] }),
      { from: "2026-04-01", to: "2026-10-28" },
      { client, emit: async (r) => (out.push(r), true) },
    );
    expect(calls).toEqual(["tickers", "submissions 320193"]);
    expect(out.map((r) => r.filingDate)).toEqual([
      "2026-09-01",
      "2026-07-30",
      "2026-04-30",
      "2026-04-20",
    ]);
  });

  it("skips seen filings and stops at the budget", async () => {
    const { client } = fakeClient();
    const seen = new Seen();
    seen.add("0002105965-26-000040");
    const out: EventRecord[] = [];
    const stats = await runFeed(normalizeInput({ onlyNew: true }), window, {
      client,
      seen,
      emit: async (r) => (out.push(r), out.length < 2),
    });
    expect(out[0]!.accessionNumber).not.toBe("0002105965-26-000040");
    expect(stats).toMatchObject({
      skippedSeen: 1,
      emitted: 2,
      stopReason: "budget",
    });
  });
});

describe("EdgarClient", () => {
  it("sends the declared User-Agent and does not retry 403", async () => {
    const agents: string[] = [];
    const fetch: FetchLike = async (_url, init) => {
      agents.push(init.headers["user-agent"]!);
      return {
        ok: false,
        status: 403,
        headers: { get: () => null },
        text: async () => "",
      };
    };
    const c = new EdgarClient({
      fetch,
      sleep: async () => {},
      minIntervalMs: 0,
    });
    await expect(c.get("https://x", "a")).rejects.toThrow(/403/);
    expect(agents).toHaveLength(1);
    expect(agents[0]).toMatch(/^sec-8k-material-events\/0\.1 \(/);
  });
});
