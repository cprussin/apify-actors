/**
 * OMB "Schedule of Release Dates for Principal Federal Economic Indicators"
 * (PFEI): an annual PDF table, one row per indicator and one column per
 * month. It is the only source used for BLS dates (bls.gov is never
 * fetched); BLS rows get the 8:30 a.m. ET PFEI default time.
 *
 * The PDF is parsed from text positions: the JAN..DEC header gives column
 * centres, each indicator label row takes the day numbers in those columns,
 * and a row of 4Q'26-style labels under it gives quarterly reference periods.
 */
import type { ParsedRelease, TimeSource } from "../events.js";
import { decodeEntities, text } from "../html.js";
import { indicatorKey, TIMEZONES, type Agency } from "../indicators.js";
import { monthsBefore, normalizePeriod, previousQuarter } from "../period.js";
import { isoDate, validDate } from "../time.js";

export const OMB_PAGE_URL =
  "https://www.whitehouse.gov/omb/information-resources/guidance/us-principal-federal-economic-indicators/";

/** PFEI default release time for BLS indicators (8:30 a.m. ET). */
export const OMB_DEFAULT_TIME = "08:30";

/** Schedule PDF links on the OMB page, by calendar year. */
export function parseOmbPage(
  html: string,
  base = OMB_PAGE_URL,
): Map<number, string> {
  const out = new Map<number, string>();
  for (const a of html.matchAll(
    /<a\b[^>]*href="([^"]+\.pdf)"[^>]*>([\s\S]*?)<\/a>/gi,
  )) {
    const href = decodeEntities(a[1]!);
    const label = text(a[2]!);
    if (!/release dates|PFEI|economic indicators/i.test(`${label} ${href}`))
      continue;
    const y =
      /for\s+(\d{4})/i.exec(label)?.[1] ??
      /cy(\d{4})/i.exec(href)?.[1] ??
      /(20\d{2})(?!.*20\d{2})/.exec(href)?.[1];
    if (!y) continue;
    const year = Number(y);
    if (!out.has(year)) out.set(year, new URL(href, base).toString());
  }
  return out;
}

export interface PdfItem {
  str: string;
  x: number;
  y: number;
  w: number;
}

/** Text items of every page of a PDF (y grows upwards, as in PDF space). */
export async function pdfItems(bytes: Uint8Array): Promise<PdfItem[][]> {
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(bytes, { verbosity: 0 });
  const pages: PdfItem[][] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const tc = await page.getTextContent();
    const items: PdfItem[] = [];
    for (const it of tc.items) {
      if (!("str" in it) || !it.str.trim()) continue;
      items.push({
        str: it.str.trim(),
        x: it.transform[4] as number,
        y: it.transform[5] as number,
        w: it.width,
      });
    }
    pages.push(items);
  }
  return pages;
}

const MONTH_HEADS = [
  "JAN",
  "FEB",
  "MAR",
  "APR",
  "MAY",
  "JUN",
  "JUL",
  "AUG",
  "SEP",
  "OCT",
  "NOV",
  "DEC",
];

const AGENCY_HEADINGS: [RegExp, Agency][] = [
  [/^BUREAU OF LABOR STATISTICS$/, "BLS"],
  [/^BUREAU OF THE CENSUS$/, "CENSUS"],
  [/^BUREAU OF ECONOMIC ANALYSIS$/, "BEA"],
  [/^FEDERAL RESERVE BOARD$/, "FED"],
];

/** Agency's standard time for OMB rows of agencies other than BLS. */
const STANDARD_TIME: Record<string, string> = {
  "construction-spending": "10:00",
  "new-home-sales": "10:00",
  "wholesale-trade": "10:00",
  "factory-orders": "10:00",
  "business-inventories": "10:00",
  "qfr-manufacturing": "10:00",
  "qfr-retail": "10:00",
  "housing-vacancies": "10:00",
  "quarterly-services": "10:00",
  "industrial-production": "09:15",
  "consumer-credit": "15:00",
};

