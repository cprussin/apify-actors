import { readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { buildLookups, regionCode } from "../src/codebooks.js";
import { gunzipIfNeeded, robotsAllows } from "../src/http.js";
import {
  InputError,
  normalizeInput,
  parseSince,
  type NormalizedInput,
} from "../src/input.js";
import {
  ItemSplitter,
  regionCodes,
  toRecord,
  website,
  type ApiVacancy,
  type VacancyRecord,
} from "../src/mpsv.js";
import { monthlySalary, OLDER_STREAK_STOP, runVacancies } from "../src/run.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const feedText = fixture("feed.json");
const items = (JSON.parse(feedText) as { polozky: ApiVacancy[] }).polozky;
const lookups = buildLookups(JSON.parse(fixture("codebooks.json")));
const SCRAPED = "2026-11-02T12:00:00.000Z";
const NOW = new Date("2026-11-02T12:00:00Z");
const byId = (id: number): ApiVacancy => items.find((v) => v.portalId === id)!;

/** Splits text into chunks of `size` characters. */
async function* chunks(text: string, size: number): AsyncGenerator<string> {
  for (let i = 0; i < text.length; i += size) yield text.slice(i, i + size);
}

async function run(
  raw: Parameters<typeof normalizeInput>[0],
  text = feedText,
  emitOk = () => true,
) {
  const input = normalizeInput(raw, NOW);
  const out: VacancyRecord[] = [];
  const stats = await runVacancies(input, {
    lookups,
    feed: chunks(text, 4096),
    emit: async (r) => (emitOk() ? (out.push(r), true) : false),
    now: () => NOW,
  });
  return { input, out, stats, ids: out.map((r) => r.id) };
}

describe("ItemSplitter", () => {
  it("yields each item regardless of chunk boundaries", () => {
    for (const size of [1, 7, 333, 1 << 20]) {
      const s = new ItemSplitter();
      const got: unknown[] = [];
      for (let i = 0; i < feedText.length; i += size)
        for (const t of s.push(feedText.slice(i, i + size)))
          got.push(JSON.parse(t));
      expect(got, `chunk ${size}`).toEqual(items);
    }
  });

  it("ignores braces and escaped quotes inside strings", () => {
    const doc = JSON.stringify({
      polozky: [{ a: 'x}{[]"\\', b: [{ c: 1 }] }, { a: "}" }],
    });
    const s = new ItemSplitter();
    const got = [...doc].flatMap((c) => s.push(c)).map((t) => JSON.parse(t));
    expect(got).toEqual([{ a: 'x}{[]"\\', b: [{ c: 1 }] }, { a: "}" }]);
  });
});

describe("toRecord", () => {
  it("maps an address vacancy with names from the code lists", () => {
    expect(toRecord(byId(67306806), lookups, SCRAPED)).toEqual({
      id: "67306806",
      referenceNumber: "35123347794",
      title: "Kadeřníci",
      iscoCode: "5141",
      iscoName: "Kadeřníci",
      salaryFrom: 23000,
      salaryTo: null,
      salaryUnit: "month",
      salaryCurrency: "CZK",
      positions: 3,
      hoursPerWeek: 38.75,
      shifts: "Dvousměnný provoz",
      employmentTypes: ["Pracovní poměr - plný úvazek"],
      minEducation: "Střední odborné (vyučen)",
      startDate: "2026-11-15",
      endDate: null,
      employerName: "Spectre Invest s.r.o.",
      employerIco: "10718966",
      employerWebsite: null,
      workplaceName: "Spectre Invest s.r.o. /Libušská/",
      workplaceType: "address",
      street: "Libušská 12/189",
      postcode: "14200",
      municipality: "Praha",
      municipalityCode: "554782",
      district: "území Hlavního města Prahy",
      districts: [],
      region: "Hlavní město Praha",
      regionCode: "19",
      regionNuts3: "CZ010",
      addressText: null,
      foreignersNonEuAllowed: true,
      blueCard: false,
      employeeCard: true,
      asylumHoldersSuitable: false,
      isAgency: false,
      publicSector: false,
      insertedAt: "2026-10-31",
      changedAt: "2026-11-01T15:40:38.377Z",
      expiresAt: null,
      scrapedAt: SCRAPED,
    });
  });

  it("resolves districts, municipality-only and missing workplaces", () => {
    const multi = toRecord(byId(67299105), lookups, SCRAPED);
    expect(multi).toMatchObject({
      workplaceType: "districts",
      municipality: null,
      districts: [
        "Náchod",
        "Rychnov nad Kněžnou",
        "Hradec Králové",
        "Jičín",
        "Trutnov",
      ],
      regionCode: "86",
      region: "Královéhradecký kraj",
      salaryFrom: 28000,
      salaryTo: 40000,
      employerWebsite: "https://www.mmhallinto.cz/",
    });
    expect(toRecord(byId(67280011), lookups, SCRAPED)).toMatchObject({
      workplaceType: "municipality",
      municipality: "Děčín",
      district: "Děčín",
      regionCode: "60",
      salaryUnit: "hour",
      salaryFrom: 200,
    });
    expect(toRecord(byId(67280471), lookups, SCRAPED)).toMatchObject({
      isAgency: true,
      municipality: "Rakovník",
      regionCode: "27",
    });
    expect(toRecord(byId(67306145), lookups, SCRAPED)).toMatchObject({
      employerName: null,
      employerIco: null,
      workplaceType: null,
      region: null,
      regionCode: null,
      iscoName: "Manipulační dělníci ve výrobě",
    });
  });

  it("works without code lists", () => {
    const empty = buildLookups({});
    const r = toRecord(byId(67280011), empty, SCRAPED);
    expect(r.municipalityCode).toBe("562335");
    expect(r.municipality).toBeNull();
    expect(r.iscoName).toBeNull();
    expect(regionCodes(byId(67306806), empty)).toEqual(["19"]);
  });

  it("normalizes websites", () => {
    expect(website("https://")).toBeNull();
    expect(website("www.example.cz")).toBe("https://www.example.cz/");
    expect(website("http://a.cz/x")).toBe("http://a.cz/x");
    expect(website(null)).toBeNull();
  });
});

describe("normalizeInput", () => {
  it("applies defaults", () => {
    expect(normalizeInput({}, NOW)).toEqual({
      regions: [],
      iscoCodes: [],
      keywords: [],
      foreignerEligibleOnly: false,
      maxItems: 1000,
      warnings: [],
    } satisfies NormalizedInput);
  });

  it("resolves filters", () => {
    const n = normalizeInput(
      {
        regions: ["19", "CZ064", "Zlínský kraj", "moravskoslezsky", "Atlantis"],
        iscoCodes: ["5141", "CzIsco/93", "x"],
        keywords: ["Svářeč"],
        minSalary: "30000",
        changedSince: "2 days",
        foreignerEligibleOnly: true,
        maxItems: 60000,
      },
      NOW,
    );
    expect(n.regions).toEqual(["19", "116", "141", "132"]);
    expect(n.iscoCodes).toEqual(["5141", "93"]);
    expect(n.keywords).toEqual(["svarec"]);
    expect(n.minSalary).toBe(30000);
    expect(n.changedSince).toBe("2026-10-31T12:00:00.000Z");
    expect(n.maxItems).toBe(50000);
    expect(n.warnings).toHaveLength(3);
  });

  it("rejects bad input", () => {
    expect(() => normalizeInput({ regions: ["Atlantis"] })).toThrow(InputError);
    expect(() => normalizeInput({ iscoCodes: ["abc"] })).toThrow(InputError);
    expect(() => normalizeInput({ changedSince: "yesterday" })).toThrow(
      InputError,
    );
    expect(() => normalizeInput({ minSalary: "lots" })).toThrow(InputError);
  });

  it("parses dates as Czech time", () => {
    expect(parseSince("2026-11-01", NOW)).toBe("2026-10-31T23:00:00.000Z");
    expect(parseSince("2026-07-01T08:30", NOW)).toBe(
      "2026-07-01T06:30:00.000Z",
    );
    expect(parseSince("2026-11-01T10:00:00Z", NOW)).toBe(
      "2026-11-01T10:00:00.000Z",
    );
    expect(parseSince("12 hours", NOW)).toBe("2026-11-02T00:00:00.000Z");
    expect(parseSince("1w", NOW)).toBe("2026-10-26T12:00:00.000Z");
    expect(parseSince("2026-02-30", NOW)).toBeNull();
    expect(parseSince("3 fortnights", NOW)).toBeNull();
  });

  it("matches regions by name", () => {
    expect(regionCode("Praha")).toBe("19");
    expect(regionCode("Kraj/108")).toBe("108");
    expect(regionCode("kraj")).toBeNull();
  });
});

describe("runVacancies", () => {
  it("emits every vacancy in feed order", async () => {
    const { ids, stats } = await run({});
    expect(ids).toEqual(items.map((v) => String(v.portalId)));
    expect(stats).toEqual({ scanned: 6, emitted: 6, stopReason: "end" });
  });

  it("stops at maxItems and on the charge limit", async () => {
    expect((await run({ maxItems: 2 })).stats).toEqual({
      scanned: 2,
      emitted: 2,
      stopReason: "maxItems",
    });
    let n = 0;
    const r = await run({}, feedText, () => ++n <= 3);
    expect(r.stats).toMatchObject({ emitted: 3, stopReason: "budget" });
  });

  it("filters by region, profession, salary, keyword and foreigners", async () => {
    expect((await run({ regions: ["86", "60"] })).ids).toEqual([
      "67299105",
      "67280011",
    ]);
    expect((await run({ iscoCodes: ["93", "514"] })).ids).toEqual([
      "67306806",
      "67306145",
    ]);
    // Hourly 200 CZK x 40 h x 52 / 12 = 34,667 CZK/month.
    expect((await run({ minSalary: 34000 })).ids).toEqual([
      "67299105",
      "67280011",
      "67306145",
    ]);
    expect((await run({ keywords: ["ZEDNIK", "aspo"] })).ids).toEqual([
      "67299105",
      "67280471",
    ]);
    expect(
      (await run({ foreignerEligibleOnly: true })).ids.includes("67280011"),
    ).toBe(false);
  });

  it("stops reading once vacancies are older than changedSince", async () => {
    const old = items.at(-1)!;
    const many = Array.from({ length: OLDER_STREAK_STOP + 50 }, (_, i) => ({
      ...old,
      portalId: i,
    }));
    const text = JSON.stringify({ polozky: [...items, ...many] });
    const r = await run({ changedSince: "2026-10-30T12:00:00Z" }, text);
    expect(r.ids).toEqual(["67306806", "67306807", "67299105", "67280011"]);
    expect(r.stats).toEqual({
      scanned: 6 + OLDER_STREAK_STOP - 2,
      emitted: 4,
      stopReason: "changedSince",
    });
  });

  it("computes monthly salary", () => {
    const r = toRecord(byId(67280011), lookups, SCRAPED);
    expect(monthlySalary(r)).toBe(34667);
    expect(monthlySalary({ ...r, salaryFrom: null })).toBeNull();
  });
});

describe("http helpers", () => {
  it("reads robots.txt rules", () => {
    expect(robotsAllows("User-Agent: *\nDisallow:", "/od/soubory/x")).toBe(
      true,
    );
    expect(robotsAllows("User-agent: *\nDisallow: /od/", "/od/soubory/x")).toBe(
      false,
    );
    expect(
      robotsAllows("User-agent: Googlebot\nDisallow: /\n", "/od/soubory/x"),
    ).toBe(true);
  });

  it("gunzips only gzip streams", async () => {
    const read = async (s: Readable) => {
      const out: Buffer[] = [];
      for await (const b of s) out.push(b as Buffer);
      return Buffer.concat(out).toString("utf8");
    };
    const gz = gzipSync(Buffer.from(feedText));
    const half = Math.floor(gz.length / 2);
    expect(
      await read(
        await gunzipIfNeeded(
          Readable.from([gz.subarray(0, half), gz.subarray(half)]),
        ),
      ),
    ).toBe(feedText);
    expect(
      await read(await gunzipIfNeeded(Readable.from([Buffer.from("{}")]))),
    ).toBe("{}");
  });
});
