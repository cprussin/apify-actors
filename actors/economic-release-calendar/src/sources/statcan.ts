import type { ParsedRelease } from "../events.js";
import { text } from "../html.js";
import { indicatorKey, TIMEZONES } from "../indicators.js";
import { normalizePeriod } from "../period.js";
import { isoDate, monthNumber, validDate } from "../time.js";

export const STATCAN_URL =
  "https://www150.statcan.gc.ca/n1/dai-quo/cal2-eng.htm";

/** "Releases are published in The Daily each working day at 8:30 a.m. Eastern." */
export const STATCAN_TIME = "08:30";

/**
 * Statistics Canada upcoming releases (The Daily, next two weeks). Contact
 * names and phone numbers on the page are not read.
 */
export function parseStatcan(html: string, url = STATCAN_URL): ParsedRelease[] {
  const h2 = /<h2>([\s\S]*?\d{4})\s*<\/h2>/.exec(
    html.slice(html.indexOf('class="upcoming"')),
  );
  if (!h2) throw new Error("StatCan upcoming-releases heading not found");
  const range = text(h2[1]!);
  const year = Number(/(\d{4})\s*$/.exec(range)![1]);
  const monthsInRange = [...range.matchAll(/[A-Za-z]+/g)]
    .map((m) => monthNumber(m[0]))
    .filter((n): n is number => n !== null);
  const endMonth = monthsInRange.at(-1) ?? 12;

  const out: ParsedRelease[] = [];
  for (const part of html.split(/<h3 class="hd1">/).slice(1)) {
    const close = part.indexOf("</h3>");
    if (close < 0) continue;
    const md = /^([A-Za-z]+)\s+(\d{1,2})$/.exec(text(part.slice(0, close)));
    const month = md ? monthNumber(md[1]!) : null;
    if (!md || !month) continue;
    const y = month > endMonth ? year - 1 : year;
    const date = isoDate(y, month, Number(md[2]));
    if (!validDate(date)) continue;
    for (const t of part
      .slice(close)
      .matchAll(/<div class="rtitle">([\s\S]*?)<\/div>/g)) {
      const title = text(t[1]!);
      if (!title) continue;
      const ref = /<span class="refper">([\s\S]*?)<\/span>/.exec(t[1]!);
      const refText = ref ? text(ref[1]!) : null;
      const name = refText
        ? title.replace(new RegExp(`,?\\s*${escape(refText)}$`), "").trim()
        : title;
      out.push({
        country: "CA",
        agency: "STATCAN",
        releaseName: title,
        indicator: indicatorKey("CA", name),
        referencePeriod: normalizePeriod(refText),
        when: { date, time: STATCAN_TIME, tz: TIMEZONES.CA },
        timeSource: "agency-standard",
        status: "confirmed",
        source: "statcan",
        sourceUrl: url,
      });
    }
  }
  return out;
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
