import type { ReleaseEvent } from "./events.js";

const escapeText = (s: string): string =>
  s
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");

/** Folds a content line at 75 octets (RFC 5545 3.1). */
export function foldLine(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let current = "";
  let size = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    const limit = parts.length ? 74 : 75;
    if (size + n > limit) {
      parts.push(current);
      current = "";
      size = 0;
    }
    current += ch;
    size += n;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

const stamp = (iso: string): string =>
  iso.replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/** iCalendar (RFC 5545) file of the releases; times in UTC, all-day when no time is known. */
export function toIcs(events: ReleaseEvent[], now: Date = new Date()): string {
  const dtstamp = stamp(now.toISOString());
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//cprussin//economic-release-calendar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:Economic release calendar",
  ];
  for (const e of events) {
    const summary = `[${e.country}] ${e.releaseName}`;
    const desc = [
      `${e.agencyName}`,
      e.indicator ? `Indicator: ${e.indicator}` : null,
      e.referencePeriod ? `Reference period: ${e.referencePeriod}` : null,
      e.scheduledTime
        ? `Scheduled: ${e.scheduledAt} (${e.timezone}; time source: ${e.timeSource})`
        : `Scheduled: ${e.scheduledDate} (time not published)`,
      `Status: ${e.status}`,
      `Source: ${e.sourceUrl}`,
    ]
      .filter(Boolean)
      .join("\n");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${e.eventId}@economic-release-calendar`,
      `DTSTAMP:${dtstamp}`,
    );
    if (e.scheduledAtUtc) {
      lines.push(`DTSTART:${stamp(e.scheduledAtUtc)}`, "DURATION:PT15M");
    } else {
      const d = e.scheduledDate.replace(/-/g, "");
      lines.push(`DTSTART;VALUE=DATE:${d}`);
    }
    lines.push(
      `SUMMARY:${escapeText(summary)}`,
      `DESCRIPTION:${escapeText(desc)}`,
      `URL:${e.sourceUrl}`,
      `STATUS:${e.status === "cancelled" ? "CANCELLED" : e.status === "confirmed" ? "CONFIRMED" : "TENTATIVE"}`,
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
