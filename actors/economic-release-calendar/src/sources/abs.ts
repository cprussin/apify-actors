import type { ParsedRelease } from "../events.js";
import { text } from "../html.js";
import { indicatorKey, TIMEZONES } from "../indicators.js";
import { normalizePeriod } from "../period.js";

export const ABS_BASE =
  "https://www.abs.gov.au/release-calendar/future-releases";

/** Future releases of one month, e.g. 2026-12 -> .../future-releases/202612. */
export const absMonthUrl = (month: string): string =>
  `${ABS_BASE}/${month.replace("-", "")}`;

/** ABS future releases (one month per page; times are given as UTC instants). */
export function parseAbs(html: string, url: string): ParsedRelease[] {
  const out: ParsedRelease[] = [];
  for (const part of html.split(/class="exportable-element"/).slice(1)) {
    const dt = /<time\s+datetime="([^"]+)"/.exec(part);
    const name = /class="[^"]*event-name[^"]*"[^>]*>([\s\S]*?)<\/h3>/.exec(
      part,
    );
    if (!dt || !name) continue;
    const title = text(name[1]!);
    if (!title || Number.isNaN(Date.parse(dt[1]!))) continue;
    const ref = /class="reference-period-value"[^>]*>([\s\S]*?)<\/span>/.exec(
      part,
    );
    out.push({
      country: "AU",
      agency: "ABS",
      releaseName: title,
      indicator: indicatorKey("AU", title),
      referencePeriod: normalizePeriod(ref ? text(ref[1]!) : null),
      when: { utc: dt[1]!, tz: TIMEZONES.AU },
      timeSource: "published",
      status: "confirmed",
      source: "abs",
      sourceUrl: url,
    });
  }
  return out;
}
