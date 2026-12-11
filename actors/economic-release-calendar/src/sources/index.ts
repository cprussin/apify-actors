import type { ParsedRelease, SourceId } from "../events.js";
import { HttpError, type Http } from "../http.js";
import type { Agency, Country } from "../indicators.js";
import { ABS_BASE, absMonthUrl, parseAbs } from "./abs.js";
import { BEA_URL, parseBea } from "./bea.js";
import { CENSUS_URL, parseCensus } from "./census.js";
import { eurostatChunks, eurostatUrl, parseEurostat } from "./eurostat.js";
import { FOMC_URL, parseFomc } from "./fomc.js";
import { OMB_PAGE_URL, parseOmbPage, parseOmbPdf } from "./omb.js";
import { onsUrl, ONS_PAGE_SIZE, parseOns } from "./ons.js";
import { parseStatcan, STATCAN_URL } from "./statcan.js";

export interface SourceContext {
  http: Http;
  /** Window, local dates YYYY-MM-DD (inclusive). */
  from: string;
  to: string;
  /** Releases without an indicator key will be output (sources that list them separately fetch them). */
  includeOtherReleases?: boolean;
  log: (msg: string) => void;
}

export interface SourceDef {
  id: SourceId;
  title: string;
  country: Country;
  /** Other countries the source lists (Eurostat: EU besides EA). */
  alsoCountries?: Country[];
  agencies: Agency[];
  /** First URL fetched (its robots.txt is checked before anything else). */
  entryUrl: string;
  fetch: (ctx: SourceContext) => Promise<ParsedRelease[]>;
}

/** YYYY-MM months from `from` to `to`, inclusive. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  const endY = Number(to.slice(0, 4));
  const endM = Number(to.slice(5, 7));
  while (y < endY || (y === endY && m <= endM)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

export const SOURCE_DEFS: SourceDef[] = [
  {
    id: "omb",
    title: "OMB Principal Federal Economic Indicators schedule",
    country: "US",
    agencies: ["BLS", "CENSUS", "BEA", "FED"],
    entryUrl: OMB_PAGE_URL,
    async fetch({ http, from, to, log }) {
      const links = parseOmbPage(await http.getText(OMB_PAGE_URL));
      const out: ParsedRelease[] = [];
      for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
        const url = links.get(y);
        if (!url) {
          log(`OMB: no ${y} schedule published yet.`);
          continue;
        }
        const rows = await parseOmbPdf(await http.getBytes(url), y, url);
        log(`OMB: ${rows.length} scheduled releases in the ${y} PDF.`);
        out.push(...rows);
      }
      return out;
    },
  },
  {
    id: "census",
    title: "Census Bureau economic indicator calendar",
    country: "US",
    agencies: ["CENSUS"],
    entryUrl: CENSUS_URL,
    fetch: async ({ http }) => parseCensus(await http.getText(CENSUS_URL)),
  },
  {
    id: "bea",
    title: "BEA release schedule",
    country: "US",
    agencies: ["BEA"],
    entryUrl: BEA_URL,
    fetch: async ({ http }) => parseBea(await http.getText(BEA_URL)),
  },
  {
    id: "fomc",
    title: "Federal Reserve FOMC calendar",
    country: "US",
    agencies: ["FED"],
    entryUrl: FOMC_URL,
    fetch: async ({ http }) => parseFomc(await http.getText(FOMC_URL)),
  },
  {
    id: "ons",
    title: "ONS release calendar API",
    country: "GB",
    agencies: ["ONS"],
    entryUrl: onsUrl("2000-01-01", "2000-01-01"),
    async fetch({ http, from, to }) {
      const out: ParsedRelease[] = [];
      for (let offset = 0, page = 0; page < 10; page++) {
        const json = JSON.parse(
          await http.getText(onsUrl(from, to, offset), "application/json"),
        ) as unknown;
        const p = parseOns(json);
        out.push(...p.releases);
        offset += p.count;
        if (p.count < ONS_PAGE_SIZE) break;
      }
      return out;
    },
  },
  {
    id: "statcan",
    title: "Statistics Canada release schedule (next two weeks)",
    country: "CA",
    agencies: ["STATCAN"],
    entryUrl: STATCAN_URL,
    fetch: async ({ http }) => parseStatcan(await http.getText(STATCAN_URL)),
  },
  {
    id: "abs",
    title: "ABS future releases",
    country: "AU",
    agencies: ["ABS"],
    entryUrl: ABS_BASE,
    async fetch({ http, from, to, log }) {
      const out: ParsedRelease[] = [];
      // ABS lists about six months ahead.
      for (const month of monthsBetween(from, to).slice(0, 7)) {
        const url = absMonthUrl(month);
        try {
          out.push(...parseAbs(await http.getText(url), url));
        } catch (e) {
          if (e instanceof HttpError && e.status === 404) {
            log(`ABS: no calendar for ${month} yet.`);
            break;
          }
          throw e;
        }
      }
      return out;
    },
  },
  {
    id: "eurostat",
    title: "Eurostat release calendar",
    country: "EA",
    alsoCountries: ["EU"],
    agencies: ["EUROSTAT"],
    entryUrl: eurostatUrl("2000-01-01", "2000-01-02", true),
    async fetch({ http, from, to, includeOtherReleases }) {
      const out: ParsedRelease[] = [];
      // Euro indicators always; the other (EU) releases only when they are output.
      for (const euro of includeOtherReleases ? [true, false] : [true])
        for (const [start, end] of eurostatChunks(from, to))
          out.push(
            ...parseEurostat(
              await http.getText(
                eurostatUrl(start, end, euro),
                "application/json",
              ),
            ),
          );
      return out;
    },
  },
];