/** Reference period from the release date when the PDF shows none. */
const PREVIOUS_MONTH = new Set([
  "employment-situation",
  "ppi",
  "cpi",
  "real-earnings",
  "import-export-prices",
  "retail-sales",
  "housing-starts",
  "new-home-sales",
  "durable-goods",
  "personal-income",
  "industrial-production",
]);
const SECOND_MONTH = new Set([
  "construction-spending",
  "wholesale-trade",
  "trade",
  "business-inventories",
  "factory-orders",
  "consumer-credit",
]);

export function referencePeriod(indicator: string, date: string): string {
  if (PREVIOUS_MONTH.has(indicator)) return monthsBefore(date, 1);
  if (SECOND_MONTH.has(indicator)) return monthsBefore(date, 2);
  return previousQuarter(date);
}

interface Row {
  y: number;
  items: PdfItem[];
}

/** Clusters items into rows by y (tolerance in PDF units). */
function rows(items: PdfItem[], tol = 3): Row[] {
  const out: Row[] = [];
  for (const it of [...items].sort((a, b) => b.y - a.y)) {
    const r = out.at(-1);
    // Chained: superscripts and slightly offset numbers join the row.
    if (r && Math.abs(r.items.at(-1)!.y - it.y) <= tol) r.items.push(it);
    else out.push({ y: it.y, items: [it] });
  }
  for (const r of out) r.items.sort((a, b) => a.x - b.x);
  return out;
}

const cleanLabel = (s: string): string =>
  s
    .replace(/^[^A-Za-z]+/, "")
    .replace(/(?<=[A-Za-z])\d$/, "")
    .replace(/\s+/g, " ")
    .trim();

export interface OmbRow {
  agency: Agency;
  label: string;
  /** Day of month per column (index 0 = January), null when none. */
  days: (number | null)[];
  /** Quarter labels (e.g. 2026-Q3) per column, when shown. */
  periods: (string | null)[];
}

