import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CrossrefClient,
  HttpError,
  partialDate,
  plainText,
  SELECT,
  toRecord,
  USER_AGENT,
  worksUrl,
  type ApiWork,
  type FetchLike,
  type WorkRecord,
  type WorksParams,
  type WorksResponse,
} from "../src/crossref.js";
import {
  InputError,
  normalizeDate,
  normalizeInput,
  queryHash,
} from "../src/input.js";
import { addDays, buildFilters, computeWindow, runWorks } from "../src/run.js";
import { loadLastUntil, saveLastUntil } from "../src/state.js";

const fixture = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"),
  ) as WorksResponse;
const funded = fixture("works-funded.json");
const retractions = fixture("works-retractions.json");
const SCRAPED = "2026-11-02T12:00:00.000Z";

describe("records", () => {
  it("maps a funded preprint", () => {
    const r = toRecord(funded.message.items[0]!, SCRAPED);
    expect(r).toMatchObject({
      doi: "10.64898/2026.10.26.26366549",
      type: "posted-content",
      publisher: "openRxiv",
      createdAt: "2026-10-30T00:00:14Z",
      licenses: [
        {
          url: "http://creativecommons.org/licenses/by/4.0/",
          start: "2026-10-29",
          contentVersion: "vor",
          delayInDays: 0,
        },
      ],
      scrapedAt: SCRAPED,
    });
    expect(r.title).toMatch(/^An Agentic AI Pipeline/);
    expect(r.authorNames[0]).toBe("Stein H. Ingebretsen");
    expect(r.authors[2]).toMatchObject({
      orcid: "https://orcid.org/0000-0001-7078-8479",
      sequence: "additional",
    });
    expect(r.funders[0]).toEqual({
      name: expect.stringMatching(/National Center/),
      id: "https://ror.org/00j4k1h63",
      awards: ["UM1TR004409"],
    });
    expect(r.fullTextLinks.length).toBeGreaterThan(0);
    expect(r).not.toHaveProperty("abstract");
  });

  it("maps a retraction notice", () => {
    const r = toRecord(retractions.message.items[0]!, SCRAPED);
    expect(r).toMatchObject({
      doi: "10.1007/s00339-026-10390-y",
      issns: ["0947-8396", "1432-0630"],
      issnPrint: "0947-8396",
      issnElectronic: "1432-0630",
      retractedDois: ["10.1007/s00339-025-08876-2"],
      updateTo: [
        {
          doi: "10.1007/s00339-025-08876-2",
          type: "retraction",
          label: "Retraction",
          source: "publisher",
          date: "2026-10-26",
        },
      ],
      isRetracted: false,
    });
    expect(toRecord(retractions.message.items[1]!, SCRAPED).title).toBe(
      "Retraction: Precision Brain Tumour Diagnosis with Convolutional Recurrent Attention Networks. OBM Neurobiology 2026; 10(3): 351",
    );
  });

  it("handles sparse works, ROR affiliations, old funder DOIs and updated-by", () => {
    const w: ApiWork = {
      DOI: "10.1/ABC",
      author: [
        { name: "The Consortium" },
        {
          given: "A",
          family: "B",
          affiliation: [
            {
              name: "Uni",
              id: [{ id: "https://ror.org/03yrm5c26", "id-type": "ROR" }],
            },
          ],
        },
      ],
      funder: [{ name: "NSF", DOI: "10.13039/100000001", award: ["1", "1"] }],
      "updated-by": [
        {
          DOI: "10.1/R",
          type: "retraction",
          updated: { "date-parts": [[2026, 1]] },
        },
      ],
      abstract: "<jats:p>copyrighted</jats:p>",
      "reference-count": 3,
    };
    const r = toRecord(w, SCRAPED);
    expect(r).toMatchObject({
      doi: "10.1/abc",
      title: null,
      authorNames: ["The Consortium", "A B"],
      funders: [{ name: "NSF", id: "10.13039/100000001", awards: ["1"] }],
      isRetracted: true,
      updatedBy: [{ doi: "10.1/r", type: "retraction", date: "2026-01" }],
      referencesCount: 3,
      publishedDate: null,
    });
    expect(r.authors[1]!.affiliations).toEqual([
      { name: "Uni", ror: "https://ror.org/03yrm5c26" },
    ]);
    expect(JSON.stringify(r)).not.toContain("copyrighted");
  });

  it("formats partial dates and plain text", () => {
    expect(partialDate({ "date-parts": [[2026, 3, 7]] })).toBe("2026-03-07");
    expect(partialDate({ "date-parts": [[2026]] })).toBe("2026");
    expect(partialDate({ "date-parts": [[null]] })).toBeNull();
    expect(
      plainText(
        "A &amp; B <i>in vivo</i> &#946;-cells &lt;sub&gt;2&lt;/sub&gt;",
      ),
    ).toBe("A & B in vivo β-cells 2");
    expect(plainText("x < y")).toBe("x < y");
  });
});

