import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  filtersHash,
  InputError,
  normalizeInput,
  type RawInput,
} from "../src/input.js";
import {
  COLUMNS,
  csvLocation,
  GovUkClient,
  HttpError,
  parseCsv,
  parseRegister,
  parseTypeRating,
  toRecord,
  USER_AGENT,
  type CsvLocation,
  type FetchLike,
  type SponsorRecord,
} from "../src/register.js";
import {
  diffRegisters,
  matches,
  runRegister,
  type RunDeps,
} from "../src/run.js";
import { loadSnapshot, saveSnapshot, type Snapshot } from "../src/state.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const CSV = fixture("register-sample.csv");
const content = JSON.parse(fixture("content.json"));
const SCRAPED = "2026-11-02T12:00:00.000Z";
const LOC: CsvLocation = {
  url: "https://assets.publishing.service.gov.uk/media/x/Register_-_2026-11-02.csv",
  registerDate: "2026-11-02",
  publicUpdatedAt: "2026-11-02T08:39:02+00:00",
};

describe("csv", () => {
  it("parses quotes, doubled quotes, CRLF and a BOM", () => {
    expect(parseCsv('﻿a,b\r\n"x, ""y""",z\n')).toEqual([
      ["a", "b"],
      ['x, "y"', "z"],
    ]);
    expect(parseCsv("a,b")).toEqual([["a", "b"]]);
  });

  it("splits type and rating", () => {
    expect(parseTypeRating("Worker (A rating)")).toEqual({
      licenceType: "Worker",
      rating: "A",
    });
    expect(parseTypeRating("Temporary Worker (B rating)")).toEqual({
      licenceType: "Temporary Worker",
      rating: "B",
    });
    expect(parseTypeRating("Worker (A (Premium))").rating).toBe("A (Premium)");
    expect(parseTypeRating("Worker (A (SME+))").rating).toBe("A (SME+)");
    expect(
      parseTypeRating("Worker (UK Expansion Worker: Provisional )").rating,
    ).toBe("UK Expansion Worker: Provisional");
  });

  it("groups rows per organisation", () => {
    const reg = parseRegister(CSV);
    expect(reg.size).toBe(18);
    const kline = [...reg.values()].find((s) =>
      s.organisationName.startsWith('"K" Line'),
    )!;
    expect(kline.licences.map((l) => l.route)).toEqual([
      "Global Business Mobility: Senior or Specialist Worker",
      "Skilled Worker",
    ]);
    const asian = [...reg.values()].find((s) =>
      s.organisationName.startsWith("Asian African"),
    )!;
    expect(asian.organisationName).toBe("Asian African Foods Ltd");
    expect(asian.townCity).toBe("London");
    expect(asian.county).toBeNull();
    const enb = reg.get("english national ballet|london|")!;
    expect(
      toRecord(enb, {
        registerDate: "2026-11-02",
        sourceUrl: "u",
        scrapedAt: SCRAPED,
      }),
    ).toMatchObject({
      routes: ["Skilled Worker", "Creative Worker"],
      ratings: ["A (SME+)"],
      workerRating: "A (SME+)",
      temporaryWorkerRating: "A (SME+)",
    });
    const net = reg.get("netlight consulting limited|slough|berkshire")!;
    expect(
      toRecord(net, { registerDate: null, sourceUrl: "u", scrapedAt: SCRAPED })
        .workerRating,
    ).toBe("A / B");
  });

  it("rejects a changed header", () => {
    expect(() =>
      parseRegister("Name,Town,County,Rating,Route\na,b,c,d,e"),
    ).toThrow(/columns/);
    expect(CSV.split("\n")[0]).toBe(COLUMNS.join(","));
  });
});

describe("content API", () => {
  it("finds the CSV and its date", () => {
    const loc = csvLocation(content);
    expect(loc.url).toMatch(
      /^https:\/\/assets\.publishing\.service\.gov\.uk\/media\/.*\.csv$/,
    );
    expect(loc.registerDate).toBe("2026-11-02");
  });
  it("fails clearly without a CSV", () => {
    expect(() => csvLocation({ details: { attachments: [] } })).toThrow(
      /No CSV attachment/,
    );
  });
});

describe("input", () => {
  it("normalizes defaults and lists", () => {
    const i = normalizeInput({
      towns: ["London ", "london", ""],
      routes: "Skilled Worker; Scale-up",
      organisationName: "  Care  Home ",
      ratings: ["B"],
    });
    expect(i).toMatchObject({
      mode: "search",
      maxItems: 1000,
      changeTypes: ["added", "removed", "ratingChanged"],
      filters: {
        nameWords: ["care", "home"],
        towns: ["london"],
        routes: ["skilled worker", "scale-up"],
        ratings: ["b"],
      },
    });
  });
  it("validates", () => {
    expect(() => normalizeInput({ mode: "x" })).toThrow(InputError);
    expect(() => normalizeInput({ changeTypes: ["nope"] })).toThrow(InputError);
    expect(() => normalizeInput({ maxItems: "abc" })).toThrow(InputError);
    expect(normalizeInput({ maxItems: 10 ** 9 }).maxItems).toBe(200_000);
  });
  it("hashes filters independent of order", () => {
    const a = normalizeInput({ towns: ["a", "b"] }).filters;
    const b = normalizeInput({ towns: ["b", "a"], mode: "changes" }).filters;
    expect(filtersHash(a)).toBe(filtersHash(b));
    expect(filtersHash(a)).not.toBe(
      filtersHash(normalizeInput({ towns: ["a"] }).filters),
    );
  });
});

