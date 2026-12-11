import type { ParsedRelease } from "../events.js";
import { text } from "../html.js";
import { indicatorKey, TIMEZONES } from "../indicators.js";
import { normalizePeriod } from "../period.js";
import { isoDate, monthNumber, parseClock, validDate } from "../time.js";

export const BEA_URL = "https://www.bea.gov/news/schedule";

/** "Personal Income and Outlays, October 2026" -> "October 2026". */
export function trailingPeriod(title: string): string | null {
  const m =
    /,\s*((?:(?:first|second|third|fourth|1st|2nd|3rd|4th) quarter|[a-z]+)?\s*\d{4}(?:\s*\([^)]*\))?)\s*$/i.exec(
      title,
    );
  return m ? m[1]!.replace(/\s*\([^)]*\)$/, "").trim() : null;
}

/** BEA release schedule (table of the current year; rows roll into the next year in order). */
export function parseBea(html: string, url = BEA_URL): ParsedRelease[] {
  const start = html.indexOf('id="release-schedule-table"');
  if (start < 0) throw new Error("BEA schedule table not found");
  const end = html.indexOf("</table>", start);
  const table = html.slice(start, end > 0 ? end : undefined);
  const yearM = /Year\s+(\d{4})/.exec(table);
  if (!yearM) throw new Error("BEA schedule year not found");
  let year = Number(yearM[1]);
  let lastMonth = 0;
  const out: ParsedRelease[] = [];
  for (const tr of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const row = tr[1]!;
    const dm = /class="release-date"[^>]*>([^<]*)</.exec(row);
    const title = /class="release-title[^"]*"[^>]*>([\s\S]*?)<\/td>/.exec(row);
    if (!dm || !title) continue;
    const md = /^([A-Za-z]+)\.?\s+(\d{1,2})/.exec(text(dm[1]!));
    const month = md ? monthNumber(md[1]!) : null;
    if (!md || !month) continue;
    if (month < lastMonth) year += 1;
    lastMonth = month;
    const date = isoDate(year, month, Number(md[2]));
    if (!validDate(date)) continue;
    const time = parseClock(
      text(/<small[^>]*>([\s\S]*?)<\/small>/.exec(row)?.[1] ?? ""),
    );
    const name = text(title[1]!);
    out.push({
      country: "US",
      agency: "BEA",
      releaseName: name,
      indicator: indicatorKey("US", name),
      referencePeriod: normalizePeriod(trailingPeriod(name)),
      when: { date, time, tz: TIMEZONES.US },
      timeSource: "published",
      status: "confirmed",
      source: "bea",
      sourceUrl: url,
    });
  }
  return out;
}
