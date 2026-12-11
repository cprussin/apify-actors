import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  diffSnapshots,
  nextSnapshot,
  type ChangeRow,
  type Snapshot,
} from "../src/diff.js";
import {
  dedupe,
  eventId,
  finalize,
  type ParsedRelease,
  type ReleaseEvent,
  type SourceId,
} from "../src/events.js";
import {
  Http,
  robotsFromResponse,
  RobotsBlockedError,
  USER_AGENT,
  type FetchLike,
} from "../src/http.js";
import { foldLine, toIcs } from "../src/ics.js";
import { indicatorKey, INDICATOR_KEYS } from "../src/indicators.js";
import { InputError, normalizeInput, type RawInput } from "../src/input.js";
import {
  monthsAfterPeriod,
  normalizePeriod,
  previousQuarter,
} from "../src/period.js";
import { Robots } from "../src/robots.js";
import {
  matches,
  runCalendar,
  selectSources,
  type RunDeps,
} from "../src/run.js";
import { parseAbs } from "../src/sources/abs.js";
import { parseBea, trailingPeriod } from "../src/sources/bea.js";
import { parseCensus } from "../src/sources/census.js";
import {
  EUROSTAT_ATTRIBUTION,
  eurostatChunks,
  parseEurostat,
} from "../src/sources/eurostat.js";
import { parseFomc } from "../src/sources/fomc.js";
import {
  monthsBetween,
  SOURCE_DEFS,
  type SourceDef,
} from "../src/sources/index.js";
import { parseOmbPage, parseOmbPdf } from "../src/sources/omb.js";
import { parseOns } from "../src/sources/ons.js";
import { parseStatcan } from "../src/sources/statcan.js";
import { fromLocal, fromUtc, parseClock, zonedToUtc } from "../src/time.js";

const path = (name: string) => new URL(`./fixtures/${name}`, import.meta.url);
const fixture = (name: string): string => readFileSync(path(name), "utf8");
const bytes = (name: string) => new Uint8Array(readFileSync(path(name)));
const FETCHED = "2026-11-06T12:00:00.000Z";
const events = (rs: ParsedRelease[]): ReleaseEvent[] =>
  rs.map((r) => finalize(r, FETCHED)!).filter(Boolean);
const find = (es: ReleaseEvent[], ind: string, date: string) =>
  es.find((e) => e.indicator === ind && e.scheduledDate === date);

// ------------------------------------------------------------------ time

describe("timezone normalization", () => {
  it("converts local release times to ISO with offset and UTC", () => {
    expect(fromLocal("2026-11-13", "08:30", "America/New_York")).toEqual({
      scheduledDate: "2026-11-13",
      scheduledTime: "08:30",
      timezone: "America/New_York",
      scheduledAt: "2026-11-13T08:30:00-05:00",
      scheduledAtUtc: "2026-11-13T13:30:00.000Z",
    });
    // Summer time.
    expect(
      fromLocal("2026-07-15", "08:30", "America/New_York").scheduledAt,
    ).toBe("2026-07-15T08:30:00-04:00");
    expect(
      fromLocal("2026-06-17", "07:00", "Europe/London").scheduledAtUtc,
    ).toBe("2026-06-17T06:00:00.000Z");
  });

  it("handles DST change days", () => {
    // US clocks go forward 2026-03-08 and back 2026-11-01 at 02:00.
    expect(
      fromLocal("2026-03-08", "08:30", "America/New_York").scheduledAt,
    ).toBe("2026-03-08T08:30:00-04:00");
    expect(
      fromLocal("2026-03-07", "08:30", "America/New_York").scheduledAt,
    ).toBe("2026-03-07T08:30:00-05:00");
    expect(
      fromLocal("2026-11-01", "08:30", "America/New_York").scheduledAt,
    ).toBe("2026-11-01T08:30:00-05:00");
    expect(zonedToUtc("2026-10-25", "07:00", "Europe/London")).toBe(
      Date.parse("2026-10-25T07:00:00Z"),
    );
    // Sydney: AEDT (+11) in December, AEST (+10) in June.
    expect(
      fromUtc("2026-12-01T00:30:00Z", "Australia/Sydney")!.scheduledAt,
    ).toBe("2026-12-01T11:30:00+11:00");
    expect(
      fromUtc("2026-06-01T01:30:00Z", "Australia/Sydney")!.scheduledAt,
    ).toBe("2026-06-01T11:30:00+10:00");
  });

  it("keeps date-only releases without a time", () => {
    expect(fromLocal("2026-12-01", null, "Europe/London")).toMatchObject({
      scheduledAt: "2026-12-01",
      scheduledTime: null,
      scheduledAtUtc: null,
    });
  });

  it("parses clock strings", () => {
    expect(parseClock("8:30 AM")).toBe("08:30");
    expect(parseClock("10:00 a.m.")).toBe("10:00");
    expect(parseClock("2:00 pm")).toBe("14:00");
    expect(parseClock("12:00 PM")).toBe("12:00");
    expect(parseClock("11:30am AEDT")).toBe("11:30");
    expect(parseClock("noon")).toBe("12:00");
    expect(parseClock("TBD")).toBeNull();
  });
});

