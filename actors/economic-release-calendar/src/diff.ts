import type { ReleaseEvent, SourceId, Status } from "./events.js";

export type ChangeType = "added" | "removed" | "rescheduled" | "status-changed";

export interface ChangeRow extends Omit<ReleaseEvent, "type"> {
  type: "change";
  changeType: ChangeType;
  previousScheduledAt: string | null;
  previousStatus: Status | null;
}

export interface Snapshot {
  version: 1;
  savedAt: string;
  /** Filters the snapshot was taken with; a different set restarts the baseline. */
  filterKey: string;
  dateFrom: string;
  dateTo: string;
  /** Last listed release date per source (StatCan lists two weeks ahead, ABS ~6 months). */
  coverage: Partial<Record<SourceId, string>>;
  events: ReleaseEvent[];
}

export interface DiffContext {
  /** Sources read successfully in this run. */
  okSources: Set<SourceId>;
  /** Current time, to ignore releases that have just happened. */
  now: Date;
  dateFrom: string;
  dateTo: string;
}

/** Whether a release is still ahead of `now`. */
const upcoming = (e: ReleaseEvent, now: Date): boolean =>
  e.scheduledAtUtc
    ? Date.parse(e.scheduledAtUtc) > now.getTime()
    : e.scheduledDate > now.toISOString().slice(0, 10);

export function coverageOf(
  events: ReleaseEvent[],
): Partial<Record<SourceId, string>> {
  const out: Partial<Record<SourceId, string>> = {};
  for (const e of events)
    if (!out[e.source] || e.scheduledDate > out[e.source]!)
      out[e.source] = e.scheduledDate;
  return out;
}

/**
 * Changes between the previous snapshot and the current releases.
 * - added: a new release on a date the previous run already covered
 *   (not one that only entered the window or the source's horizon);
 * - removed: a previously listed upcoming release that is gone, from a
 *   source read successfully in both runs;
 * - rescheduled: same release, different date or time;
 * - status-changed: e.g. provisional -> confirmed, or cancelled.
 */
export function diffSnapshots(
  prev: Snapshot,
  current: ReleaseEvent[],
  ctx: DiffContext,
): ChangeRow[] {
  const before = new Map(prev.events.map((e) => [e.eventId, e]));
  const now = new Map(current.map((e) => [e.eventId, e]));
  const out: ChangeRow[] = [];
  const row = (
    e: ReleaseEvent,
    changeType: ChangeType,
    p: ReleaseEvent | null,
  ): ChangeRow => ({
    ...e,
    type: "change",
    changeType,
    previousScheduledAt: p?.scheduledAt ?? null,
    previousStatus: p?.status ?? null,
  });
  const covered = (e: ReleaseEvent): boolean => {
    const horizon = prev.coverage[e.source];
    return (
      e.scheduledDate >= prev.dateFrom &&
      e.scheduledDate <= prev.dateTo &&
      !!horizon &&
      e.scheduledDate <= horizon
    );
  };
  for (const e of current) {
    if (!upcoming(e, ctx.now)) continue;
    const p = before.get(e.eventId);
    if (!p) {
      if (covered(e)) out.push(row(e, "added", null));
    } else if (p.scheduledAt !== e.scheduledAt) {
      out.push(row(e, "rescheduled", p));
    } else if (p.status !== e.status) {
      out.push(row(e, "status-changed", p));
    }
  }
  for (const p of prev.events) {
    if (now.has(p.eventId)) continue;
    if (!ctx.okSources.has(p.source) || !upcoming(p, ctx.now)) continue;
    if (p.scheduledDate < ctx.dateFrom || p.scheduledDate > ctx.dateTo)
      continue;
    out.push(row(p, "removed", p));
  }
  return out;
}

/**
 * Next snapshot: current releases, plus the previous releases of sources
 * that failed or were skipped this run (so they are not reported as added
 * when the source comes back).
 */
export function nextSnapshot(
  prev: Snapshot | null,
  current: ReleaseEvent[],
  ctx: DiffContext & { filterKey: string },
): Snapshot {
  const kept = (prev?.events ?? []).filter(
    (e) => !ctx.okSources.has(e.source) && upcoming(e, ctx.now),
  );
  const events = [...current, ...kept];
  const coverage = coverageOf(current);
  for (const [s, d] of Object.entries(prev?.coverage ?? {}))
    if (!ctx.okSources.has(s as SourceId)) coverage[s as SourceId] = d;
  return {
    version: 1,
    savedAt: ctx.now.toISOString(),
    filterKey: ctx.filterKey,
    dateFrom: ctx.dateFrom,
    dateTo: ctx.dateTo,
    coverage,
    events,
  };
}
