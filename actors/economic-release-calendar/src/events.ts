import {
  AGENCIES,
  MULTI_ESTIMATE,
  type Agency,
  type Country,
} from "./indicators.js";
import { monthsAfterPeriod } from "./period.js";
import { fromLocal, fromUtc, type Scheduled } from "./time.js";

export const SOURCES = [
  "omb",
  "census",
  "bea",
  "fomc",
  "ons",
  "statcan",
  "abs",
  "eurostat",
] as const;
export type SourceId = (typeof SOURCES)[number];

/** How the release time was obtained. */
export type TimeSource =
  /** Printed by the source for this release. */
  | "published"
  /** OMB PFEI schedule (date only) with the 8:30 a.m. ET PFEI default time. */
  | "omb-default"
  /** The agency's standard release time (FOMC statement 2:00 p.m. ET, StatCan 8:30 a.m. ET...). */
  | "agency-standard";

export type Status = "confirmed" | "provisional" | "cancelled" | "postponed";

/** One release as read by a source parser, before normalization. */
export interface ParsedRelease {
  country: Country;
  agency: Agency;
  releaseName: string;
  indicator: string | null;
  /** Normalized reference period (2026-10, 2026-Q3, 2026...) or null. */
  referencePeriod: string | null;
  /** Local date (YYYY-MM-DD) and time (HH:MM) in the timezone, or a UTC instant. */
  when:
    | { date: string; time: string | null; tz: string }
    | { utc: string; tz: string };
  timeSource: TimeSource | null;
  status: Status;
  source: SourceId;
  sourceUrl: string;
  /** Attribution the source asks for (Eurostat: "Source: Eurostat"). */
  sourceName?: string;
  /** The source's own record ID (Eurostat release-calendar recordid). */
  sourceRecordId?: string;
  /** Datasets the release updates (Eurostat dataset codes). */
  datasetCodes?: string[];
}

/** Optional source-specific fields, copied onto the row when present. */
type Extras = Pick<
  ParsedRelease,
  "sourceName" | "sourceRecordId" | "datasetCodes"
>;

export interface ReleaseEvent extends Scheduled, Extras {
  type: "release";
  eventId: string;
  country: Country;
  agency: Agency;
  agencyName: string;
  releaseName: string;
  indicator: string | null;
  referencePeriod: string | null;
  timeSource: TimeSource | null;
  status: Status;
  source: SourceId;
  sourceUrl: string;
  fetchedAt: string;
}

export const slug = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);

/**
 * Stable identity of a release, independent of its date, so a moved
 * release is "rescheduled" rather than "removed" + "added". Indicators with
 * several estimates per period (GDP advance/second/third) add the number of
 * months after the period.
 */
export function eventId(
  r: Pick<
    ParsedRelease,
    "country" | "agency" | "indicator" | "releaseName" | "referencePeriod"
  >,
  date: string,
): string {
  const what =
    r.indicator ?? `${r.agency.toLowerCase()}/${slug(r.releaseName)}`;
  const ref = r.referencePeriod
    ? /^\d{4}(-(\d{2}|Q[1-4]|H[12]))?$/.test(r.referencePeriod)
      ? r.referencePeriod
      : slug(r.referencePeriod)
    : date;
  let id = `${r.country.toLowerCase()}:${what}:${ref}`;
  if (r.indicator && MULTI_ESTIMATE.has(r.indicator) && r.referencePeriod) {
    const n = monthsAfterPeriod(r.referencePeriod, date);
    if (n !== null) id += `:m${n}`;
  }
  return id;
}

export function finalize(
  r: ParsedRelease,
  fetchedAt: string,
): ReleaseEvent | null {
  const s =
    "utc" in r.when
      ? fromUtc(r.when.utc, r.when.tz)
      : fromLocal(r.when.date, r.when.time, r.when.tz);
  if (!s) return null;
  return {
    type: "release",
    eventId: eventId(r, s.scheduledDate),
    country: r.country,
    agency: r.agency,
    agencyName: AGENCIES[r.agency].name,
    releaseName: r.releaseName,
    indicator: r.indicator,
    referencePeriod: r.referencePeriod,
    ...s,
    timeSource: s.scheduledTime ? r.timeSource : null,
    status: r.status,
    source: r.source,
    sourceUrl: r.sourceUrl,
    ...(r.sourceName !== undefined && { sourceName: r.sourceName }),
    ...(r.sourceRecordId !== undefined && {
      sourceRecordId: r.sourceRecordId,
    }),
    ...(r.datasetCodes !== undefined && { datasetCodes: r.datasetCodes }),
    fetchedAt,
  };
}

/** Lower is preferred when two sources list the same release. */
const PRIORITY: Record<SourceId, number> = {
  census: 0,
  bea: 0,
  fomc: 0,
  ons: 0,
  statcan: 0,
  abs: 0,
  eurostat: 0,
  omb: 1,
};

/**
 * Drops duplicates: the same eventId, or the same country, indicator and
 * date (OMB rows that an agency page also lists, joint Census/BEA
 * releases). Agency pages win over the OMB schedule. Remaining eventId
 * clashes on different dates get a #n suffix.
 */
export function dedupe(events: ReleaseEvent[]): ReleaseEvent[] {
  const sorted = [...events].sort(
    (a, b) => PRIORITY[a.source] - PRIORITY[b.source],
  );
  const seen = new Set<string>();
  const ids = new Map<string, number>();
  const out: ReleaseEvent[] = [];
  for (const e of sorted) {
    const keys = [`${e.eventId}@${e.scheduledDate}`];
    if (e.indicator)
      keys.push(`${e.country}:${e.indicator}@${e.scheduledDate}`);
    if (keys.some((k) => seen.has(k))) continue;
    if (e.source === "omb" && ids.has(e.eventId)) continue;
    for (const k of keys) seen.add(k);
    const n = ids.get(e.eventId) ?? 0;
    ids.set(e.eventId, n + 1);
    out.push(n ? { ...e, eventId: `${e.eventId}#${n + 1}` } : e);
  }
  return out.sort(compareEvents);
}

export const compareEvents = (a: ReleaseEvent, b: ReleaseEvent): number =>
  (a.scheduledAtUtc ?? `${a.scheduledDate}T23:59`).localeCompare(
    b.scheduledAtUtc ?? `${b.scheduledDate}T23:59`,
  ) ||
  a.country.localeCompare(b.country) ||
  a.releaseName.localeCompare(b.releaseName);
