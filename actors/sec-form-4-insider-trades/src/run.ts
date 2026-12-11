import {
  MAX_OFFSET,
  PAGE_SIZE,
  submissionRefs,
  toFilingRef,
  type EdgarClient,
} from "./edgar.js";
import { parseForm4, type FilingRef, type Form4Record } from "./form4.js";
import { addDays, type DateWindow, type NormalizedInput } from "./input.js";

export interface SeenLike {
  has(id: string): boolean;
  add(id: string): void;
}

export type Client = Pick<
  EdgarClient,
  | "search"
  | "dailyIndex"
  | "submissions"
  | "tickers"
  | "xmlFile"
  | "ownershipXml"
>;

export interface RunDeps {
  client: Client;
  /** Push + charge one item. Return `false` to stop (e.g. budget exhausted). */
  emit: (item: Form4Record) => Promise<boolean>;
  seen?: SeenLike;
  log?: (msg: string) => void;
  /** Filings downloaded in parallel (the client enforces the rate limit). */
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
  indexFallbacks: number;
  stopReason: "maxResults" | "exhausted" | "budget";
}

/** Total value of the transactions that match the code filter. */
export function matchingValue(r: Form4Record, codes: string[]): number {
  return r.transactions
    .filter(
      (t) =>
        !codes.length ||
        (t.transactionCode !== null && codes.includes(t.transactionCode)),
    )
    .reduce((sum, t) => sum + (t.value ?? 0), 0);
}

/** Filters decidable only from the parsed filing. */
export function matches(
  r: Form4Record,
  input: NormalizedInput,
  issuerCiks?: Set<string>,
): boolean {
  if (!input.includeAmendments && r.isAmendment) return false;
  // A ticker's CIK may also file as a reporting owner of another issuer.
  if (issuerCiks && !(r.issuerCik && issuerCiks.has(r.issuerCik))) return false;
  const codes = input.transactionCodes;
  if (
    codes.length &&
    !r.transactions.some(
      (t) => t.transactionCode !== null && codes.includes(t.transactionCode),
    )
  )
    return false;
  if (
    input.insiderRoles.length &&
    !r.insiderRoles.some((role) => input.insiderRoles.includes(role))
  )
    return false;
  if (
    input.minTransactionValue !== undefined &&
    matchingValue(r, codes) < input.minTransactionValue
  )
    return false;
  return true;
}

/** Ticker/CIK list to issuer CIKs (tickers resolved via company_tickers). */
export async function resolveIssuers(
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

/** Form 4 refs for one issuer from data.sec.gov submissions. */
async function issuerRefs(
  cik: string,
  window: DateWindow,
  client: Client,
): Promise<FilingRef[]> {
  const sub = await client.submissions(cik);
  const recent = sub.filings?.recent;
  const refs = submissionRefs(recent, cik, window.from, window.to);
  const oldest = recent?.filingDate?.at(-1);
  if (oldest && oldest > window.from) {
    for (const f of sub.filings?.files ?? []) {
      if ((f.filingTo ?? "9999") < window.from) continue;
      if ((f.filingFrom ?? "0000") > window.to) continue;
      const page = (await client.submissions(f.name)) as unknown as Parameters<
        typeof submissionRefs
      >[0];
      refs.push(...submissionRefs(page, cik, window.from, window.to));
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
  issuers: string[] | undefined,
): AsyncGenerator<FilingRef> {
  const log = deps.log ?? (() => {});
  if (issuers) {
    const refs: FilingRef[] = [];
    for (const cik of issuers) {
      try {
        refs.push(...(await issuerRefs(cik, window, deps.client)));
      } catch (e) {
        stats.failed += 1;
        log(`Skipping issuer CIK ${cik}: ${(e as Error).message}`);
      }
    }
    refs.sort((a, b) => (b.filingDate ?? "").localeCompare(a.filingDate ?? ""));
    yield* refs;
    return;
  }
  for (let date = window.to; date >= window.from; date = addDays(date, -1)) {
    stats.days += 1;
    const refs: FilingRef[] = [];
    try {
      for (let from = 0; from < MAX_OFFSET; from += PAGE_SIZE) {
        const res = await deps.client.search({ date, from });
        stats.pages += 1;
        const total = res.hits.total?.value ?? 0;
        if (from === 0 && total >= MAX_OFFSET)
          log(
            `${date}: ${total} filings; only the first ${MAX_OFFSET} are reachable.`,
          );
        for (const hit of res.hits.hits) {
          const ref = toFilingRef(hit);
          if (ref) refs.push(ref);
        }
        if (res.hits.hits.length < PAGE_SIZE || from + PAGE_SIZE >= total)
          break;
      }
    } catch (e) {
      // Full-text search down: fall back to the EDGAR daily form index.
      log(
        `${date}: full-text search failed (${(e as Error).message.slice(0, 120)}); using the daily index.`,
      );
      stats.indexFallbacks += 1;
      const idx = await deps.client.dailyIndex(date);
      if (!idx)
        log(`${date}: no daily index yet; filings for this day are skipped.`);
      refs.length = 0;
      refs.push(...(idx ?? []));
    }
    yield* refs;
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
    indexFallbacks: 0,
    stopReason: "exhausted",
  };

  let issuers: string[] | undefined;
  let issuerSet: Set<string> | undefined;
  if (input.tickers.length) {
    issuers = await resolveIssuers(input.tickers, deps.client, log);
    issuerSet = new Set(issuers);
    if (!issuers.length) return stats;
  }

  const load = async (ref: FilingRef): Promise<Form4Record | null> => {
    try {
      const xmlFile = ref.xmlFile ?? (await deps.client.xmlFile(ref));
      const full = { ...ref, xmlFile };
      return parseForm4(await deps.client.ownershipXml(full), full);
    } catch (e) {
      stats.failed += 1;
      log(`Skipping ${ref.accessionNumber}: ${(e as Error).message}`);
      return null;
    }
  };

  /** Download a batch in parallel, emit in index order. */
  const flush = async (batch: FilingRef[]): Promise<boolean> => {
    const records = await Promise.all(batch.map(load));
    for (const r of records) {
      if (!r) continue;
      if (!matches(r, input, issuerSet)) {
        stats.skippedFilter += 1;
        continue;
      }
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

  const postFilters =
    input.transactionCodes.length > 0 ||
    input.insiderRoles.length > 0 ||
    input.minTransactionValue !== undefined ||
    issuerSet !== undefined;
  let batch: FilingRef[] = [];
  const seenNow = new Set<string>();
  for await (const ref of streamRefs(input, window, deps, stats, issuers)) {
    if (seenNow.has(ref.accessionNumber)) continue;
    seenNow.add(ref.accessionNumber);
    if (!input.includeAmendments && ref.formType.endsWith("/A")) continue;
    stats.scanned += 1;
    if (input.onlyNew && deps.seen?.has(ref.accessionNumber)) {
      stats.skippedSeen += 1;
      deps.seen.add(ref.accessionNumber); // keep it in the capped state
      continue;
    }
    batch.push(ref);
    // Without post-download filters, don't fetch more than still needed.
    const size = postFilters
      ? concurrency
      : Math.min(concurrency, input.maxResults - stats.emitted);
    if (batch.length >= size) {
      const more = await flush(batch);
      batch = [];
      if (!more) return stats;
    }
  }
  if (batch.length) await flush(batch);
  return stats;
}
