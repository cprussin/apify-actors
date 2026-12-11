import type { ParsedRelease } from "../events.js";
import { indicatorKey, TIMEZONES } from "../indicators.js";
import { normalizePeriod } from "../period.js";
import { addDays } from "../time.js";

export const EUROSTAT_EVENTS =
  "https://ec.europa.eu/eurostat/o/calendars/eventsJson";
export const EUROSTAT_PAGE =
  "https://ec.europa.eu/eurostat/news/release-calendar";
/** Attribution required by Eurostat's reuse notice (CC BY 4.0). */
export const EUROSTAT_ATTRIBUTION = "Source: Eurostat";
/** Longest window per request (the page itself asks for one month). */
export const EUROSTAT_CHUNK_DAYS = 31;

/**
 * Release-calendar feed URL for [start, end) dates (YYYY-MM-DD, UTC). The
 * empty theme, category, keywords and author parameters are required: the
 * endpoint can answer with an empty body without them.
 */
export const eurostatUrl = (
  start: string,
  end: string,
  euroIndicators: boolean,
): string =>
  `${EUROSTAT_EVENTS}?start=${start}T00:00:00Z&end=${end}T00:00:00Z` +
  `&isEuroindicator=${euroIndicators}&timeZone=UTC` +
  `&theme=&category=&keywords=&authorInclude=&authorExclude=`;

/** [start, end) chunks of at most EUROSTAT_CHUNK_DAYS covering from..to (inclusive). */
export function eurostatChunks(
  from: string,
  to: string,
): [start: string, end: string][] {
  const out: [string, string][] = [];
  const last = addDays(to, 1);
  for (let s = from; s < last;) {
    const e = addDays(s, EUROSTAT_CHUNK_DAYS);
    out.push([s, e < last ? e : last]);
    s = e;
  }
  return out;
}

interface EurostatEvent {
  recordid?: string | number;
  title?: string;
  start?: string;
  period?: string;
  theme?: string;
  datasetCodes?: string;
  preliminary?: boolean;
  euroind?: boolean;
}

/**
 * "November 2026" -> "2026-11", "Q3/2026" -> "2026-Q3". Building permits
 * list "March 2026 - Q1/2026" (monthly and quarterly): the first wins.
 */
const period = (p: string | undefined): string | null =>
  normalizePeriod((p ?? "").split(" - ")[0]);

/**
 * One response of the Eurostat release-calendar feed. Euro indicators are
 * euro-area (EA) rows; the other releases are EU rows. The feed labels
 * every release "11:00Z", but Eurostat publishes at 11:00 Luxembourg time
 * (10:00 UTC in winter), so the wall-clock time is read in
 * Europe/Luxembourg. An empty body is an error, not "no releases".
 */
export function parseEurostat(body: string): ParsedRelease[] {
  if (!body.trim()) throw new Error("Empty Eurostat release-calendar response");
  const json = JSON.parse(body) as unknown;
  if (!Array.isArray(json))
    throw new Error("Unexpected Eurostat release-calendar response");
  const out: ParsedRelease[] = [];
  for (const r of json as EurostatEvent[]) {
    const title = (r.title ?? "").replace(/\s+/g, " ").trim();
    const m = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/.exec(r.start ?? "");
    if (!title || !m) continue;
    const country = r.euroind ? "EA" : "EU";
    const id = r.recordid === undefined ? "" : String(r.recordid);
    out.push({
      country,
      agency: "EUROSTAT",
      releaseName: title,
      indicator: indicatorKey(country, title),
      referencePeriod: period(r.period),
      when: { date: m[1]!, time: m[2] ?? null, tz: TIMEZONES[country] },
      timeSource: "agency-standard",
      status: r.preliminary ? "provisional" : "confirmed",
      source: "eurostat",
      sourceUrl: id
        ? `${EUROSTAT_PAGE}#event-title-${encodeURIComponent(id)}`
        : EUROSTAT_PAGE,
      sourceName: EUROSTAT_ATTRIBUTION,
      ...(id && { sourceRecordId: id }),
      datasetCodes: (r.datasetCodes ?? "")
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean),
    });
  }
  return out;
}
