import {
  toRecord,
  type CompanyRecord,
  type Found,
  type Register,
} from "./krs.js";
import type { NormalizedInput } from "./input.js";

export interface RunDeps {
  company: (krs: string, registers: Register[]) => Promise<Found | null>;
  bulletin: (
    date: string,
    hours?: { from: number; to: number },
  ) => Promise<string[]>;
  /** Push one record; false = charge limit reached, stop. */
  emit: (r: CompanyRecord) => Promise<boolean>;
  log?: (msg: string) => void;
  now?: () => Date;
  /** Parallel requests (≤3 keeps it polite). */
  concurrency?: number;
  /** Pause after each request, per worker. */
  delayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface RunStats {
  bulletinDays: number;
  changed: number;
  fetched: number;
  notFound: number;
  skippedNotNew: number;
  emitted: number;
  stopReason: "maxItems" | "budget" | "end";
}

/**
 * KRS numbers are assigned in order at first registration, so scanning
 * changed numbers newest first, this many registered-before-range companies
 * in a row means no newer registrations remain.
 */
export const NEW_SCAN_PATIENCE = 30;

/**
 * Look up the given KRS numbers, then every company in the Biuletyn for the
 * date range (newest KRS numbers first), in small parallel batches.
 */
export async function runLookup(
  input: NormalizedInput,
  deps: RunDeps,
): Promise<RunStats> {
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? (() => {});
  const sleep =
    deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const delayMs = deps.delayMs ?? 250;
  const concurrency = Math.max(1, Math.min(3, deps.concurrency ?? 3));
  const stats: RunStats = {
    bulletinDays: 0,
    changed: 0,
    fetched: 0,
    notFound: 0,
    skippedNotNew: 0,
    emitted: 0,
    stopReason: "end",
  };

  // Changed KRS numbers -> bulletin days they appear in.
  const changedOn = new Map<string, string[]>();
  for (const date of input.dates) {
    const list = await deps.bulletin(date, input.hours);
    await sleep(delayMs);
    stats.bulletinDays += 1;
    for (const k of list) {
      const days = changedOn.get(k);
      if (days) days.push(date);
      else changedOn.set(k, [date]);
    }
  }
  stats.changed = changedOn.size;
  if (input.dates.length)
    log(
      `Biuletyn ${input.dates[0]}..${input.dates.at(-1)}: ${changedOn.size} changed KRS numbers.`,
    );

  const lookups = input.krsNumbers;
  const explicit = new Set(lookups);
  const delta = [...changedOn.keys()]
    .filter((k) => !explicit.has(k))
    .sort()
    .reverse();
  const queue = [...lookups, ...delta];
  const first = input.dates[0];
  const last = input.dates.at(-1);
  let olderInARow = 0;

  for (let i = 0; i < queue.length; i += concurrency) {
    const batch = queue.slice(i, i + concurrency);
    const found = await Promise.all(
      batch.map(async (k) => {
        const f = await deps.company(k, input.registers);
        await sleep(delayMs);
        return f;
      }),
    );
    const scrapedAt = now().toISOString();
    for (const [j, f] of found.entries()) {
      const krs = batch[j]!;
      stats.fetched += 1;
      if (!f) {
        stats.notFound += 1;
        if (explicit.has(krs))
          log(
            `KRS ${krs} not found in register(s) ${input.registers.join("/")}.`,
          );
        continue;
      }
      const rec = toRecord(f.doc, {
        krs,
        register: f.register,
        sourceUrl: f.url,
        scrapedAt,
        bulletinDates: changedOn.get(krs) ?? [],
      });
      if (input.newlyRegisteredOnly && !explicit.has(krs)) {
        const d = rec.registrationDate;
        if (!d || d < first! || d > last!) {
          stats.skippedNotNew += 1;
          if (d && d < first!) olderInARow += 1;
          if (olderInARow >= NEW_SCAN_PATIENCE) {
            log(
              `${NEW_SCAN_PATIENCE} older companies in a row: no newer registrations left.`,
            );
            return stats;
          }
          continue;
        }
        olderInARow = 0;
      }
      if (!(await deps.emit(rec))) {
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