/** Indicator rows of the PFEI table (agencies we cover only). */
export function parseOmbRows(pages: PdfItem[][]): OmbRow[] {
  const out: OmbRow[] = [];
  for (const items of pages) {
    const all = rows(items);
    const headers = all
      .map((r) => {
        const cols = MONTH_HEADS.map((m) =>
          r.items.find((i) => i.str.toUpperCase() === m),
        );
        return cols.every(Boolean)
          ? { y: r.y, centers: cols.map((c) => c!.x + c!.w / 2) }
          : null;
      })
      .filter((h): h is { y: number; centers: number[] } => h !== null);
    headers.forEach((h, hi) => {
      const lower = headers[hi + 1]?.y ?? -Infinity;
      const block = all.filter((r) => r.y < h.y - 2 && r.y > lower + 2);
      const labelMaxX = h.centers[0]! - 25;
      const column = (it: PdfItem): number => {
        const c = it.x + it.w / 2;
        let best = -1;
        let dist = Infinity;
        h.centers.forEach((x, i) => {
          if (Math.abs(x - c) < dist) {
            dist = Math.abs(x - c);
            best = i;
          }
        });
        return dist <= 22 ? best : -1;
      };
      let agency: Agency | null = null;
      interface Line {
        y: number;
        label: string;
        days: (number | null)[];
        quarters: (string | null)[];
        agency: Agency | null;
      }
      const lines: Line[] = [];
      for (const r of block) {
        // Single characters in the label column are scan noise (I, l, ., -).
        const labelItems = r.items.filter(
          (i) => i.x < labelMaxX && i.str.length > 1,
        );
        const labelText = labelItems.map((i) => i.str).join(" ");
        const heading = AGENCY_HEADINGS.find(([re]) =>
          re.test(labelText.trim()),
        );
        if (heading) {
          agency = heading[1];
          continue;
        }
        if (
          /^[A-Z .,&-]+$/.test(labelText.trim()) &&
          labelText.trim().length > 3
        ) {
          // Another agency heading or a department label (LABOR, COMMERCE).
          if (/BUREAU|BOARD|SERVICE|ADMINISTRATION|OUTLOOK/.test(labelText))
            agency = null;
        }
        const days: (number | null)[] = Array(12).fill(null);
        const quarters: (string | null)[] = Array(12).fill(null);
        for (const it of r.items) {
          if (it.x < labelMaxX) continue;
          const col = column(it);
          if (col < 0) continue;
          if (/^\d{1,2}$/.test(it.str)) days[col] = Number(it.str);
          else if (/^[1-4]Q'\d{2}$/.test(it.str))
            quarters[col] = normalizePeriod(it.str);
        }
        // Department labels (LABOR, COMMERCE) are dropped, and note lines
        // "(Data are for previous month)" carry no label.
        const label = cleanLabel(
          labelItems
            .map((i) => i.str)
            .filter((s) => !/^[A-Z]{3,}$/.test(s))
            .join(" ")
            .replace(/\(.*$/, ""),
        );
        lines.push({ y: r.y, label, days, quarters, agency });
      }
      // Attach labels split over two lines, and quarter rows to their indicator.
      const hasDays = (l: Line) => l.days.some((d) => d !== null);
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i]!;
        if (!hasDays(l) || !l.label) continue;
        // Neighbouring lines, skipping empty ones (a lone footnote mark).
        const empty = (x: Line) =>
          !x.label && !hasDays(x) && !x.quarters.some(Boolean);
        let pi = i - 1;
        while (pi >= 0 && empty(lines[pi]!)) pi--;
        let ni = i + 1;
        while (ni < lines.length && empty(lines[ni]!)) ni++;
        const prev = lines[pi];
        if (
          prev &&
          !hasDays(prev) &&
          prev.label &&
          prev.y - l.y <= 16 &&
          (/^[a-z]/.test(l.label) || !l.label.includes(" "))
        ) {
          l.label = `${prev.label} ${l.label}`;
          prev.label = "";
        }
        const next = lines[ni];
        if (
          next &&
          !hasDays(next) &&
          next.label &&
          l.y - next.y <= 16 &&
          /[,-]$/.test(l.label)
        ) {
          l.label = `${l.label} ${next.label}`;
          next.label = "";
        }
        for (let j = i + 1; j < lines.length; j++) {
          const q = lines[j]!;
          if (l.y - q.y > 30 || (hasDays(q) && q.label)) break;
          if (q.quarters.some(Boolean)) {
            q.quarters.forEach((p, k) => {
              if (p && !l.quarters[k]) l.quarters[k] = p;
            });
            break;
          }
        }
      }
      for (const l of lines)
        if (l.agency && l.label && hasDays(l))
          out.push({
            agency: l.agency,
            label: l.label,
            days: l.days,
            periods: l.quarters,
          });
    });
  }
  return out;
}

/** Releases of the PFEI schedule for `year`. */
export function ombReleases(
  rowsIn: OmbRow[],
  year: number,
  url: string,
): ParsedRelease[] {
  const out: ParsedRelease[] = [];
  for (const r of rowsIn) {
    const indicator = indicatorKey("US", r.label);
    if (!indicator) continue;
    r.days.forEach((day, m) => {
      if (day === null) return;
      const date = isoDate(year, m + 1, day);
      if (!validDate(date)) return;
      let time: string;
      let timeSource: TimeSource;
      if (r.agency === "BLS") {
        time = OMB_DEFAULT_TIME;
        timeSource = "omb-default";
      } else {
        time = STANDARD_TIME[indicator] ?? OMB_DEFAULT_TIME;
        timeSource = "agency-standard";
      }
      out.push({
        country: "US",
        agency: r.agency,
        releaseName: r.label,
        indicator,
        referencePeriod: r.periods[m] ?? referencePeriod(indicator, date),
        when: { date, time, tz: TIMEZONES.US },
        timeSource,
        status: "confirmed",
        source: "omb",
        sourceUrl: url,
      });
    });
  }
  return out;
}

/** Parses a PFEI PDF into releases. */
export async function parseOmbPdf(
  bytes: Uint8Array,
  year: number,
  url: string,
): Promise<ParsedRelease[]> {
  return ombReleases(parseOmbRows(await pdfItems(bytes)), year, url);
}