describe("reference periods", () => {
  it("normalizes common forms", () => {
    expect(normalizePeriod("October 2026")).toBe("2026-10");
    expect(normalizePeriod("third quarter 2026")).toBe("2026-Q3");
    expect(normalizePeriod("3rd Quarter 2026")).toBe("2026-Q3");
    expect(normalizePeriod("Fourth Quarter 2026")).toBe("2026-Q4");
    expect(normalizePeriod("4Q'26")).toBe("2026-Q4");
    expect(normalizePeriod("July to September 2026")).toBe("2026-Q3");
    expect(normalizePeriod("Q3/2026")).toBe("2026-Q3");
    expect(normalizePeriod("first half of 2026")).toBe("2026-H1");
    expect(normalizePeriod("2025")).toBe("2025");
    expect(normalizePeriod("2024/2025")).toBe("2024/2025");
    expect(normalizePeriod("  ")).toBeNull();
  });

  it("derives quarters and estimate offsets", () => {
    expect(previousQuarter("2026-11-25")).toBe("2026-Q3");
    expect(previousQuarter("2027-01-29")).toBe("2026-Q4");
    expect(monthsAfterPeriod("2026-Q3", "2026-10-29")).toBe(1);
    expect(monthsAfterPeriod("2026-Q3", "2026-12-23")).toBe(3);
  });
});

// ------------------------------------------------------------------ OMB

describe("OMB PFEI schedule", () => {
  it("finds the schedule PDFs by year", () => {
    const links = parseOmbPage(fixture("omb-page.html"));
    expect(links.get(2027)).toBe(
      "https://www.whitehouse.gov/wp-content/uploads/2026/10/FY2027-PFEI.pdf",
    );
    expect(links.get(2026)).toMatch(/pfei_schedule_release_dates_cy2026\.pdf$/);
  });

  it("parses the 2027 PDF (guard: the layout still yields every row)", async () => {
    const rows = events(await parseOmbPdf(bytes("omb-2027.pdf"), 2027, "u"));
    // 7 BLS + 12 Census + 5 BEA + 2 Fed indicators; a layout change that
    // drops rows must fail CI rather than silently shrink the calendar.
    expect(rows.length).toBeGreaterThanOrEqual(240);
    const bls = rows.filter((r) => r.agency === "BLS");
    expect(bls.length).toBe(72);
    const cpi = find(rows, "cpi", "2027-01-13")!;
    expect(cpi).toMatchObject({
      agency: "BLS",
      releaseName: "Consumer Price Index",
      referencePeriod: "2026-12",
      scheduledAt: "2027-01-13T08:30:00-05:00",
      scheduledAtUtc: "2027-01-13T13:30:00.000Z",
      timeSource: "omb-default",
      source: "omb",
    });
    expect(
      bls.filter((r) => r.indicator === "employment-situation"),
    ).toHaveLength(12);
    expect(find(rows, "employment-situation", "2027-07-02")).toBeTruthy();
    expect(
      find(rows, "productivity-costs", "2027-02-04")!.referencePeriod,
    ).toBe("2026-Q4");
    expect(find(rows, "eci", "2027-04-30")!.referencePeriod).toBe("2027-Q1");
    expect(find(rows, "gdp", "2027-01-28")).toMatchObject({
      agency: "BEA",
      referencePeriod: "2026-Q4",
      timeSource: "agency-standard",
    });
    expect(find(rows, "new-home-sales", "2027-01-27")!.scheduledTime).toBe(
      "10:00",
    );
    expect(
      find(rows, "industrial-production", "2027-01-15")!.scheduledTime,
    ).toBe("09:15");
    expect(find(rows, "trade", "2027-01-07")).toBeTruthy();
    expect(find(rows, "durable-goods", "2027-01-27")!.releaseName).toBe(
      "Advance Report on Durable Goods - Manufacturers' Shipments, Inventories, and Orders",
    );
    expect(find(rows, "qfr-manufacturing", "2027-03-22")!.referencePeriod).toBe(
      "2026-Q4",
    );
    // USDA and EIA rows are not covered.
    expect(rows.some((r) => /Cattle|Natural Gas/.test(r.releaseName))).toBe(
      false,
    );
  });

  it("parses the scanned 2026 PDF", async () => {
    const rows = events(await parseOmbPdf(bytes("omb-2026.pdf"), 2026, "u"));
    expect(rows.length).toBeGreaterThanOrEqual(240);
    expect(rows.filter((r) => r.agency === "BLS")).toHaveLength(72);
    expect(find(rows, "cpi", "2026-11-10")!.referencePeriod).toBe("2026-10");
    expect(
      find(rows, "employment-situation", "2026-12-04")!.referencePeriod,
    ).toBe("2026-11");
    expect(find(rows, "ppi", "2026-11-13")).toBeTruthy();
    expect(find(rows, "gdp", "2026-11-25")!.referencePeriod).toBe("2026-Q3");
    expect(find(rows, "eci", "2026-10-30")!.referencePeriod).toBe("2026-Q3");
  });
});

// ------------------------------------------------------------------ agency pages

