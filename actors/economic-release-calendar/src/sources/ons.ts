import type { ParsedRelease, Status } from "../events.js";
import { indicatorKey, TIMEZONES } from "../indicators.js";
import { normalizePeriod } from "../period.js";

export const ONS_API = "https://api.beta.ons.gov.uk/v1/search/releases";
export const ONS_PAGE_SIZE = 500;

export const onsUrl = (from: string, to: string, offset = 0): string =>
  `${ONS_API}?release-type=type-upcoming&fromDate=${from}&toDate=${to}&limit=${ONS_PAGE_SIZE}&offset=${offset}`;

interface OnsRelease {
  uri?: string;
  description?: {
    title?: string;
    release_date?: string;
    published?: boolean;
    cancelled?: boolean;
    finalised?: boolean;
    postponed?: boolean;
  };
}

export interface OnsPage {
  releases: ParsedRelease[];
  /** Releases on this page (before filtering). */
  count: number;
  total: number | null;
}

/** "UK Labour Market: November 2026" -> "November 2026" (up to the first comma). */
const titlePeriod = (title: string): string | null => {
  const i = title.lastIndexOf(":");
  return i >= 0
    ? title
        .slice(i + 1)
        .split(",")[0]!
        .trim()
    : null;
};

/** One page of the ONS release-calendar API (api.beta.ons.gov.uk). */
export function parseOns(json: unknown): OnsPage {
  const root = json as {
    releases?: OnsRelease[];
    breakdown?: { total?: number };
  };
  if (!root || !Array.isArray(root.releases))
    throw new Error("Unexpected ONS releases response");
  const releases: ParsedRelease[] = [];
  for (const r of root.releases) {
    const d = r.description ?? {};
    const title = (d.title ?? "").replace(/\s+/g, " ").trim();
    if (!title || !d.release_date || d.published) continue;
    // "... time series" releases duplicate the bulletin of the same name.
    if (/\btime series$/i.test(title)) continue;
    const status: Status = d.cancelled
      ? "cancelled"
      : d.postponed
        ? "postponed"
        : d.finalised
          ? "confirmed"
          : "provisional";
    releases.push({
      country: "GB",
      agency: "ONS",
      releaseName: title,
      indicator: indicatorKey("GB", title),
      referencePeriod: normalizePeriod(titlePeriod(title)),
      when: { utc: d.release_date, tz: TIMEZONES.GB },
      timeSource: "published",
      status,
      source: "ons",
      sourceUrl: r.uri ? `https://www.ons.gov.uk${r.uri}` : ONS_API,
    });
  }
  return {
    releases,
    count: root.releases.length,
    total: root.breakdown?.total ?? null,
  };
}
