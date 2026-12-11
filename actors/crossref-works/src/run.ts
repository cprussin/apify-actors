import {
  MAX_ROWS,
  toRecord,
  type WorkRecord,
  type WorksParams,
  type WorksResponse,
} from "./crossref.js";
import { DATE_FIELDS, type NormalizedInput } from "./input.js";

export interface Window {
  from?: string;
  until?: string;
  /** True when the window comes from the saved state (no fromDate given). */
  tracked: boolean;
}

export const addDays = (iso: string, n: number): string =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000)
    .toISOString()
    .slice(0, 10);

/**
 * Date window. Search, or any mode with fromDate: as given. newSince and
 * retractions without fromDate: whole UTC days after the last tracked run
 * (yesterday on the first run) up to yesterday, so runs never overlap.
 */
export function computeWindow(
  input: NormalizedInput,
  lastUntil: string | null,
  today: string,
): Window {
  if (input.mode === "search" || input.fromDate)
    return {
      ...(input.fromDate ? { from: input.fromDate } : {}),
      ...(input.untilDate ? { until: input.untilDate } : {}),
      tracked: false,
    };
  const yesterday = addDays(today, -1);
  return {
    from: lastUntil ? addDays(lastUntil, 1) : yesterday,
    until: input.untilDate ?? yesterday,
    tracked: true,
  };
}

export function buildFilters(
  input: NormalizedInput,
  w: Window,
): [string, string][] {
  const f: [string, string][] = [];
  if (input.mode === "retractions") f.push(["update-type", "retraction"]);
  for (const v of input.issns) f.push(["issn", v]);
  for (const v of input.memberIds) f.push(["member", v]);
  for (const v of input.types) f.push(["type", v]);
  for (const v of input.funderIds) f.push(["funder", v]);
  const field = DATE_FIELDS[input.dateField];
  if (w.from) f.push([`from-${field}-date`, w.from]);
  if (w.until) f.push([`until-${field}-date`, w.until]);
  return f;
}

export interface RunDeps {
  works: (p: Omit<WorksParams, "mailto">) => Promise<WorksResponse>;
  /** Push one record; false = charge limit reached, stop. */
  emit: (r: WorkRecord) => Promise<boolean>;
  /** Rows per request (default 1,000, the API maximum). */
  pageSize?: number;
  now?: () => Date;
}

export interface RunStats {
  from: string | null;
  until: string | null;
  total: number | null;
  emitted: number;
  pages: number;
  stopReason: "maxItems" | "budget" | "end" | "empty-window";
}

/** Cursor-page through /works until maxItems, the budget or the end. */
export async function runWorks(
  input: NormalizedInput,
  window: Window,
  deps: RunDeps,
): Promise<RunStats> {
  const now = deps.now ?? (() => new Date());
  const stats: RunStats = {
    from: window.from ?? null,
    until: window.until ?? null,
    total: null,
    emitted: 0,
    pages: 0,
    stopReason: "end",
  };
  if (window.from && window.until && window.from > window.until) {
    stats.stopReason = "empty-window";
    stats.total = 0;
    return stats;
  }
  const filters = buildFilters(input, window);
  const rows = Math.min(deps.pageSize ?? MAX_ROWS, input.maxItems);
  const seen = new Set<string>();
  let cursor = "*";
  for (;;) {
    const res = await deps.works({
      ...(input.query ? { query: input.query } : {}),
      ...(input.queryAuthor ? { queryAuthor: input.queryAuthor } : {}),
      ...(input.publisherName ? { queryPublisher: input.publisherName } : {}),
      filters,
      ...(input.sort ? { sort: input.sort, order: input.order } : {}),
      rows,
      cursor,
    });
    stats.pages += 1;
    stats.total ??= res.message["total-results"];
    const scrapedAt = now().toISOString();
    for (const w of res.message.items) {
      const doi = w.DOI?.toLowerCase();
      if (!doi || seen.has(doi)) continue;
      seen.add(doi);
      if (stats.emitted >= input.maxItems) {
        stats.stopReason = "maxItems";
        return stats;
      }
      if (!(await deps.emit(toRecord(w, scrapedAt)))) {
        stats.stopReason = "budget";
        return stats;
      }
      stats.emitted += 1;
    }
    const next = res.message["next-cursor"];
    if (res.message.items.length < rows || !next) return stats;
    if (stats.emitted >= input.maxItems) {
      stats.stopReason =
        stats.emitted >= (stats.total ?? Infinity) ? "end" : "maxItems";
      return stats;
    }
    cursor = next;
  }
}