describe("Census calendar", () => {
  const rows = events(parseCensus(fixture("census-listview.html")));
  it("parses dates, times and periods", () => {
    expect(rows.length).toBe(17);
    expect(rows[0]).toMatchObject({
      agency: "CENSUS",
      releaseName: "Construction Spending (Construction Put in Place)",
      indicator: "construction-spending",
      referencePeriod: "2026-11",
      scheduledAt: "2027-01-04T10:00:00-05:00",
      timeSource: "published",
    });
    expect(find(rows, "retail-sales", "2027-01-15")!.scheduledTime).toBe(
      "08:30",
    );
    expect(rows.some((r) => r.referencePeriod === "2026-Q4")).toBe(true);
  });
});

describe("BEA schedule", () => {
  it("parses the schedule table", () => {
    const rows = events(parseBea(fixture("bea-schedule.html")));
    expect(rows).toHaveLength(11);
    expect(find(rows, "gdp", "2026-11-25")).toMatchObject({
      releaseName:
        "GDP (Second Estimate) and Corporate Profits, 3rd Quarter 2026",
      referencePeriod: "2026-Q3",
      scheduledAt: "2026-11-25T08:30:00-05:00",
    });
    expect(find(rows, "personal-income", "2026-12-23")!.referencePeriod).toBe(
      "2026-11",
    );
    expect(
      rows.find((r) => r.releaseName.startsWith("GDP by County"))!.indicator,
    ).toBeNull();
  });

  it("rolls into the next year", () => {
    const html = `<table id="release-schedule-table"><tr><th>Year 2026</th></tr>
      <tr><td><div class="release-date">December 23</div><small>8:30 AM</small></td><td class="release-title">Personal Income and Outlays, November 2026</td></tr>
      <tr><td><div class="release-date">January 7</div><small>8:30 AM</small></td><td class="release-title">U.S. International Trade in Goods and Services, November 2026</td></tr></table>`;
    expect(parseBea(html).map((r) => "date" in r.when && r.when.date)).toEqual([
      "2026-12-23",
      "2027-01-07",
    ]);
    expect(trailingPeriod("X, 3rd Quarter 2026")).toBe("3rd Quarter 2026");
  });
});

describe("FOMC calendar", () => {
  const rows = events(parseFomc(fixture("fomc-calendars.html")));
  it("emits one decision per scheduled meeting at 2 p.m. ET", () => {
    expect(rows.filter((r) => r.scheduledDate.startsWith("2026"))).toHaveLength(
      8,
    );
    expect(rows.filter((r) => r.scheduledDate.startsWith("2027"))).toHaveLength(
      8,
    );
    const dec = find(rows, "fomc-decision", "2026-12-09")!;
    expect(dec).toMatchObject({
      agency: "FED",
      scheduledAt: "2026-12-09T14:00:00-05:00",
      scheduledAtUtc: "2026-12-09T19:00:00.000Z",
      timeSource: "agency-standard",
    });
    expect(dec.releaseName).toMatch(/Summary of Economic Projections/);
    expect(find(rows, "fomc-decision", "2026-10-28")!.releaseName).not.toMatch(
      /Projections/,
    );
  });

  it("handles meetings spanning two months and skips notation votes", () => {
    const html = `<h4><a id="1">2024 FOMC Meetings</a></h4>
      <div class="fomc-meeting__month"><strong>Apr/May</strong></div>
      <div class="fomc-meeting__date">30-1</div>
      <div class="fomc-meeting__month"><strong>August</strong></div>
      <div class="fomc-meeting__date">22 (notation vote)</div>`;
    const r = parseFomc(html);
    expect(r).toHaveLength(1);
    expect(r[0]!.when).toMatchObject({ date: "2024-05-01" });
  });
});

describe("ONS release API", () => {
  const page = parseOns(JSON.parse(fixture("ons-releases.json")));
  const rows = events(page.releases);
  it("drops time-series duplicates and maps statuses", () => {
    expect(page.count).toBe(19);
    expect(rows.some((r) => /time series/.test(r.releaseName))).toBe(false);
    expect(rows).toHaveLength(13);
    expect(find(rows, "cpi", "2026-11-18")).toMatchObject({
      referencePeriod: "2026-10",
      scheduledAt: "2026-11-18T07:00:00+00:00",
      status: "confirmed",
      sourceUrl: expect.stringMatching(
        /^https:\/\/www\.ons\.gov\.uk\/releases\//,
      ),
    });
    expect(find(rows, "gdp", "2026-11-12")!.referencePeriod).toBe("2026-Q3");
    expect(find(rows, "gdp-monthly", "2026-11-12")!.referencePeriod).toBe(
      "2026-09",
    );
    expect(
      find(rows, "construction-output", "2026-11-12")!.referencePeriod,
    ).toBe("2026-09");
    expect(
      rows.filter((r) => r.status === "provisional").length,
    ).toBeGreaterThan(0);
  });

  it("converts UTC to UK summer time", () => {
    expect(find(rows, "cpi", "2026-06-17")!.scheduledAt).toBe(
      "2026-06-17T07:00:00+01:00",
    );
  });
});