describe("filters", () => {
  const reg = parseRegister(CSV);
  const find = (raw: RawInput) =>
    [...reg.values()]
      .filter((s) => matches(s, normalizeInput(raw).filters))
      .map((s) => s.organisationName);

  it("matches name words, town, county, route and rating", () => {
    expect(find({ organisationName: "national BALLET" })).toEqual([
      "English National Ballet",
    ]);
    expect(find({ towns: ["glasgow"] })).toHaveLength(2);
    expect(find({ counties: ["Gloucestershire"] })).toEqual([
      "Alexander House Care Home - Cheltenham",
    ]);
    expect(find({ ratings: ["B"] }).sort()).toEqual([
      "Akaal Transport Ltd",
      "Alexander House Care Home - Cheltenham",
      "NETLIGHT CONSULTING LIMITED",
    ]);
    expect(find({ routes: ["creative"] })).toHaveLength(3);
  });

  it("needs route and rating on the same licence", () => {
    expect(find({ routes: ["Skilled Worker"], ratings: ["B"] }).sort()).toEqual(
      ["Akaal Transport Ltd", "Alexander House Care Home - Cheltenham"],
    );
  });
});

const rows = (...r: string[]) => [COLUMNS.join(","), ...r].join("\n");

describe("diff", () => {
  const prev = parseRegister(
    rows(
      "Acme Ltd,London,,Worker (A rating),Skilled Worker",
      "Gone Ltd,Leeds,,Worker (A rating),Skilled Worker",
      "Routes Ltd,York,,Worker (A rating),Skilled Worker",
      "Same Ltd,Bath,,Worker (A rating),Skilled Worker",
    ),
  );
  const cur = parseRegister(
    rows(
      "ACME LTD, london ,,Worker (B rating),Skilled Worker",
      "Routes Ltd,York,,Worker (A rating),Skilled Worker",
      "Routes Ltd,York,,Temporary Worker (A rating),Creative Worker",
      "Same Ltd,Bath,,Worker (A rating),Skilled Worker",
      "New Ltd,Hull,,Worker (A rating),Scale-up",
    ),
  );

  it("finds added, removed, rating and route changes", () => {
    const d = diffRegisters(prev, cur);
    expect(
      d.map((c) => [
        c.changeType,
        (c.current ?? c.previous)!.organisationName,
        c.changes,
        c.downgraded,
      ]),
    ).toEqual([
      ["added", "New Ltd", ["Newly licensed"], false],
      ["ratingChanged", "ACME LTD", ["Skilled Worker (Worker): A → B"], true],
      [
        "routesChanged",
        "Routes Ltd",
        ["Route added: Creative Worker (Temporary Worker), A"],
        false,
      ],
      ["removed", "Gone Ltd", ["Removed from the register"], false],
    ]);
  });

  const memoryKv = () => {
    const m = new Map<string, unknown>();
    return {
      m,
      getValue: async <T>(k: string) => (m.get(k) as T) ?? null,
      setValue: async (k: string, v: unknown) => void m.set(k, v),
    };
  };

  it("round-trips a gzipped snapshot", async () => {
    const kv = memoryKv();
    const snap: Snapshot = {
      sourceUrl: "u",
      registerDate: "2026-11-01",
      savedAt: SCRAPED,
      csv: CSV,
    };
    await saveSnapshot(kv, "h", snap);
    expect(JSON.stringify(kv.m.get("SNAPSHOT-h")).length).toBeLessThan(
      CSV.length,
    );
    expect(await loadSnapshot(kv, "h")).toEqual(snap);
    expect(await loadSnapshot(kv, "other")).toBeNull();
  });

  const deps = (
    csvs: Record<string, string>,
    kv: ReturnType<typeof memoryKv>,
    loc: CsvLocation,
    out: SponsorRecord[],
    budget = Infinity,
  ): RunDeps => ({
    locate: async () => loc,
    download: async (l) => csvs[l.url]!,
    loadSnapshot: () => loadSnapshot(kv, "h"),
    saveSnapshot: (s) => saveSnapshot(kv, "h", s),
    emit: async (r) => (out.length < budget ? (out.push(r), true) : false),
    now: () => new Date(SCRAPED),
  });

  it("saves a baseline, then outputs filtered changes and advances", async () => {
    const kv = memoryKv();
    const csvs = {
      a: rows(
        "Acme Ltd,London,,Worker (A rating),Skilled Worker",
        "Gone Ltd,Leeds,,Worker (A rating),Skilled Worker",
      ),
      b: rows(
        "Acme Ltd,London,,Worker (B rating),Skilled Worker",
        "New Ltd,Hull,,Worker (A rating),Scale-up",
      ),
    };
    const locA = { ...LOC, url: "a", registerDate: "2026-11-01" };
    const locB = { ...LOC, url: "b" };
    const input = normalizeInput({ mode: "changes" });
    const out: SponsorRecord[] = [];

    const s1 = await runRegister(input, deps(csvs, kv, locA, out));
    expect(s1).toMatchObject({ baseline: true, emitted: 0, sponsors: 2 });

    const s2 = await runRegister(input, deps(csvs, kv, locA, out));
    expect(s2).toMatchObject({ unchanged: true, emitted: 0 });

    const s3 = await runRegister(
      normalizeInput({
        mode: "changes",
        changeTypes: ["ratingChanged", "removed"],
      }),
      deps(csvs, kv, locB, out),
    );
    expect(s3).toMatchObject({
      emitted: 2,
      snapshotSaved: true,
      previousRegisterDate: "2026-11-01",
      changeCounts: { ratingChanged: 1, removed: 1 },
    });
    expect(out[0]).toMatchObject({
      changeType: "ratingChanged",
      organisationName: "Acme Ltd",
      ratings: ["B"],
      previousRatings: ["A"],
      downgraded: true,
      previousRegisterDate: "2026-11-01",
      registerDate: "2026-11-02",
    });
    expect(out[1]).toMatchObject({
      changeType: "removed",
      organisationName: "Gone Ltd",
      routes: [],
      previousRoutes: ["Skilled Worker"],
    });
    expect((await loadSnapshot(kv, "h"))?.sourceUrl).toBe("b");
  });

  it("keeps the snapshot when not every change was output", async () => {
    const kv = memoryKv();
    const csvs = {
      a: rows("Acme Ltd,London,,Worker (A rating),Skilled Worker"),
      b: rows(
        "Acme Ltd,London,,Worker (B rating),Skilled Worker",
        "New Ltd,Hull,,Worker (A rating),Scale-up",
      ),
    };
    const input = normalizeInput({ mode: "changes" });
    await runRegister(input, deps(csvs, kv, { ...LOC, url: "a" }, []));
    const out: SponsorRecord[] = [];
    const s = await runRegister(
      input,
      deps(csvs, kv, { ...LOC, url: "b" }, out, 1),
    );
    expect(s).toMatchObject({
      emitted: 1,
      stopReason: "budget",
      snapshotSaved: false,
    });
    expect((await loadSnapshot(kv, "h"))?.sourceUrl).toBe("a");
  });
});

