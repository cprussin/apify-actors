import type { ParsedRelease } from "../events.js";
import { text } from "../html.js";
import { indicatorKey, TIMEZONES } from "../indicators.js";
import { normalizePeriod } from "../period.js";
import { isoDate, parseClock, validDate } from "../time.js";

export const CENSUS_URL =
  "https://www.census.gov/economic-indicators/calendar-listview.html";

/** Census economic indicator calendar, list view (one table, current schedule year). */
export function parseCensus(html: string, url = CENSUS_URL): ParsedRelease[] {
  const start = html.indexOf('id="calendar"');
  if (start < 0) throw new Error("Census calendar table not found");
  const end = html.indexOf("</table>", start);
  const table = html.slice(start, end > 0 ? end : undefined);
  const out: ParsedRelease[] = [];
  for (const tr of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...tr[1]!.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/gi)];
    if (cells.length < 4) continue;
    const name = text(cells[0]![2]!);
    const key = /sorttable_customkey="(\d{8})(\d{4})?"/.exec(cells[1]![1]!);
    if (!name || !key) continue;
    const d = key[1]!;
    const date = isoDate(+d.slice(0, 4), +d.slice(4, 6), +d.slice(6, 8));
    if (!validDate(date)) continue;
    const time =
      parseClock(text(cells[2]![2]!)) ??
      (key[2] ? `${key[2].slice(0, 2)}:${key[2].slice(2)}` : null);
    out.push({
      country: "US",
      agency: "CENSUS",
      releaseName: name,
      indicator: indicatorKey("US", name),
      referencePeriod: normalizePeriod(text(cells[3]![2]!)),
      when: { date, time, tz: TIMEZONES.US },
      timeSource: "published",
      status: "confirmed",
      source: "census",
      sourceUrl: url,
    });
  }
  return out;
}