describe("Statistics Canada", () => {
  it("parses the two-week calendar without contact details", () => {
    const rows = events(parseStatcan(fixture("statcan-cal2.html")));
    expect(rows.length).toBe(16);
    expect(find(rows, "labour-force-survey", "2026-11-06")).toMatchObject({
      releaseName: "Labour Force Survey, October 2026",
      referencePeriod: "2026-10",
      scheduledAt: "2026-11-06T08:30:00-05:00",
      timeSource: "agency-standard",
    });
    expect(find(rows, "trade", "2026-11-04")).toBeTruthy();
    expect(JSON.stringify(rows)).not.toMatch(/Contact|\d{3}-\d{3}-\d{4}/);
  });

  it("dates December days in a range ending in January", () => {
    const html = `<div class="upcoming"><h2>December 28<span> to </span>January 8, 2027</h2>
      <h3 class="hd1">December&#160;30</h3><ol><li><div class="rtitle">Payroll employment, earnings and hours, <span class="refper">October 2026</span></div></li></ol>
      <h3 class="hd1">January&#160;8</h3><ol><li><div class="rtitle">Labour Force Survey, <span class="refper">December 2026</span></div></li></ol></div>`;
    const r = events(parseStatcan(html));
    expect(r.map((e) => e.scheduledDate)).toEqual(["2026-12-30", "2027-01-08"]);
    expect(r.map((e) => e.indicator)).toEqual([
      "payroll-employment",
      "labour-force-survey",
    ]);
  });
});

describe("ABS future releases", () => {
  it("parses releases with Canberra times", () => {
    const url =
      "https://www.abs.gov.au/release-calendar/future-releases/202612";
    const rows = events(parseAbs(fixture("abs-202612.html"), url));
    expect(rows).toHaveLength(10);
    const gdp = rows.find((r) => r.indicator === "gdp")!;
    expect(gdp).toMatchObject({
      country: "AU",
      releaseName:
        "Australian National Accounts: National Income, Expenditure and Product",
      referencePeriod: "2026-09",
      timezone: "Australia/Sydney",
      timeSource: "published",
      sourceUrl: url,
    });
    expect(gdp.scheduledAt).toMatch(/T11:30:00\+11:00$/);
    expect(rows.some((r) => r.indicator === "building-approvals")).toBe(true);
  });
});

describe("Eurostat release calendar", () => {
  const body = fixture("eurostat-202612.json");
  const rows = events(parseEurostat(body));

  it("maps the December 2026 euro indicators", () => {
    expect(rows).toHaveLength(16);
    expect(rows.every((r) => r.indicator)).toBe(true);
    expect(new Set(rows.map((r) => r.indicator)).size).toBe(16);
    expect(find(rows, "hicp-flash", "2026-12-01")).toMatchObject({
      country: "EA",
      agency: "EUROSTAT",
      agencyName: "Eurostat",
      referencePeriod: "2026-11",
      timezone: "Europe/Luxembourg",
      scheduledTime: "11:00",
      scheduledAt: "2026-12-01T11:00:00+01:00",
      scheduledAtUtc: "2026-12-01T10:00:00.000Z",
      timeSource: "agency-standard",
      status: "confirmed",
      source: "eurostat",
      sourceName: EUROSTAT_ATTRIBUTION,
      sourceRecordId: "22494589",
      sourceUrl:
        "https://ec.europa.eu/eurostat/news/release-calendar#event-title-22494589",
      eventId: "ea:hicp-flash:2026-11",
    });
    expect(find(rows, "hicp-flash", "2026-12-01")!.datasetCodes).toContain(
      "prc_hicp_manr",
    );
    expect(find(rows, "gdp", "2026-12-07")!.referencePeriod).toBe("2026-Q3");
    expect(find(rows, "job-vacancies", "2026-12-16")!.referencePeriod).toBe(
      "2026-Q3",
    );
    expect(find(rows, "unemployment", "2026-12-02")).toBeTruthy();
    expect(find(rows, "hicp", "2026-12-17")).toBeTruthy();
    expect(find(rows, "govt-bond-yields", "2026-12-11")).toBeTruthy();
  });

  it("reads 11:00 as Luxembourg time, summer included, and flags preliminary", () => {
    const [r] = events(
      parseEurostat(
        JSON.stringify([
          {
            recordid: 1,
            title: "Preliminary flash estimate GDP - EU and euro area",
            start: "2026-07-30T11:00Z",
            period: "Q2/2026",
            euroind: true,
            preliminary: true,
          },
          { title: "Building permits", period: "March 2026 - Q1/2026" },
        ]),
      ),
    );
    expect(r).toMatchObject({
      indicator: "gdp-flash",
      referencePeriod: "2026-Q2",
      scheduledAtUtc: "2026-07-30T09:00:00.000Z",
      status: "provisional",
    });
  });

  it("puts other releases under EU without an indicator", () => {
    const [r] = events(
      parseEurostat(
        JSON.stringify([
          {
            recordid: "9",
            title: "Industrial producer prices, external & total",
            start: "2026-12-04T11:00Z",
            period: "October 2026",
            euroind: false,
          },
        ]),
      ),
    );
    expect(r).toMatchObject({ country: "EU", indicator: null });
  });

  it("treats an empty body as a source error", () => {
    expect(() => parseEurostat("")).toThrow(/Empty/);
    expect(() => parseEurostat("{}")).toThrow(/Unexpected/);
    expect(parseEurostat("[]")).toEqual([]);
  });

  it("splits the window into chunks of at most 31 days", () => {
    expect(eurostatChunks("2026-12-01", "2026-12-31")).toEqual([
      ["2026-12-01", "2027-01-01"],
    ]);
    expect(eurostatChunks("2026-11-28", "2027-01-31")).toEqual([
      ["2026-11-28", "2026-12-29"],
      ["2026-12-29", "2027-01-29"],
      ["2027-01-29", "2027-02-01"],
    ]);
  });
});

