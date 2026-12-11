import {
  diffSnapshots,
  nextSnapshot,
  type ChangeRow,
  type Snapshot,
} from "./diff.js";
import {
  dedupe,
  finalize,
  type ReleaseEvent,
  type SourceId,
} from "./events.js";
import { RobotsBlockedError, type Http } from "./http.js";
import { toIcs } from "./ics.js";
import type { NormalizedInput } from "./input.js";
import { SOURCE_DEFS, type SourceDef } from "./sources/index.js";

export type SourceStatus = "ok" | "skipped-robots" | "failed" | "not-selected";

export interface SourceReport {
  source: SourceId;
  status: SourceStatus;
  /** Releases parsed from the source (before filters and de-duplication). */
  parsed: number;
  /** Rows of this source in the output (after filters and de-duplication). */
  rows: number;
  message?: string;
}

export interface RunDeps {
  http: Http;
  /** Push a row; false = charge limit reached. */
  emit: (row: ReleaseEvent | ChangeRow) => Promise<boolean>;
  loadSnapshot?: () => Promise<Snapshot | null>;
  saveSnapshot?: (s: Snapshot) => Promise<void>;
  saveIcs?: (ics: string) => Promise<void>;
  now?: () => Date;
  log?: (msg: string) => void;
  warn?: (msg: string) => void;
  sources?: SourceDef[];
}

export interface RunResult {
  sources: SourceReport[];
  releases: number;
  changes: number;
  emitted: number;
  stopReason: "end" | "maxItems" | "budget";
  baseline: boolean;
}

/** Sources needed for the selected countries and agencies. */
export function selectSources(
  input: NormalizedInput,
  defs: SourceDef[] = SOURCE_DEFS,
): SourceDef[] {
  return defs.filter(
    (s) =>
      (!input.countries.length ||
        [s.country, ...(s.alsoCountries ?? [])].some((c) =>
          input.countries.includes(c),
        )) &&
      (!input.agencies.length ||
        s.agencies.some((a) => input.agencies.includes(a))),
  );
}

export function matches(e: ReleaseEvent, input: NormalizedInput): boolean {
  if (input.countries.length && !input.countries.includes(e.country))
    return false;
  if (input.agencies.length && !input.agencies.includes(e.agency)) return false;
  if (input.indicators.length) {
    if (!e.indicator || !input.indicators.includes(e.indicator)) return false;
  } else if (!e.indicator && !input.includeOtherReleases) return false;
  return e.scheduledDate >= input.dateFrom && e.scheduledDate <= input.dateTo;
}

export const filterKey = (input: NormalizedInput): string =>
  JSON.stringify([
    [...input.countries].sort(),
    [...input.agencies].sort(),
    [...input.indicators].sort(),
    input.includeOtherReleases,
  ]);

export async function runCalendar(
  input: NormalizedInput,
  deps: RunDeps,
): Promise<RunResult> {
  const log = deps.log ?? (() => {});
  const warn = deps.warn ?? log;
  const now = (deps.now ?? (() => new Date()))();
  const defs = deps.sources ?? SOURCE_DEFS;
  const selected = new Set(selectSources(input, defs));

  const reports = new Map<SourceId, SourceReport>();
  const all: ReleaseEvent[] = [];
  await Promise.all(
    defs.map(async (def) => {
      const report: SourceReport = {
        source: def.id,
        status: "not-selected",
        parsed: 0,
        rows: 0,
      };
      reports.set(def.id, report);
      if (!selected.has(def)) return;
      try {
        await deps.http.assertAllowed(def.entryUrl);
        const parsed = await def.fetch({
          http: deps.http,
          from: input.dateFrom,
          to: input.dateTo,
          includeOtherReleases:
            input.includeOtherReleases && !input.indicators.length,
          log,
        });
        const fetchedAt = new Date().toISOString();
        for (const p of parsed) {
          const e = finalize(p, fetchedAt);
          if (e) all.push(e);
        }
        report.status = "ok";
        report.parsed = parsed.length;
        log(`${def.title}: ${parsed.length} releases parsed.`);
      } catch (e) {
        const msg = (e as Error).message;
        if (e instanceof RobotsBlockedError) {
          report.status = "skipped-robots";
          warn(`${def.title} skipped: ${msg}`);
        } else {
          report.status = "failed";
          warn(`${def.title} failed: ${msg}`);
        }
        report.message = msg.slice(0, 300);
      }
    }),
  );

  const releases = dedupe(all).filter((e) => matches(e, input));
  for (const e of releases) reports.get(e.source)!.rows += 1;
  const okSources = new Set(
    [...reports.values()].filter((r) => r.status === "ok").map((r) => r.source),
  );

  const result: RunResult = {
    sources: defs.map((d) => reports.get(d.id)!),
    releases: releases.length,
    changes: 0,
    emitted: 0,
    stopReason: "end",
    baseline: false,
  };

  if (input.outputFormat === "datasetAndIcs")
    await deps.saveIcs?.(toIcs(releases, now));

  let rows: (ReleaseEvent | ChangeRow)[] = releases;
  if (input.mode === "changes") {
    const ctx = {
      okSources,
      now,
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      filterKey: filterKey(input),
    };
    const prev = (await deps.loadSnapshot?.()) ?? null;
    if (!prev || prev.filterKey !== ctx.filterKey) {
      result.baseline = true;
      log(
        prev
          ? `Saved snapshot "${input.stateKey}" used other filters: starting a new baseline.`
          : `No saved snapshot "${input.stateKey}": this run is the baseline (no change rows).`,
      );
      rows = [];
    } else {
      rows = diffSnapshots(prev, releases, ctx);
    }
    result.changes = rows.length;
    await deps.saveSnapshot?.(nextSnapshot(prev, releases, ctx));
  }

  for (const row of rows) {
    if (result.emitted >= input.maxItems) {
      result.stopReason = "maxItems";
      break;
    }
    const more = await deps.emit(row);
    result.emitted += 1;
    if (!more) {
      result.stopReason = "budget";
      break;
    }
  }
  return result;
}
