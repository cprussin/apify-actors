import {
  MAX_OFFSET,
  PAGE_SIZE,
  toRecord,
  type JobRecord,
  type SearchParams,
  type SearchResponse,
} from "./jobtech.js";
import type { NormalizedInput } from "./input.js";

export interface RunDeps {
  search: (p: SearchParams) => Promise<SearchResponse>;
  /** Push one record; false = charge limit reached, stop. */
  emit: (r: JobRecord) => Promise<boolean>;
  now?: () => Date;
}

export interface RunStats {
  /** Matching ads reported by the API for the first request. */
  total: number | null;
  emitted: number;
  pages: number;
  windows: number;
  stopReason: "maxItems" | "budget" | "end";
}

/** One second before a YYYY-MM-DDTHH:MM:SS timestamp (same format). */
export function secondBefore(ts: string): string {
  const d = new Date(`${ts.slice(0, 19)}Z`);
  return new Date(d.getTime() - 1000).toISOString().slice(0, 19);
}

/**
 * Page through /search newest first. The API serves offsets 0-2000 only,
 * so after each 2,100-ad window the next window ends at the oldest
 * publication date seen (published-before is inclusive; ads are deduped).
 */
export async function runSearch(
  input: NormalizedInput,
  deps: RunDeps,
): Promise<RunStats> {
  const now = deps.now ?? (() => new Date());
  const stats: RunStats = {
    total: null,
    emitted: 0,
    pages: 0,
    windows: 1,
    stopReason: "end",
  };
  const seen = new Set<string>();
  let before: string | undefined;
  let offset = 0;
  for (;;) {
    const remaining = input.maxItems - stats.emitted;
    const limit = Math.min(PAGE_SIZE, Math.max(remaining, 1));
    const res = await deps.search({
      q: input.query || undefined,
      municipalities: input.municipalities,
      regions: input.regions,
      occupationFields: input.occupationFields,
      publishedAfter: input.publishedAfter,
      publishedBefore: before,
      offset,
      limit,
    });
    stats.pages += 1;
    stats.total ??= res.total?.value ?? null;
    const scrapedAt = now().toISOString();
    for (const ad of res.hits) {
      const id = String(ad.id);
      if (seen.has(id)) continue;
      seen.add(id);
      const ok = await deps.emit(
        toRecord(ad, {
          includeDescription: input.includeDescription,
          scrapedAt,
        }),
      );
      if (!ok) {
        stats.stopReason = "budget";
        return stats;
      }
      stats.emitted += 1;
      if (stats.emitted >= input.maxItems) {
        stats.stopReason = "maxItems";
        return stats;
      }
    }
    if (res.hits.length < limit) return stats;
    offset += res.hits.length;
    if (offset > MAX_OFFSET) {
      const oldest = res.hits.at(-1)?.publication_date;
      if (!oldest) return stats;
      const next = oldest.slice(0, 19);
      // A whole window within one second: step past it.
      before = next === before ? secondBefore(next) : next;
      offset = 0;
      stats.windows += 1;
    }
  }
}
