import { monthNumber } from "./time.js";

const ORDINALS: Record<string, number> = {
  first: 1,
  "1st": 1,
  second: 2,
  "2nd": 2,
  third: 3,
  "3rd": 3,
  fourth: 4,
  "4th": 4,
};

const M =
  "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

/**
 * Normalizes a reference period: "October 2026" -> "2026-10", "third
 * quarter 2026" / "3rd Quarter 2026" / "4Q'26" / "Q3/2026" / "July to September 2026"
 * -> "2026-Q3", "first half of 2026" -> "2026-H1", "2025" -> "2025".
 * Anything else is returned trimmed; empty -> null.
 */
export function normalizePeriod(s: string | null | undefined): string | null {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  if (!t) return null;
  const l = t.toLowerCase();
  let m = new RegExp(`^${M}\\.? (\\d{4})$`).exec(l);
  if (m) {
    const n = monthNumber(m[1]!);
    if (n) return `${m[2]}-${String(n).padStart(2, "0")}`;
  }
  m =
    /^(first|second|third|fourth|1st|2nd|3rd|4th) quarter(?: of)? (\d{4})$/.exec(
      l,
    );
  if (m) return `${m[2]}-Q${ORDINALS[m[1]!]}`;
  m = /^q([1-4])[ /-]?(\d{4})$/.exec(l) ?? /^(\d{4})[ -]?q([1-4])$/.exec(l);
  if (m) return m[1]!.length === 4 ? `${m[1]}-Q${m[2]}` : `${m[2]}-Q${m[1]}`;
  m = /^([1-4])q'?(\d{2})$/.exec(l);
  if (m) return `20${m[2]}-Q${m[1]}`;
  m = /^(first|second|1st|2nd) half(?: of)? (\d{4})$/.exec(l);
  if (m) return `${m[2]}-H${ORDINALS[m[1]!]}`;
  m = new RegExp(`^${M} (?:to|-) ${M} (\\d{4})$`).exec(l);
  if (m) {
    const a = monthNumber(m[1]!);
    const b = monthNumber(m[2]!);
    if (a && b && b === a + 2 && a % 3 === 1) return `${m[3]}-Q${(a + 2) / 3}`;
  }
  if (/^\d{4}$/.test(l)) return l;
  return t;
}

/** Calendar month YYYY-MM `n` months before the YYYY-MM-DD `date`. */
export function monthsBefore(date: string, n: number): string {
  const y = Number(date.slice(0, 4));
  const mo = Number(date.slice(5, 7)) - 1 - n;
  const yy = y + Math.floor(mo / 12);
  const mm = ((mo % 12) + 12) % 12;
  return `${yy}-${String(mm + 1).padStart(2, "0")}`;
}

/** Last completed calendar quarter before the month of `date`, e.g. 2026-11-25 -> 2026-Q3. */
export function previousQuarter(date: string): string {
  const y = Number(date.slice(0, 4));
  const q = Math.floor((Number(date.slice(5, 7)) - 1) / 3); // current quarter, 0-based
  return q === 0 ? `${y - 1}-Q4` : `${y}-Q${q}`;
}

/** Months between the end of a reference period and the release date (≥ 0). */
export function monthsAfterPeriod(period: string, date: string): number | null {
  let endY: number;
  let endM: number;
  let m = /^(\d{4})-Q([1-4])$/.exec(period);
  if (m) {
    endY = Number(m[1]);
    endM = Number(m[2]) * 3;
  } else if ((m = /^(\d{4})-(\d{2})$/.exec(period))) {
    endY = Number(m[1]);
    endM = Number(m[2]);
  } else return null;
  const y = Number(date.slice(0, 4));
  const mo = Number(date.slice(5, 7));
  return (y - endY) * 12 + (mo - endM);
}