describe("input", () => {
  it("normalizes ids and dates", () => {
    const i = normalizeInput({
      issns: ["14764687", "0028-0836", "bad"],
      memberIds: [78, "x"],
      types: ["Journal-Article", "nope"],
      funderIds: ["100000001", "https://doi.org/10.13039/501100000780", "z"],
      fromDate: "2026-10-01T05:00:00Z",
      untilDate: "2026-10",
    });
    expect(i).toMatchObject({
      mode: "search",
      issns: ["1476-4687", "0028-0836"],
      memberIds: ["78"],
      types: ["journal-article"],
      funderIds: ["10.13039/100000001", "10.13039/501100000780"],
      fromDate: "2026-10-01",
      untilDate: "2026-10",
      dateField: "published",
      order: "desc",
      maxItems: 100,
    });
    expect(i.warnings).toHaveLength(4);
    expect(normalizeInput({ mode: "newSince" }).dateField).toBe("created");
    expect(normalizeInput({ mode: "retractions" }).dateField).toBe("created");
  });

  it("validates", () => {
    expect(() => normalizeInput({ mode: "x" })).toThrow(InputError);
    expect(() => normalizeInput({ fromDate: "yesterday" })).toThrow(InputError);
    expect(() => normalizeInput({ dateField: "updated" })).toThrow(InputError);
    expect(() => normalizeInput({ sort: "random" })).toThrow(InputError);
    expect(() => normalizeInput({ contactEmail: "nope" })).toThrow(InputError);
    expect(normalizeDate("2026-02-30")).toBeNull();
    expect(normalizeDate("2026-13")).toBeNull();
    expect(normalizeInput({}).warnings[0]).toMatch(/No query or filter/);
  });

  it("hashes what selects works, not dates or limits", () => {
    const a = normalizeInput({
      mode: "newSince",
      issns: ["0028-0836", "1476-4687"],
    });
    const b = normalizeInput({
      mode: "newSince",
      issns: ["1476-4687", "0028-0836"],
      maxItems: 5,
    });
    expect(queryHash(a)).toBe(queryHash(b));
    expect(queryHash(a)).not.toBe(
      queryHash(normalizeInput({ mode: "retractions" })),
    );
  });
});