describe("indicator keys", () => {
  it("maps titles per country", () => {
    expect(indicatorKey("US", "GDP (Advance Estimate), 3rd Quarter 2026")).toBe(
      "gdp",
    );
    expect(
      indicatorKey("US", "GDP by County and Personal Income by County, 2025"),
    ).toBeNull();
    expect(indicatorKey("GB", "UK Labour Market: November 2026")).toBe(
      "labour-market",
    );
    expect(
      indicatorKey(
        "GB",
        "Labour market in the regions of the UK: November 2026",
      ),
    ).toBeNull();
    expect(indicatorKey("CA", "Consumer Price Index")).toBe("cpi");
    expect(indicatorKey("AU", "Labour Force, Australia")).toBe("labour-force");
    expect(indicatorKey("AU", "Labour Force, Australia, Detailed")).toBe(
      "labour-force-detailed",
    );
  });

  it("input schema lists every indicator key", () => {
    const schema = JSON.parse(
      readFileSync(
        new URL("../.actor/input_schema.json", import.meta.url),
        "utf8",
      ),
    ) as { properties: { indicators: { items: { enum: string[] } } } };
    expect(schema.properties.indicators.items.enum).toEqual(INDICATOR_KEYS);
  });

  it("never fetches bls.gov", () => {
    const src = SOURCE_DEFS.map((s) => s.entryUrl).join(" ");
    expect(src).not.toMatch(/bls\.gov/);
  });
});

// ------------------------------------------------------------------ filters, dedupe, diff

const base: ParsedRelease = {
  country: "US",
  agency: "BLS",
  releaseName: "Consumer Price Index",
  indicator: "cpi",
  referencePeriod: "2026-10",
  when: { date: "2026-11-10", time: "08:30", tz: "America/New_York" },
  timeSource: "omb-default",
  status: "confirmed",
  source: "omb",
  sourceUrl: "https://www.whitehouse.gov/x.pdf",
};
const ev = (o: Partial<ParsedRelease> = {}): ReleaseEvent =>
  finalize({ ...base, ...o }, FETCHED)!;
const input = (r: RawInput = {}) => normalizeInput(r, "2026-11-06");

describe("input", () => {
  it("defaults to the next 30 days", () => {
    expect(input()).toMatchObject({
      mode: "calendar",
      dateFrom: "2026-11-06",
      dateTo: "2026-12-06",
      outputFormat: "dataset",
      maxItems: 1000,
    });
  });

  it("normalizes filters and rejects bad values", () => {
    const i = input({
      countries: ["uk", "US", "XX"],
      agencies: ["bls", "ons"],
      indicators: ["CPI", "nope"],
    });
    expect(i.countries).toEqual(["GB", "US"]);
    expect(i.agencies).toEqual(["BLS", "ONS"]);
    expect(i.indicators).toEqual(["cpi"]);
    expect(i.warnings).toHaveLength(2);
    expect(() => input({ dateFrom: "2026-13-01" })).toThrow(InputError);
    expect(() =>
      input({ dateFrom: "2026-12-01", dateTo: "2026-11-01" }),
    ).toThrow(InputError);
    expect(() => input({ indicators: ["nope"] })).toThrow(InputError);
    expect(() => input({ mode: "x" })).toThrow(InputError);
  });
});

describe("filters", () => {
  it("matches country, agency, indicator and window", () => {
    expect(matches(ev(), input())).toBe(true);
    expect(matches(ev(), input({ countries: ["GB"] }))).toBe(false);
    expect(matches(ev(), input({ agencies: ["BEA"] }))).toBe(false);
    expect(matches(ev(), input({ indicators: ["ppi"] }))).toBe(false);
    expect(matches(ev(), input({ indicators: ["cpi"] }))).toBe(true);
    expect(matches(ev(), input({ dateTo: "2026-11-09" }))).toBe(false);
    const other = ev({ indicator: null, releaseName: "Something else" });
    expect(matches(other, input())).toBe(false);
    expect(matches(other, input({ includeOtherReleases: true }))).toBe(true);
  });

  it("selects only the sources needed", () => {
    const ids = (r: RawInput) => selectSources(input(r)).map((s) => s.id);
    expect(ids({ countries: ["GB"] })).toEqual(["ons"]);
    expect(ids({ agencies: ["BLS"] })).toEqual(["omb"]);
    expect(ids({ agencies: ["CENSUS"] })).toEqual(["omb", "census"]);
    expect(ids({})).toHaveLength(8);
    expect(ids({ countries: ["EU"] })).toEqual(["eurostat"]);
    expect(ids({ countries: ["eurozone"] })).toEqual(["eurostat"]);
    expect(ids({ agencies: ["EUROSTAT"] })).toEqual(["eurostat"]);
  });

  it("lists ABS months in the window", () => {
    expect(monthsBetween("2026-11-06", "2027-01-05")).toEqual([
      "2026-11",
      "2026-12",
      "2027-01",
    ]);
  });
});