describe("search run", () => {
  it("emits matching sponsors up to maxItems", async () => {
    const out: SponsorRecord[] = [];
    const stats = await runRegister(
      normalizeInput({ towns: ["London"], maxItems: 3 }),
      {
        locate: async () => LOC,
        download: async () => CSV,
        emit: async (r) => (out.push(r), true),
        now: () => new Date(SCRAPED),
      },
    );
    expect(stats).toMatchObject({
      sponsors: 18,
      emitted: 3,
      stopReason: "maxItems",
    });
    expect(stats.matching).toBeGreaterThan(3);
    expect(out[0]).toMatchObject({
      changeType: null,
      townCity: "London",
      registerDate: "2026-11-02",
      sourceUrl: LOC.url,
      scrapedAt: SCRAPED,
      downgraded: null,
    });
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
    headers: { get: (n: string) => headers[n] ?? null },
    text: async () => body,
  });

  it("sends the honest UA and retries 429/5xx", async () => {
    const calls: Record<string, string>[] = [];
    const queue = [
      res(429, "", { "retry-after": "2" }),
      res(503, ""),
      res(200, JSON.stringify(content)),
    ];
    const fetch: FetchLike = async (_u, init) => (
      calls.push(init.headers),
      queue.shift()!
    );
    const sleeps: number[] = [];
    const c = new GovUkClient({
      fetch,
      sleep: async (ms) => void sleeps.push(ms),
    });
    const loc = await c.currentCsv();
    expect(loc.registerDate).toBe("2026-11-02");
    expect(calls[0]!["user-agent"]).toBe(USER_AGENT);
    expect(USER_AGENT).not.toMatch(/Mozilla|Chrome/);
    expect(sleeps[0]).toBe(2000);
    expect(c.requests).toBe(3);
  });

  it("does not retry a 404", async () => {
    const c = new GovUkClient({
      fetch: async () => res(404, "nope"),
      sleep: async () => {},
    });
    await expect(c.get("u", "text/csv")).rejects.toBeInstanceOf(HttpError);
    expect(c.requests).toBe(1);
  });
});