describe("window and filters", () => {
  it("tracks whole days for newSince and retractions", () => {
    const i = normalizeInput({ mode: "newSince" });
    expect(computeWindow(i, null, "2026-11-02")).toEqual({
      from: "2026-11-01",
      until: "2026-11-01",
      tracked: true,
    });
    expect(computeWindow(i, "2026-10-28", "2026-11-02")).toEqual({
      from: "2026-10-29",
      until: "2026-11-01",
      tracked: true,
    });
    expect(
      computeWindow(
        normalizeInput({ mode: "retractions", fromDate: "2026-01-01" }),
        "x",
        "2026-11-02",
      ),
    ).toEqual({ from: "2026-01-01", tracked: false });
    expect(computeWindow(normalizeInput({}), "x", "2026-11-02")).toEqual({
      tracked: false,
    });
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("builds Crossref filters", () => {
    const i = normalizeInput({
      mode: "retractions",
      issns: ["1476-4687"],
      memberIds: ["78"],
      types: ["journal-article"],
      funderIds: ["100000001"],
      dateField: "deposited",
    });
    expect(
      buildFilters(i, {
        from: "2026-10-01",
        until: "2026-10-31",
        tracked: false,
      }),
    ).toEqual([
      ["update-type", "retraction"],
      ["issn", "1476-4687"],
      ["member", "78"],
      ["type", "journal-article"],
      ["funder", "10.13039/100000001"],
      ["from-deposit-date", "2026-10-01"],
      ["until-deposit-date", "2026-10-31"],
    ]);
  });

  it("builds the URL without abstracts", () => {
    const u = new URL(
      worksUrl({
        query: "crispr",
        queryPublisher: "Elsevier",
        filters: [
          ["issn", "1476-4687"],
          ["from-pub-date", "2026"],
        ],
        sort: "published",
        order: "desc",
        rows: 20,
        cursor: "*",
        mailto: "ops@example.org",
      }),
    );
    expect(u.origin + u.pathname).toBe("https://api.crossref.org/works");
    expect(Object.fromEntries(u.searchParams)).toMatchObject({
      query: "crispr",
      "query.publisher-name": "Elsevier",
      filter: "issn:1476-4687,from-pub-date:2026",
      sort: "published",
      order: "desc",
      rows: "20",
      cursor: "*",
      mailto: "ops@example.org",
    });
    expect(u.searchParams.get("select")!.split(",")).not.toContain("abstract");
    expect(SELECT).not.toContain("reference");
  });
});

const page = (
  items: ApiWork[],
  total: number,
  next: string | null = "c",
): WorksResponse => ({
  status: "ok",
  message: { "total-results": total, "next-cursor": next, items },
});
const work = (n: number): ApiWork => ({ DOI: `10.1/${n}`, title: [`W${n}`] });

describe("runWorks", () => {
  it("cursor-pages to maxItems and dedupes", async () => {
    const calls: Omit<WorksParams, "mailto">[] = [];
    const pages = [
      page([work(1), work(2), work(3), work(3)], 10, "c1"),
      page([work(4), work(5), work(6), work(7)], 10, "c2"),
    ];
    const out: WorkRecord[] = [];
    const stats = await runWorks(
      { ...normalizeInput({ query: "x", maxItems: 4 }) },
      { tracked: false },
      {
        works: async (p) => (calls.push(p), pages.shift()!),
        emit: async (r) => (out.push(r), true),
        now: () => new Date(SCRAPED),
      },
    );
    expect(out.map((r) => r.doi)).toEqual([
      "10.1/1",
      "10.1/2",
      "10.1/3",
      "10.1/4",
    ]);
    expect(stats).toMatchObject({
      total: 10,
      emitted: 4,
      pages: 2,
      stopReason: "maxItems",
    });
    expect(calls.map((c) => [c.cursor, c.rows])).toEqual([
      ["*", 4],
      ["c1", 4],
    ]);
  });

  it("ends on a short page and stops at the budget", async () => {
    const out: WorkRecord[] = [];
    const s1 = await runWorks(
      normalizeInput({ mode: "newSince" }),
      { from: "2026-11-01", until: "2026-11-01", tracked: true },
      {
        works: async (p) => {
          expect(p.filters).toEqual([
            ["from-created-date", "2026-11-01"],
            ["until-created-date", "2026-11-01"],
          ]);
          return page([work(1)], 1);
        },
        emit: async (r) => (out.push(r), true),
      },
    );
    expect(s1).toMatchObject({ emitted: 1, pages: 1, stopReason: "end" });
    const s2 = await runWorks(
      normalizeInput({ query: "x" }),
      { tracked: false },
      {
        works: async () => page([work(1), work(2)], 2),
        emit: async () => false,
      },
    );
    expect(s2).toMatchObject({ emitted: 0, stopReason: "budget" });
  });

  it("skips an empty tracked window without a request", async () => {
    const s = await runWorks(
      normalizeInput({ mode: "newSince" }),
      { from: "2026-11-02", until: "2026-11-01", tracked: true },
      {
        works: async () => {
          throw new Error("no request expected");
        },
        emit: async () => true,
      },
    );
    expect(s).toMatchObject({ emitted: 0, stopReason: "empty-window" });
  });
});

describe("state", () => {
  it("round-trips the last day", async () => {
    const m = new Map<string, unknown>();
    const kv = {
      getValue: async <T>(k: string) => (m.get(k) as T) ?? null,
      setValue: async (k: string, v: unknown) => void m.set(k, v),
    };
    expect(await loadLastUntil(kv, "h")).toBeNull();
    await saveLastUntil(kv, "h", "2026-11-01");
    expect(await loadLastUntil(kv, "h")).toBe("2026-11-01");
  });
});

describe("client", () => {
  const res = (
    status: number,
    body: string,
    headers: Record<string, string> = {},
  ) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
    text: async () => body,
  });
  const ok = JSON.stringify(page([work(1)], 1));
  const rate = { "x-rate-limit-limit": "5", "x-rate-limit-interval": "1s" };

  it("paces to the rate limit, never faster than 3/s", async () => {
    let t = 0;
    const sleeps: number[] = [];
    const urls: string[] = [];
    const heads: Record<string, string>[] = [];
    const fetch: FetchLike = async (u, init) => (
      urls.push(u),
      heads.push(init.headers),
      res(200, ok, rate)
    );
    const c = new CrossrefClient({
      fetch,
      now: () => t,
      sleep: async (ms) => void (sleeps.push(ms), (t += ms)),
    });
    await c.works({ filters: [], rows: 1, cursor: "*" });
    expect(c.intervalMs).toBe(334);
    await c.works({ filters: [], rows: 1, cursor: "*" });
    expect(sleeps).toEqual([334]);
    expect(heads[0]!["user-agent"]).toBe(USER_AGENT);
    expect(USER_AGENT).not.toMatch(/Mozilla|Chrome|@/);
    expect(urls[0]).not.toContain("mailto");
  });

  it("adds an optional contact email and retries 429", async () => {
    const queue = [
      res(429, ""),
      res(200, ok, {
        "x-rate-limit-limit": "1",
        "x-rate-limit-interval": "1s",
      }),
    ];
    const heads: Record<string, string>[] = [];
    const urls: string[] = [];
    const c = new CrossrefClient({
      fetch: async (u, init) => (
        urls.push(u),
        heads.push(init.headers),
        queue.shift()!
      ),
      mailto: "ops@example.org",
      sleep: async () => {},
    });
    await c.works({ filters: [], rows: 1, cursor: "*" });
    expect(c.requests).toBe(2);
    expect(c.intervalMs).toBe(1000);
    expect(heads[0]!["user-agent"]).toBe(
      "apify-actor crossref-works (+https://github.com/cprussin/passive-income; mailto:ops@example.org)",
    );
    expect(urls[0]).toContain("mailto=ops%40example.org");
  });

  it("fails fast on a 400 validation error", async () => {
    const c = new CrossrefClient({
      fetch: async () =>
        res(400, '{"status":"failed","message":[{"type":"bad filter"}]}'),
      sleep: async () => {},
    });
    await expect(
      c.works({ filters: [], rows: 1, cursor: "*" }),
    ).rejects.toBeInstanceOf(HttpError);
    expect(c.requests).toBe(1);
  });
});
