import { ADAPTERS } from "./adapters/index.js";
import {
  buildWhere,
  finishRecord,
  matchesFilters,
  type QueryClient,
  type StateAdapter,
} from "./adapters/types.js";
import type { NormalizedInput } from "./input.js";
import type { LicenseRecord } from "./record.js";

export interface RunDeps {
  client: QueryClient;
  /** Push + charge one item. Return `false` to stop (charge limit reached). */
  emit: (item: LicenseRecord) => Promise<boolean>;
  /** Today's date (YYYY-MM-DD), for status and date filters. */
  today: string;
  log?: (msg: string) => void;
  /** Rows per Socrata request. */
  pageSize?: number;
  /** Safety net against runaway scans. */
  maxPagesPerState?: number;
  /** Override the adapter registry (tests). */
  adapters?: Record<string, StateAdapter>;
}

export interface StateStats {
  pages: number;
  rows: number;
  emitted: number;
  skippedFilter: number;
  status: "ok" | "exhausted" | "pageLimit" | "skipped" | "failed";
  error?: string;
}

export interface RunStats {
  emitted: number;
  stopReason: "maxItems" | "exhausted" | "budget";
  states: Record<string, StateStats>;
}

export const MAX_PAGE_SIZE = 1000;

/** Records for one state, after dedupe and client-side filters. */
async function* streamState(
  adapter: StateAdapter,
  input: NormalizedInput,
  deps: RunDeps,
  st: StateStats,
): AsyncGenerator<LicenseRecord> {
  const where = buildWhere(adapter, input, deps.today);
  if (where === null) {
    st.status = "skipped";
    st.error = "issuedAfter not supported: dataset has no issue date.";
    return;
  }
  const pageSize =
    deps.pageSize ?? Math.min(MAX_PAGE_SIZE, Math.max(100, input.maxItems));
  const maxPages = deps.maxPagesPerState ?? 500;
  const emitted = new Set<string>();

  for (let offset = 0; ; offset += pageSize) {
    if (st.pages >= maxPages) {
      st.status = "pageLimit";
      return;
    }
    const rows = await deps.client.query(adapter.domain, adapter.datasetId, {
      where: where || undefined,
      order: adapter.order,
      limit: pageSize,
      offset,
    });
    st.pages += 1;
    st.rows += rows.length;

    for (const row of rows) {
      const partial = adapter.toRecord(row, deps.today);
      if (!partial) continue;
      const key = `${partial.licenseNumber}|${partial.licenseTypeCode ?? partial.licenseType ?? ""}`;
      if (emitted.has(key)) continue;
      emitted.add(key);
      if (!matchesFilters(partial, input)) {
        st.skippedFilter += 1;
        continue;
      }
      yield finishRecord(adapter, partial, row, input.includeRaw);
    }
    if (rows.length < pageSize) {
      st.status = "exhausted";
      return;
    }
  }
}

/**
 * Stream all selected states round-robin (one record from each in turn), so
 * a small maxItems still covers every state. A failing state is logged and
 * dropped; the run fails only if every state fails.
 */
export async function runFeed(
  input: NormalizedInput,
  deps: RunDeps,
): Promise<RunStats> {
  const log = deps.log ?? (() => {});
  const registry: Record<string, StateAdapter> = deps.adapters ?? ADAPTERS;
  const stats: RunStats = { emitted: 0, stopReason: "exhausted", states: {} };

  const active = input.states.map((code) => {
    const adapter = registry[code];
    if (!adapter) throw new Error(`No adapter for state ${code}`);
    const st: StateStats = {
      pages: 0,
      rows: 0,
      emitted: 0,
      skippedFilter: 0,
      status: "ok",
    };
    stats.states[code] = st;
    return { code, st, it: streamState(adapter, input, deps, st) };
  });

  const closeAll = async () => {
    await Promise.allSettled(active.map((a) => a.it.return(undefined)));
  };

  while (active.length) {
    for (let i = 0; i < active.length;) {
      const a = active[i]!;
      let next: IteratorResult<LicenseRecord>;
      try {
        next = await a.it.next();
      } catch (e) {
        a.st.status = "failed";
        a.st.error = (e as Error).message.slice(0, 500);
        log(`${a.code}: failed, skipping state: ${a.st.error}`);
        active.splice(i, 1);
        continue;
      }
      if (next.done) {
        if (a.st.status === "skipped") log(`${a.code}: ${a.st.error}`);
        active.splice(i, 1);
        continue;
      }
      const more = await deps.emit(next.value);
      stats.emitted += 1;
      a.st.emitted += 1;
      if (!more) {
        stats.stopReason = "budget";
        await closeAll();
        return stats;
      }
      if (stats.emitted >= input.maxItems) {
        stats.stopReason = "maxItems";
        await closeAll();
        return stats;
      }
      i += 1;
    }
  }

  const all = Object.values(stats.states);
  if (all.length && all.every((s) => s.status === "failed")) {
    throw new Error(
      `All states failed: ${Object.entries(stats.states)
        .map(([c, s]) => `${c}: ${s.error}`)
        .join("; ")}`,
    );
  }
  return stats;
}
