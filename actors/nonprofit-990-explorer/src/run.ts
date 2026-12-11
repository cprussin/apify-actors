import type { NormalizedInput } from "./input.js";
import {
  padEin,
  PER_PAGE,
  searchRecord,
  toRecord,
  type NonprofitRecord,
  type ProPublicaClient,
} from "./propublica.js";

export interface RunDeps {
  client: Pick<ProPublicaClient, "search" | "organization">;
  /** Push + charge one item. Return `false` to stop (e.g. budget exhausted). */
  emit: (item: NonprofitRecord) => Promise<boolean>;
  log?: (msg: string) => void;
  /** Organizations fetched in parallel (the client enforces the rate limit). */
  concurrency?: number;
}

export interface RunStats {
  emitted: number;
  scanned: number;
  skippedFilter: number;
  notFound: number;
  failed: number;
  pages: number;
  totalResults: number | null;
  stopReason: "maxResults" | "exhausted" | "budget";
}

/** Latest revenue: newest 990 with data, else the IRS master file amount. */
export const latestRevenue = (r: NonprofitRecord): number | null =>
  r.latestFiling?.totalRevenue ?? r.revenueAmount;

export function matchesRevenue(
  r: NonprofitRecord,
  input: NormalizedInput,
): boolean {
  if (input.minRevenue === undefined && input.maxRevenue === undefined)
    return true;
  const rev = latestRevenue(r);
  if (rev === null) return false;
  if (input.minRevenue !== undefined && rev < input.minRevenue) return false;
  if (input.maxRevenue !== undefined && rev > input.maxRevenue) return false;
  return true;
}

export async function runSearch(
  input: NormalizedInput,
  deps: RunDeps,
): Promise<RunStats> {
  const log = deps.log ?? (() => {});
  const concurrency = Math.max(1, deps.concurrency ?? 3);
  const stats: RunStats = {
    emitted: 0,
    scanned: 0,
    skippedFilter: 0,
    notFound: 0,
    failed: 0,
    pages: 0,
    totalResults: null,
    stopReason: "exhausted",
  };

  const load = async (
    ein: string,
    fallback?: NonprofitRecord,
  ): Promise<NonprofitRecord | null> => {
    if (!input.includeFinancials && fallback) return fallback;
    try {
      const res = await deps.client.organization(ein);
      if (!res) {
        stats.notFound += 1;
        log(`EIN ${ein} not found.`);
        return null;
      }
      return toRecord(res, input.maxFilings);
    } catch (e) {
      stats.failed += 1;
      log(`Skipping EIN ${ein}: ${(e as Error).message}`);
      return null;
    }
  };

  /** Fetch a batch in parallel, emit in order. */
  const flush = async (
    batch: { ein: string; fallback?: NonprofitRecord }[],
  ): Promise<boolean> => {
    const records = await Promise.all(
      batch.map((b) => load(b.ein, b.fallback)),
    );
    for (const r of records) {
      if (!r) continue;
      if (!matchesRevenue(r, input)) {
        stats.skippedFilter += 1;
        continue;
      }
      const more = await deps.emit(r);
      stats.emitted += 1;
      if (!more) {
        stats.stopReason = "budget";
        return false;
      }
      if (stats.emitted >= input.maxResults) {
        stats.stopReason = "maxResults";
        return false;
      }
    }
    return true;
  };

  const batchSize = () =>
    input.minRevenue !== undefined || input.maxRevenue !== undefined
      ? concurrency
      : Math.max(1, Math.min(concurrency, input.maxResults - stats.emitted));

  const seen = new Set<string>();
  let batch: { ein: string; fallback?: NonprofitRecord }[] = [];
  const push = async (ein: string, fallback?: NonprofitRecord) => {
    if (seen.has(ein)) return true;
    seen.add(ein);
    stats.scanned += 1;
    batch.push({ ein, fallback });
    if (!input.includeFinancials || batch.length >= batchSize()) {
      const more = await flush(batch);
      batch = [];
      return more;
    }
    return true;
  };

  for (const ein of input.eins) {
    if (!(await push(ein))) return stats;
  }

  if (
    input.query ||
    input.state ||
    input.nteeCategory ||
    input.subsection !== undefined
  ) {
    for (let page = 0; ; page++) {
      const res = await deps.client.search({
        query: input.query,
        state: input.state,
        nteeGroup: input.nteeCategory,
        subsection: input.subsection,
        page,
      });
      stats.pages += 1;
      if (page === 0) stats.totalResults = res.total_results ?? null;
      const orgs = res.organizations ?? [];
      for (const o of orgs) {
        if (!o.ein) continue;
        if (!(await push(padEin(o.ein), searchRecord(o)))) return stats;
      }
      const pages = res.num_pages ?? 0;
      if (orgs.length < PER_PAGE || (pages && page + 1 >= pages)) break;
    }
  }
  if (batch.length) await flush(batch);
  return stats;
}
