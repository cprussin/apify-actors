import { fold, type Lookups } from "./codebooks.js";
import type { NormalizedInput } from "./input.js";
import {
  ItemSplitter,
  regionCodes,
  toRecord,
  type ApiVacancy,
  type VacancyRecord,
} from "./mpsv.js";

export interface RunDeps {
  lookups: Lookups;
  /** Text chunks of volna-mista.json; the run stops reading early. */
  feed: AsyncIterable<string>;
  /** Push one record; false = charge limit reached, stop. */
  emit: (r: VacancyRecord) => Promise<boolean>;
  now?: () => Date;
}

export interface RunStats {
  scanned: number;
  emitted: number;
  stopReason: "maxItems" | "budget" | "changedSince" | "end";
}

/**
 * The feed is sorted by datumZmeny, newest first. A run with changedSince
 * stops after this many consecutive older vacancies (tolerates small
 * ordering glitches without reading the whole file).
 */
export const OLDER_STREAK_STOP = 500;

/** Salary as CZK per month; hourly rates use weekly hours (default 40). */
export function monthlySalary(r: VacancyRecord): number | null {
  const top = Math.max(r.salaryFrom ?? 0, r.salaryTo ?? 0);
  if (!top) return null;
  if (r.salaryUnit === "hour")
    return Math.round((top * (r.hoursPerWeek || 40) * 52) / 12);
  return top;
}

export function matches(
  v: ApiVacancy,
  r: VacancyRecord,
  input: NormalizedInput,
  lookups: Lookups,
): boolean {
  if (
    input.regions.length &&
    !regionCodes(v, lookups).some((c) => input.regions.includes(c))
  )
    return false;
  if (
    input.iscoCodes.length &&
    !input.iscoCodes.some((p) => r.iscoCode?.startsWith(p))
  )
    return false;
  if (
    input.foreignerEligibleOnly &&
    !(r.foreignersNonEuAllowed || r.blueCard || r.employeeCard)
  )
    return false;
  if (input.minSalary !== undefined) {
    const s = monthlySalary(r);
    if (s === null || s < input.minSalary) return false;
  }
  if (input.keywords.length) {
    const hay = fold(
      [r.title, r.iscoName, r.employerName, r.workplaceName].join(" "),
    );
    if (!input.keywords.some((k) => hay.includes(k))) return false;
  }
  return true;
}

export async function runVacancies(
  input: NormalizedInput,
  deps: RunDeps,
): Promise<RunStats> {
  const now = deps.now ?? (() => new Date());
  const stats: RunStats = { scanned: 0, emitted: 0, stopReason: "end" };
  const since = input.changedSince ? Date.parse(input.changedSince) : null;
  const splitter = new ItemSplitter();
  const scrapedAt = now().toISOString();
  let olderStreak = 0;
  for await (const chunk of deps.feed) {
    for (const text of splitter.push(chunk)) {
      stats.scanned += 1;
      const v = JSON.parse(text) as ApiVacancy;
      if (since !== null) {
        const changed = Date.parse(v.datumZmeny ?? "");
        if (!(changed >= since)) {
          if (++olderStreak >= OLDER_STREAK_STOP) {
            stats.stopReason = "changedSince";
            return stats;
          }
          continue;
        }
        olderStreak = 0;
      }
      const r = toRecord(v, deps.lookups, scrapedAt);
      if (!matches(v, r, input, deps.lookups)) continue;
      if (!(await deps.emit(r))) {
        stats.stopReason = "budget";
        return stats;
      }
      stats.emitted += 1;
      if (stats.emitted >= input.maxItems) {
        stats.stopReason = "maxItems";
        return stats;
      }
    }
  }
  return stats;
}
