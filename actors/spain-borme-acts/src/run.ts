import {
  dayPath,
  sumarioUrl,
  type ActRecord,
  type ParsedEntry,
  type Sumario,
  type SumarioDoc,
} from "./borme.js";
import {
  addDays,
  dayRange,
  isWeekday,
  MAX_DAYS,
  normName,
  type NormalizedInput,
} from "./input.js";

/** sinceLastRun cursor: the last entry processed. */
export interface Cursor {
  date: string;
  entry: number;
  /** The whole day was processed; the next run starts the day after. */
  complete: boolean;
}

export interface RunDeps {
  sumario: (date: string) => Promise<Sumario | null>;
  page: (doc: SumarioDoc) => Promise<ParsedEntry[] | null>;
  /** robots.txt check for a URL or path (never fetched here). */
  allowed: (urlOrPath: string) => boolean;
  /** Push one record; false = charge limit reached, stop. */
  emit: (r: ActRecord) => Promise<boolean>;
  loadCursor?: () => Promise<Cursor | null>;
  saveCursor?: (c: Cursor) => Promise<void>;
  today: string;
  now?: () => Date;
  log?: (msg: string) => void;
}

export interface RunStats {
  days: string[];
  bormeDays: number;
  daysSkippedByRobots: number;
  docs: number;
  docsSkippedByRobots: number;
  entries: number;
  matched: number;
  emitted: number;
  stopReason: "maxItems" | "budget" | "end";
  cursor: Cursor | null;
}

/** How far back to look for the latest published BORME. */
export const LATEST_LOOKBACK_DAYS = 10;

export function provinceMatches(province: string, queries: string[]): boolean {
  if (!queries.length) return true;
  const p = normName(province);
  return queries.some((q) => p.includes(q));
}

export function entryMatches(e: ParsedEntry, input: NormalizedInput): boolean {
  if (
    input.actTypes.length &&
    !e.actKeys.some((k) => input.actTypes.includes(k))
  )
    return false;
  if (
    input.cnaePrefixes.length &&
    !e.cnae.some((c) => input.cnaePrefixes.some((p) => c.startsWith(p)))
  )
    return false;
  if (input.minCapital !== null) {
    const cap = e.capitalEur ?? e.resultingCapitalEur;
    if (cap === null || cap < input.minCapital) return false;
  }
  if (input.mode === "company") {
    const names = [e.companyName, e.newName]
      .filter((n): n is string => !!n)
      .map((n) => ` ${normName(n)} `);
    if (
      !input.companyNames.some((q) => names.some((n) => n.includes(` ${q} `)))
    )
      return false;
  }
  return true;
}

export async function runActs(
  input: NormalizedInput,
  deps: RunDeps,
): Promise<RunStats> {
  const log = deps.log ?? (() => {});
  const now = deps.now ?? (() => new Date());
  const stats: RunStats = {
    days: [],
    bormeDays: 0,
    daysSkippedByRobots: 0,
    docs: 0,
    docsSkippedByRobots: 0,
    entries: 0,
    matched: 0,
    emitted: 0,
    stopReason: "end",
    cursor: null,
  };
  const sumarios = new Map<string, Sumario | null>();
  const dayAllowed = (date: string): boolean => {
    const ok = deps.allowed(dayPath(date)) && deps.allowed(sumarioUrl(date));
    if (!ok) {
      stats.daysSkippedByRobots += 1;
      log(`${date}: whole day removed by robots.txt; skipped.`);
    }
    return ok;
  };
  const getSumario = async (date: string): Promise<Sumario | null> => {
    if (!sumarios.has(date)) sumarios.set(date, await deps.sumario(date));
    return sumarios.get(date)!;
  };

  /** Most recent weekday with a published (and allowed) BORME. */
  const latest = async (): Promise<string | null> => {
    for (let i = 0; i < LATEST_LOOKBACK_DAYS; i++) {
      const d = addDays(deps.today, -i);
      if (!isWeekday(d) || !dayAllowed(d)) continue;
      if (await getSumario(d)) return d;
    }
    return null;
  };

  let cursor: Cursor | null = null;
  let dates: string[];
  if (input.mode === "sinceLastRun") {
    cursor = (await deps.loadCursor?.()) ?? null;
    if (!cursor) {
      const d = await latest();
      dates = d ? [d] : [];
      log(
        `No saved state for "${input.stateKey}": starting with ${d ?? "nothing"}.`,
      );
    } else {
      let start = cursor.complete ? addDays(cursor.date, 1) : cursor.date;
      const earliest = addDays(deps.today, -(MAX_DAYS - 1));
      if (start < earliest) {
        log(
          `State is from ${cursor.date}; reading only the last ${MAX_DAYS} days.`,
        );
        start = earliest;
      }
      dates =
        start <= deps.today
          ? dayRange(start, deps.today).filter(isWeekday)
          : [];
      log(
        `Since last run (${cursor.date} entry ${cursor.entry}${cursor.complete ? ", day complete" : ""}): ${dates.length} day(s).`,
      );
    }
  } else if (input.dates) {
    dates = input.dates;
  } else {
    const d = await latest();
    dates = d ? [d] : [];
  }
  stats.days = dates;

  let last: Cursor | null = cursor;
  for (const date of dates) {
    if (sumarios.get(date) === undefined && !dayAllowed(date)) continue;
    const sum = await getSumario(date);
    if (!sum) {
      log(`${date}: no BORME published.`);
      continue;
    }
    stats.bormeDays += 1;
    const docs = sum.docs.filter((d) =>
      provinceMatches(d.province, input.provinces),
    );
    log(
      `${date}: BORME ${sum.number ?? "?"}, ${docs.length}/${sum.docs.length} Section A province documents.`,
    );
    let dayMax = last?.date === date ? last.entry : 0;
    for (const doc of docs) {
      if (
        !deps.allowed(doc.htmlUrl) ||
        (doc.pdfUrl !== null && !deps.allowed(doc.pdfUrl))
      ) {
        stats.docsSkippedByRobots += 1;
        log(`${doc.id} (${doc.province}): removed by robots.txt; skipped.`);
        continue;
      }
      const entries = await deps.page(doc);
      stats.docs += 1;
      if (!entries) {
        log(`${doc.id}: not found.`);
        continue;
      }
      const scrapedAt = now().toISOString();
      for (const e of entries) {
        if (cursor && date === cursor.date && e.entryNumber <= cursor.entry)
          continue;
        stats.entries += 1;
        dayMax = Math.max(dayMax, e.entryNumber);
        if (!entryMatches(e, input)) continue;
        stats.matched += 1;
        const rec: ActRecord = {
          ...e,
          province: doc.province,
          bormeDate: date,
          bormeNumber: sum.number,
          bormeId: doc.id,
          sourceUrl: doc.htmlUrl,
          pdfUrl: doc.pdfUrl,
          scrapedAt,
        };
        const more = await deps.emit(rec);
        stats.emitted += 1;
        const stop = !more
          ? "budget"
          : stats.emitted >= input.maxItems
            ? "maxItems"
            : null;
        if (stop) {
          stats.stopReason = stop;
          stats.cursor = { date, entry: e.entryNumber, complete: false };
          await deps.saveCursor?.(stats.cursor);
          return stats;
        }
      }
    }
    last = { date, entry: dayMax, complete: true };
  }
  stats.cursor = last;
  if (last && last !== cursor) await deps.saveCursor?.(last);
  return stats;
}
