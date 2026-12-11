/** Timezone helpers built on Intl (no tz database dependency). */

const dtf = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
  let f = dtf.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    dtf.set(tz, f);
  }
  return f;
}

/** Wall-clock parts of an instant in `tz`. */
export function wallParts(
  ms: number,
  tz: string,
): { date: string; time: string; offsetMin: number } {
  const p = Object.fromEntries(
    formatter(tz)
      .formatToParts(new Date(ms))
      .map((x) => [x.type, x.value]),
  ) as Record<string, string>;
  const date = `${p.year}-${p.month}-${p.day}`;
  const time = `${p.hour}:${p.minute}`;
  const asUtc = Date.parse(`${date}T${time}:${p.second}Z`);
  const offsetMin = Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000);
  return { date, time, offsetMin };
}

/** UTC epoch ms of a local wall-clock date and time ("HH:MM") in `tz`. */
export function zonedToUtc(date: string, time: string, tz: string): number {
  const guess = Date.parse(`${date}T${time}:00Z`);
  // Two passes settle the offset, including across DST changes.
  let ms = guess - wallParts(guess, tz).offsetMin * 60000;
  ms = guess - wallParts(ms, tz).offsetMin * 60000;
  return ms;
}

export function formatOffset(min: number): string {
  const sign = min < 0 ? "-" : "+";
  const a = Math.abs(min);
  return `${sign}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
}

export interface Scheduled {
  /** Local release date, YYYY-MM-DD. */
  scheduledDate: string;
  /** Local release time, HH:MM, or null when the source gives none. */
  scheduledTime: string | null;
  timezone: string;
  /** ISO 8601 with the local UTC offset, e.g. 2026-11-13T08:30:00-05:00; the date alone when there is no time. */
  scheduledAt: string;
  /** ISO 8601 UTC instant, or null when there is no time. */
  scheduledAtUtc: string | null;
}

/** Normalizes a local date/time in `tz`. */
export function fromLocal(
  date: string,
  time: string | null,
  tz: string,
): Scheduled {
  if (!time)
    return {
      scheduledDate: date,
      scheduledTime: null,
      timezone: tz,
      scheduledAt: date,
      scheduledAtUtc: null,
    };
  const ms = zonedToUtc(date, time, tz);
  const w = wallParts(ms, tz);
  return {
    scheduledDate: w.date,
    scheduledTime: w.time,
    timezone: tz,
    scheduledAt: `${w.date}T${w.time}:00${formatOffset(w.offsetMin)}`,
    scheduledAtUtc: new Date(ms).toISOString(),
  };
}

/** Normalizes a UTC instant to local time in `tz`. */
export function fromUtc(iso: string, tz: string): Scheduled | null {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const w = wallParts(ms, tz);
  return {
    scheduledDate: w.date,
    scheduledTime: w.time,
    timezone: tz,
    scheduledAt: `${w.date}T${w.time}:00${formatOffset(w.offsetMin)}`,
    scheduledAtUtc: new Date(ms).toISOString(),
  };
}

/** "8:30 AM", "10:00 a.m.", "2:00 pm", "noon", "11:30am" to 24h "HH:MM". */
export function parseClock(s: string | null | undefined): string | null {
  const t = (s ?? "").trim().toLowerCase();
  if (t === "noon") return "12:00";
  const m = /^(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\.?/.exec(t);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? "0");
  if (h < 1 || h > 12 || min > 59) return null;
  if (m[3] === "p" && h !== 12) h += 12;
  if (m[3] === "a" && h === 12) h = 0;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

export const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

/** "Nov", "November", "nov." to 1-12; null when unknown. */
export function monthNumber(s: string): number | null {
  const t = s.trim().toLowerCase().replace(/\.$/, "");
  if (t.length < 3) return null;
  const i = MONTHS.findIndex((m) => m.startsWith(t.slice(0, 3)));
  return i >= 0 && MONTHS[i]!.startsWith(t) ? i + 1 : null;
}

export const isoDate = (y: number, m: number, d: number): string =>
  `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** Valid calendar date check for an ISO YYYY-MM-DD. */
export function validDate(iso: string): boolean {
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;
}

export const addDays = (date: string, n: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000)
    .toISOString()
    .slice(0, 10);

/** Today's date in `tz`. */
export const todayIn = (tz: string, now: Date = new Date()): string =>
  wallParts(now.getTime(), tz).date;