describe("dedupe", () => {
  it("prefers agency pages over the OMB schedule", () => {
    const omb = ev({
      agency: "CENSUS",
      indicator: "retail-sales",
      releaseName: "Advance Monthly Sales for Retail and Food Services",
      when: { date: "2027-01-15", time: "08:30", tz: "America/New_York" },
      referencePeriod: "2026-12",
    });
    const census = {
      ...omb,
      source: "census" as SourceId,
      timeSource: "published" as const,
    };
    const out = dedupe([omb, census]);
    expect(out).toHaveLength(1);
    expect(out[0]!.source).toBe("census");
  });

  it("keeps GDP estimates for one quarter apart", () => {
    const a = ev({
      indicator: "gdp",
      referencePeriod: "2026-Q3",
      when: { date: "2026-10-29", time: "08:30", tz: "America/New_York" },
    });
    const b = ev({
      indicator: "gdp",
      referencePeriod: "2026-Q3",
      when: { date: "2026-11-25", time: "08:30", tz: "America/New_York" },
    });
    expect(a.eventId).toBe("us:gdp:2026-Q3:m1");
    expect(b.eventId).toBe("us:gdp:2026-Q3:m2");
    expect(dedupe([a, b])).toHaveLength(2);
  });

  it("builds date-independent ids", () => {
    expect(eventId(base, "2026-11-10")).toBe("us:cpi:2026-10");
    expect(
      eventId(
        {
          ...base,
          indicator: null,
          referencePeriod: null,
          releaseName: "Big Report!",
        },
        "2026-11-10",
      ),
    ).toBe("us:bls/big-report:2026-11-10");
  });
});

describe("change diff", () => {
  const NOW = new Date("2026-11-06T12:00:00Z");
  const ctx = {
    okSources: new Set<SourceId>(["omb", "ons", "statcan"]),
    now: NOW,
    dateFrom: "2026-11-06",
    dateTo: "2026-12-06",
    filterKey: "k",
  };
  const cpi = ev();
  const ppi = ev({
    indicator: "ppi",
    releaseName: "Producer Price Indexes",
    when: { date: "2026-11-13", time: "08:30", tz: "America/New_York" },
  });
  const prev = nextSnapshot(null, [cpi, ppi], {
    ...ctx,
    now: new Date("2026-11-05T12:00:00Z"),
    dateFrom: "2026-11-05",
    dateTo: "2026-12-05",
  });

  it("reports added, removed, rescheduled and status changes", () => {
    const moved = ev({
      when: { date: "2026-11-12", time: "08:30", tz: "America/New_York" },
    });
    const added = ev({
      indicator: "real-earnings",
      releaseName: "Real Earnings",
      referencePeriod: "2026-10",
    });
    const changes = diffSnapshots(prev, [moved, added], ctx);
    const by = (t: string) => changes.filter((c) => c.changeType === t);
    expect(by("rescheduled")).toHaveLength(1);
    expect(by("rescheduled")[0]).toMatchObject({
      type: "change",
      eventId: "us:cpi:2026-10",
      scheduledAt: "2026-11-12T08:30:00-05:00",
      previousScheduledAt: "2026-11-10T08:30:00-05:00",
    });
    expect(by("added").map((c) => c.eventId)).toEqual([
      "us:real-earnings:2026-10",
    ]);
    expect(by("removed").map((c) => c.eventId)).toEqual(["us:ppi:2026-10"]);
    const cancelled = { ...cpi, status: "cancelled" as const };
    expect(diffSnapshots(prev, [cancelled, ppi], ctx)).toMatchObject([
      {
        changeType: "status-changed",
        previousStatus: "confirmed",
        status: "cancelled",
      },
    ]);
  });

  it("ignores releases that only entered the window or already happened", () => {
    const late = ev({
      indicator: "ppi",
      referencePeriod: "2026-11",
      when: { date: "2026-12-06", time: "08:30", tz: "America/New_York" },
    });
    expect(diffSnapshots(prev, [cpi, ppi, late], ctx)).toEqual([]);
    // CPI released this morning disappears from the source: not "removed".
    const after = { ...ctx, now: new Date("2026-11-10T15:00:00Z") };
    expect(diffSnapshots(prev, [ppi], after)).toEqual([]);
  });

  it("does not report removals for a source that failed this run", () => {
    const failed = { ...ctx, okSources: new Set<SourceId>(["ons"]) };
    expect(diffSnapshots(prev, [], failed)).toEqual([]);
    const snap = nextSnapshot(prev, [], failed);
    expect(snap.events.map((e) => e.eventId).sort()).toEqual([
      "us:cpi:2026-10",
      "us:ppi:2026-10",
    ]);
  });
});

// ------------------------------------------------------------------ robots & http

