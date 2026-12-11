import {
  MAX_OFFSET,
  PAGE_SIZE,
  submissionRefs,
  toFilingRef,
  type EdgarClient,
} from "./edgar.js";
import {
  filingDir,
  normalizeItem,
  parseDocument,
  toRecord,
  type EventRecord,
  type FilingRef,
} from "./eightk.js";
import { addDays, type DateWindow, type NormalizedInput } from "./input.js";

export interface SeenLike {
  has(id: string): boolean;
  add(id: string): void;
}

export type Client = Pick<
  EdgarClient,
  "search" | "submissions" | "submissionsPage" | "tickers" | "document"
>;

export interface RunDeps {
  client: Client;
  /** Push + charge one item. Return `false` to stop (e.g. budget exhausted). */
  emit: (item: EventRecord) => Promise<boolean>;
  seen?: SeenLike;
  log?: (msg: string) => void;
  /** Documents downloaded in parallel (the client enforces the rate limit). */
  concurrency?: number;
}

export interface RunStats {
  emitted: number;
  scanned: number;
  skippedSeen: number;
  skippedFilter: number;
  failed: number;
  days: number;
  pages: number;
  stopReason: "maxResults" | "exhausted" | "budget";
}

/** Filters decidable from the index metadata (no download needed). */
export function matches(ref: FilingRef, input: NormalizedInput): boolean {
  if (!input.includeAmendments && ref.formType.endsWith("/A")) return false;
  if (
    input.items.length &&
    !ref.items.some((i) => input.items.includes(normalizeItem(i) ?? i))
  )
    return false;
  if (input.states.length && !(ref.state && input.states.includes(ref.state)))
    return false;
  return true;
}

/** Ticker/CIK list to CIKs (tickers resolved via company_tickers). */
export async function resolveCompanies(
  tickers: string[],
  client: Pick<EdgarClient, "tickers">,
  log: (msg: string) => void,
): Promise<string[]> {
  const out = new Set<string>();
  const symbols = tickers.filter((t) => !/^\d+$/.test(t));
  const map = symbols.length ? await client.tickers() : new Map();
  for (const t of tickers) {
    if (/^\d+$/.test(t)) out.add(t);
    else {
      const cik = map.get(t) ?? map.get(t.replace(/\./g, "-"));
      if (cik) out.add(cik);
      else log(`Unknown ticker "${t}" (not in SEC company_tickers.json).`);
    }
  }
  return [...out];
}

async function companyRefs(
  cik: string,
  window: DateWindow,
  client: Client,
): Promise<FilingRef[]> {
  const sub = await client.submissions(cik);
  const recent = sub.filings?.recent;
  const refs = submissionRefs(recent, sub, cik, window.from, window.to);
  const oldest = recent?.filingDate?.at(-1);
  if (oldest && oldest > window.from) {
    for (const f of sub.filings?.files ?? []) {
      if ((f.filingTo ?? "9999") < window.from) continue;
      if ((f.filingFrom ?? "0000") > window.to) continue;
      const page = await client.submissionsPage(f.name);
      refs.push(...submissionRefs(page, sub, cik, window.from, window.to));
    }
  }
  return refs;
}

/** Stream filing references, newest filing date first. */
async function* streamRefs(
  input: NormalizedInput,
  window: DateWindow,
  deps: RunDeps,
  stats: RunStats,
): AsyncGenerator<FilingRef> {
  const log = deps.log ?? (() => {});
  if (input.tickers.length) {
    const ciks = await resolveCompanies(input.tickers, deps.client, log);
    const refs: FilingRef[] = [];
    for (const cik of ciks) {
      try {
        refs.push(...(await companyRefs(cik, window, deps.client)));
      } catch (e) {
        stats.failed += 1;
        log(`Skipping CIK ${cik}: ${(e as Error).message}`);
      }
    }
    refs.sort((a, b) =>
      (b.acceptedAt ?? b.filingDate ?? "").localeCompare(
        a.acceptedAt ?? a.filingDate ?? "",
      ),
    );
    yield* refs;
    return;
  }
  for (let date = window.to; date >= window.from; date = addDays(date, -1)) {
    stats.days += 1;
    for (let from = 0; from < MAX_OFFSET; from += PAGE_SIZE) {
      const res = await deps.client.search({
        date,
        states: input.states,
        from,
      });
      stats.pages += 1;
      const total = res.hits.total?.value ?? 0;
      if (from === 0 && total >= MAX_OFFSET)
        log(
          `${date}: ${total} filings; only the first ${MAX_OFFSET} are reachable.`,
        );
      for (const hit of res.hits.hits) {
        const ref = toFilingRef(hit);
        if (ref) yield ref;
      }
      if (res.hits.hits.length < PAGE_SIZE || from + PAGE_SIZE >= total) break;
    }
  }
}

export async function runFeed(
  input: NormalizedInput,
  window: DateWindow,
  deps: RunDeps,
): Promise<RunStats> {
  const log = deps.log ?? (() => {});
  const concurrency = Math.max(1, deps.concurrency ?? 6);
  const stats: RunStats = {
    emitted: 0,
    scanned: 0,
    skippedSeen: 0,
    skippedFilter: 0,
    failed: 0,
    days: 0,
    pages: 0,
    stopReason: "exhausted",
  };

  const load = async (ref: FilingRef): Promise<EventRecord> => {
    if (!input.includeDetails || !ref.primaryDocument) return toRecord(ref);
    try {
      const doc = await deps.client.document({
        ...ref,
        primaryDocument: ref.primaryDocument,
      });
      return toRecord(ref, parseDocument(doc, filingDir(ref)));
    } catch (e) {
      // Still return the event from the index; details are best effort.
      stats.failed += 1;
      log(`No details for ${ref.accessionNumber}: ${(e as Error).message}`);
      return toRecord(ref);
    }
  };

  const flush = async (batch: FilingRef[]): Promise<boolean> => {
    const records = await Promise.all(batch.map(load));
    for (const r of records) {
      const more = await deps.emit(r);
      deps.seen?.add(r.accessionNumber);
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

  let batch: FilingRef[] = [];
  const seenNow = new Set<string>();
  for await (const ref of streamRefs(input, window, deps, stats)) {
    if (seenNow.has(ref.accessionNumber)) continue;
    seenNow.add(ref.accessionNumber);
    stats.scanned += 1;
    if (!matches(ref, input)) {
      stats.skippedFilter += 1;
      continue;
    }
    if (input.onlyNew && deps.seen?.has(ref.accessionNumber)) {
      stats.skippedSeen += 1;
      deps.seen.add(ref.accessionNumber); // keep it in the capped state
      continue;
    }
    batch.push(ref);
    const size = Math.min(
      input.includeDetails ? concurrency : PAGE_SIZE,
      input.maxResults - stats.emitted,
    );
    if (batch.length >= size) {
      const more = await flush(batch);
      batch = [];
      if (!more) return stats;
    }
  }
  if (batch.length) await flush(batch);
  return stats;
}
