import type { ParsedRelease } from "../events.js";
import { text } from "../html.js";
import { TIMEZONES } from "../indicators.js";
import { isoDate, monthNumber, validDate } from "../time.js";

export const FOMC_URL =
  "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm";

/** The FOMC statement is released at 2:00 p.m. ET on the last day of the meeting. */
export const FOMC_TIME = "14:00";

/**
 * FOMC meeting calendar: one decision row per scheduled meeting (on its
 * last day). Notation votes and unscheduled meetings are skipped.
 */
export function parseFomc(html: string, url = FOMC_URL): ParsedRelease[] {
  const out: ParsedRelease[] = [];
  const heads = [
    ...html.matchAll(/<h4[^>]*>\s*<a[^>]*>\s*(\d{4}) FOMC Meetings\s*<\/a>/gi),
  ];
  heads.forEach((h, i) => {
    const year = Number(h[1]);
    const section = html.slice(h.index, heads[i + 1]?.index ?? html.length);
    const re =
      /fomc-meeting__month[^>]*>([\s\S]*?)<\/div>\s*<div[^>]*fomc-meeting__date[^>]*>([\s\S]*?)<\/div>/g;
    for (const m of section.matchAll(re)) {
      const monthText = text(m[1]!);
      const dateText = text(m[2]!);
      if (/notation|unscheduled|cancel/i.test(dateText)) continue;
      const dm = /^(\d{1,2})(?:\s*-\s*(\d{1,2}))?\s*(\*)?/.exec(dateText);
      if (!dm) continue;
      const months = monthText
        .split("/")
        .map((s) => monthNumber(s))
        .filter((n): n is number => n !== null);
      if (!months.length) continue;
      const first = Number(dm[1]);
      const last = dm[2] ? Number(dm[2]) : first;
      // "Apr/May 30-1": the last day is in the second month.
      let month = months[0]!;
      if (months.length > 1 && last < first) month = months[1]!;
      let y = year;
      if (months[0] === 12 && month === 1) y += 1;
      const date = isoDate(y, month, last);
      if (!validDate(date)) continue;
      const sep = !!dm[3];
      out.push({
        country: "US",
        agency: "FED",
        releaseName: sep
          ? "FOMC meeting decision (statement and Summary of Economic Projections)"
          : "FOMC meeting decision (statement)",
        indicator: "fomc-decision",
        referencePeriod: null,
        when: { date, time: FOMC_TIME, tz: TIMEZONES.US },
        timeSource: "agency-standard",
        status: "confirmed",
        source: "fomc",
        sourceUrl: url,
      });
    }
  });
  if (!heads.length) throw new Error("FOMC calendar sections not found");
  return out;
}