describe("robots", () => {
  it("treats a clean 404 as no rules and unverifiable files as blocking", () => {
    expect(
      robotsFromResponse(404, "text/html", "<html>Not found</html>").ok,
    ).toBe(true);
    expect(robotsFromResponse(403, "text/html", "Access Denied").ok).toBe(
      false,
    );
    expect(robotsFromResponse(500, "text/plain", "").ok).toBe(false);
    expect(
      robotsFromResponse(200, "text/html", "<!doctype html><html>").ok,
    ).toBe(false);
  });

  it("blocks hosts with a Claude group and honours the * group", () => {
    const claude = robotsFromResponse(
      200,
      "text/plain",
      "User-agent: ClaudeBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n",
    );
    expect(claude).toMatchObject({ ok: false });
    const r = Robots.parse(
      "User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nCrawl-delay: 2\nDisallow: /search-results.html\nDisallow: /*?s=\n",
    );
    expect(r.crawlDelay).toBe(2);
    expect(r.isAllowed("/economic-indicators/calendar-listview.html")).toBe(
      true,
    );
    expect(r.isAllowed("/search-results.html")).toBe(false);
    expect(r.isAllowed("/omb/?s=cpi")).toBe(false);
  });

  it("skips a disallowed source and spaces requests by Crawl-delay", async () => {
    const calls: { url: string; ua: string }[] = [];
    const fetch: FetchLike = async (url, init) => {
      calls.push({ url, ua: init.headers["user-agent"]! });
      const body = url.endsWith("/robots.txt")
        ? url.includes("blocked.test")
          ? "User-agent: *\nDisallow: /cal\n"
          : "User-agent: *\nCrawl-delay: 2\n"
        : "ok";
      return {
        ok: true,
        status: 200,
        headers: { get: () => "text/plain" },
        text: async () => body,
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    };
    const slept: number[] = [];
    const http = new Http({ fetch, sleep: async (ms) => void slept.push(ms) });
    await expect(
      http.getText("https://blocked.test/cal"),
    ).rejects.toBeInstanceOf(RobotsBlockedError);
    expect(await http.getText("https://ok.test/a")).toBe("ok");
    expect(await http.getText("https://ok.test/b")).toBe("ok");
    expect(calls.map((c) => c.url)).toEqual([
      "https://blocked.test/robots.txt",
      "https://ok.test/robots.txt",
      "https://ok.test/a",
      "https://ok.test/b",
    ]);
    expect(slept).toContain(2000);
    for (const c of calls) {
      expect(c.ua).toBe(USER_AGENT);
      expect(c.ua).not.toMatch(/Mozilla|@/);
    }
  });
});

// ------------------------------------------------------------------ ICS & run

describe("ICS", () => {
  it("writes a valid calendar", () => {
    const ics = toIcs(
      [
        ev(),
        ev({
          indicator: null,
          releaseName: "Date only, no time; really",
          when: { date: "2026-12-01", time: null, tz: "Europe/London" },
        }),
      ],
      new Date("2026-11-06T12:00:00Z"),
    );
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("UID:us:cpi:2026-10@economic-release-calendar");
    expect(ics).toContain("DTSTART:20261110T133000Z");
    expect(ics).toContain("DTSTART;VALUE=DATE:20261201");
    expect(ics).toContain("SUMMARY:[US] Date only\\, no time\\; really");
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    for (const line of ics.split("\r\n"))
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(foldLine("x".repeat(80))).toBe(
      `${"x".repeat(75)}\r\n ${"x".repeat(5)}`,
    );
  });
});

describe("runCalendar", () => {
  const fakeSource = (
    id: SourceId,
    rows: ParsedRelease[],
    fail?: Error,
  ): SourceDef => ({
    id,
    title: id,
    country: rows[0]?.country ?? "US",
    agencies: [rows[0]?.agency ?? "BLS"],
    entryUrl: `https://${id}.test/`,
    fetch: async () => {
      if (fail) throw fail;
      return rows;
    },
  });
  const http = { assertAllowed: async () => {} } as unknown as Http;
  const deps = (sources: SourceDef[], extra: Partial<RunDeps> = {}) => {
    const out: (ReleaseEvent | ChangeRow)[] = [];
    let snap: Snapshot | null = null;
    const d: RunDeps = {
      http,
      sources,
      emit: async (r) => (out.push(r), true),
      loadSnapshot: async () => snap,
      saveSnapshot: async (s) => void (snap = s),
      now: () => new Date("2026-11-06T12:00:00Z"),
      ...extra,
    };
    return { d, out, snap: () => snap };
  };

  it("emits filtered, de-duplicated releases and an ICS file", async () => {
    let ics = "";
    const { d, out } = deps(
      [
        fakeSource("omb", [
          base,
          {
            ...base,
            indicator: "ppi",
            releaseName: "PPI",
            when: { date: "2027-02-01", time: "08:30", tz: "America/New_York" },
          },
        ]),
        fakeSource(
          "ons",
          [],
          new RobotsBlockedError("ons.test: robots.txt disallows /"),
        ),
      ],
      { saveIcs: async (s) => void (ics = s) },
    );
    const res = await runCalendar(input({ outputFormat: "datasetAndIcs" }), d);
    expect(out.map((r) => r.eventId)).toEqual(["us:cpi:2026-10"]);
    expect(res.sources.find((s) => s.source === "ons")!.status).toBe(
      "skipped-robots",
    );
    expect(res.sources.find((s) => s.source === "omb")).toMatchObject({
      status: "ok",
      parsed: 2,
      rows: 1,
    });
    expect(ics).toContain("us:cpi:2026-10");
  });

  it("saves a baseline, then emits change rows", async () => {
    const { d, out } = deps([fakeSource("omb", [base])]);
    const r1 = await runCalendar(input({ mode: "changes" }), d);
    expect(r1.baseline).toBe(true);
    expect(out).toHaveLength(0);
    d.sources = [
      fakeSource("omb", [
        {
          ...base,
          when: { date: "2026-11-12", time: "08:30", tz: "America/New_York" },
        },
      ]),
    ];
    const r2 = await runCalendar(input({ mode: "changes" }), d);
    expect(r2.changes).toBe(1);
    expect(out).toMatchObject([{ type: "change", changeType: "rescheduled" }]);
  });

  it("stops at maxItems", async () => {
    const many = Array.from({ length: 5 }, (_, i) => ({
      ...base,
      referencePeriod: `2026-0${i + 1}`,
      when: { date: `2026-11-1${i}`, time: "08:30", tz: "America/New_York" },
    }));
    const { d, out } = deps([fakeSource("omb", many)]);
    const r = await runCalendar(input({ maxItems: 3 }), d);
    expect(out).toHaveLength(3);
    expect(r.stopReason).toBe("maxItems");
  });

  describe("Eurostat source", () => {
    const eurostat = SOURCE_DEFS.filter((s) => s.id === "eurostat");
    const december = fixture("eurostat-202612.json");
    const eaInput = (r: RawInput = {}) =>
      normalizeInput(
        {
          countries: ["EA"],
          dateFrom: "2026-12-01",
          dateTo: "2026-12-31",
          ...r,
        },
        "2026-11-28",
      );
    const server = (feed: () => string) => {
      const urls: string[] = [];
      const fetch: FetchLike = async (url) => {
        urls.push(url);
        const robots = url.endsWith("/robots.txt");
        const text = robots
          ? "User-agent: *\nDisallow: /eurostat/SDMX/diss-web/rest/\n"
          : feed();
        return {
          ok: true,
          status: 200,
          headers: {
            get: () => (robots ? "text/plain" : "application/json"),
          },
          text: async () => text,
          arrayBuffer: async () => new ArrayBuffer(0),
        };
      };
      const http = new Http({ fetch, sleep: async () => {} });
      return { http, urls };
    };

    it("checks robots first and sends the required empty parameters", async () => {
      const { http, urls } = server(() => december);
      const { d, out } = deps(eurostat, { http });
      const res = await runCalendar(eaInput(), d);
      expect(res.sources[0]).toMatchObject({ status: "ok", rows: 16 });
      expect(out).toHaveLength(16);
      expect(urls[0]).toBe("https://ec.europa.eu/robots.txt");
      expect(urls.slice(1)).toEqual([
        "https://ec.europa.eu/eurostat/o/calendars/eventsJson?start=2026-12-01T00:00:00Z&end=2027-01-01T00:00:00Z&isEuroindicator=true&timeZone=UTC&theme=&category=&keywords=&authorInclude=&authorExclude=",
      ]);
    });

    it("also fetches the other releases when they are output", async () => {
      const { http, urls } = server(() => "[]");
      const { d } = deps(eurostat, { http });
      await runCalendar(eaInput({ includeOtherReleases: true }), d);
      expect(
        urls.slice(1).map((u) => /isEuroindicator=(\w+)/.exec(u)![1]),
      ).toEqual(["true", "false"]);
    });

    it("fails the source on an empty body instead of reporting no releases", async () => {
      const { http } = server(() => "");
      const { d, out } = deps(eurostat, { http });
      const res = await runCalendar(eaInput(), d);
      expect(res.sources[0]).toMatchObject({ status: "failed" });
      expect(res.sources[0]!.message).toMatch(/Empty Eurostat/);
      expect(out).toHaveLength(0);
    });

    it("flags a moved release as rescheduled in changes mode", async () => {
      let feed = december;
      const { http } = server(() => feed);
      const { d, out } = deps(eurostat, {
        http,
        now: () => new Date("2026-11-28T12:00:00Z"),
      });
      const changes = eaInput({ mode: "changes" });
      expect((await runCalendar(changes, d)).baseline).toBe(true);
      feed = JSON.stringify(
        (JSON.parse(december) as { title: string; start: string }[]).map((e) =>
          e.title === "Inflation (HICP)"
            ? { ...e, start: "2026-12-18T11:00Z" }
            : e,
        ),
      );
      d.http = server(() => feed).http;
      const r2 = await runCalendar(changes, d);
      expect(r2.changes).toBe(1);
      expect(out).toMatchObject([
        {
          type: "change",
          changeType: "rescheduled",
          eventId: "ea:hicp:2026-11",
          scheduledAt: "2026-12-18T11:00:00+01:00",
          previousScheduledAt: "2026-12-17T11:00:00+01:00",
        },
      ]);
    });
  });
});
