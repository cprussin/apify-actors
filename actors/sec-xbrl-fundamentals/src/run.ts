import {
  HttpError,
  type CompanyFacts,
  type Frame,
  type TickerEntry,
} from "./edgar.js";
import { companyRecords, type PeriodRecord } from "./facts.js";
import type { CompanyInput, ScreenerInput } from "./input.js";
import { screenFrames, type FrameRecord } from "./screener.js";

export const COMPANY_EVENT = "company-period";
export const FRAME_EVENT = "frame-row";
/** Parallel requests (the client also enforces < 10 requests/second). */
export const CONCURRENCY = 3;

export interface Client {
  companyFacts(cik: string): Promise<CompanyFacts>;
  frame(
    taxonomy: string,
    tag: string,
    unit: string,
    period: string,
  ): Promise<Frame | null>;
  tickers(): Promise<TickerEntry[]>;
}

export interface RunDeps {
  client: Client;
  /** Push + charge one item. Return `false` to stop (e.g. budget exhausted). */
  emit: (item: PeriodRecord | FrameRecord) => Promise<boolean>;
  log?: (msg: string) => void;
  concurrency?: number;
}

export interface RunStats {
  emitted: number;
  companies: number;
  failed: number;
  frames: number;
  matched: number;
  stopReason: "maxItems" | "exhausted" | "budget";
}

const newStats = (): RunStats => ({
  emitted: 0,
  companies: 0,
  failed: 0,
  frames: 0,
  matched: 0,
  stopReason: "exhausted",
});

const SUFFIXES = new Set([
  "inc",
  "incorporated",
  "corp",
  "corporation",
  "co",
  "company",
  "ltd",
  "limited",
  "plc",
  "llc",
  "lp",
  "sa",
  "nv",
  "ag",
  "the",
]);

/** "Apple Inc." → "apple"; "The Coca-Cola Co" → "coca cola". */
export const normalizeName = (s: string): string =>
  s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((w) => w && !SUFFIXES.has(w))
    .join(" ");

export interface ResolvedCompany {
  cik: string;
  ticker: string | null;
  /** Name from company_tickers (companyfacts has the official one). */
  title: string | null;
}

/** Tickers, CIKs and names to CIKs (in input order, de-duplicated). */
export function resolveCompanies(
  queries: string[],
  tickers: TickerEntry[],
  log: (msg: string) => void,
): ResolvedCompany[] {
  const bySymbol = new Map<string, TickerEntry>();
  const byCik = new Map<string, TickerEntry>();
  for (const t of tickers) {
    if (!bySymbol.has(t.ticker)) bySymbol.set(t.ticker, t);
    if (!byCik.has(t.cik)) byCik.set(t.cik, t);
  }
  const names = tickers.map((t) => ({ t, n: normalizeName(t.title) }));
  const out = new Map<string, ResolvedCompany>();
  const add = (cik: string) => {
    const t = byCik.get(cik);
    if (!out.has(cik))
      out.set(cik, { cik, ticker: t?.ticker ?? null, title: t?.title ?? null });
  };
  for (const q of queries) {
    const cikMatch = /^(?:CIK)?0*(\d{1,10})$/i.exec(q.replace(/\s/g, ""));
    if (cikMatch) {
      add(cikMatch[1]!);
      continue;
    }
    const sym = q.toUpperCase();
    if (/^[A-Z0-9.-]{1,10}$/.test(sym)) {
      const t = bySymbol.get(sym) ?? bySymbol.get(sym.replace(/\./g, "-"));
      if (t) {
        add(t.cik);
        continue;
      }
    }
    const n = normalizeName(q);
    const exact = n ? names.find((x) => x.n === n) : undefined;
    const prefix = n
      ? names.filter((x) => x.n === n || x.n.startsWith(`${n} `))
      : [];
    const hit = exact ?? prefix[0];
    if (!hit) {
      log(
        `No SEC company found for "${q}" (use a ticker, a CIK or the registered name).`,
      );
      continue;
    }
    const others = new Set(
      prefix.filter((x) => x.t.cik !== hit.t.cik).map((x) => x.t.title),
    );
    if (!exact && others.size)
      log(
        `"${q}" matches several companies; using ${hit.t.title} (CIK ${hit.t.cik}). Others: ${[...others].slice(0, 5).join("; ")}.`,
      );
    add(hit.t.cik);
  }
  return [...out.values()];
}

async function loadTickers(
  client: Client,
  log: (msg: string) => void,
): Promise<TickerEntry[]> {
  try {
    return await client.tickers();
  } catch (e) {
    log(
      `Could not load SEC company_tickers.json (${(e as Error).message}); only numeric CIKs work and tickers stay empty.`,
    );
    return [];
  }
}

export async function runCompanies(
  input: CompanyInput,
  deps: RunDeps,
): Promise<RunStats> {
  const log = deps.log ?? (() => {});
  const stats = newStats();
  const companies = resolveCompanies(
    input.companies,
    await loadTickers(deps.client, log),
    log,
  );
  const concurrency = Math.min(4, Math.max(1, deps.concurrency ?? CONCURRENCY));

  const load = async (c: ResolvedCompany): Promise<PeriodRecord[]> => {
    try {
      const cf = await deps.client.companyFacts(c.cik);
      const records = companyRecords(
        cf,
        {
          cik: c.cik,
          ticker: c.ticker,
          companyName: cf.entityName ?? c.title,
        },
        input,
      );
      if (!records.length)
        log(
          `CIK ${c.cik} (${cf.entityName ?? c.title}): no us-gaap periods match the filter.`,
        );
      return records;
    } catch (e) {
      stats.failed += 1;
      log(
        e instanceof HttpError && e.status === 404
          ? `CIK ${c.cik}${c.title ? ` (${c.title})` : ""}: no XBRL financial data at SEC.`
          : `CIK ${c.cik}: ${(e as Error).message}`,
      );
      return [];
    }
  };

  for (let i = 0; i < companies.length; i += concurrency) {
    const batch = companies.slice(i, i + concurrency);
    const results = await Promise.all(batch.map(load));
    for (const records of results) {
      stats.companies += 1;
      for (const r of records) {
        const more = await deps.emit(r);
        stats.emitted += 1;
        if (!more) {
          stats.stopReason = "budget";
          return stats;
        }
        if (stats.emitted >= input.maxItems) {
          stats.stopReason = "maxItems";
          return stats;
        }
      }
    }
  }
  return stats;
}

export async function runScreener(
  input: ScreenerInput,
  deps: RunDeps,
): Promise<RunStats> {
  const log = deps.log ?? (() => {});
  const stats = newStats();
  const tickerList = await loadTickers(deps.client, log);
  const tickers = new Map<string, string>();
  for (const t of tickerList)
    if (!tickers.has(t.cik)) tickers.set(t.cik, t.ticker);

  const concurrency = Math.min(4, Math.max(1, deps.concurrency ?? CONCURRENCY));
  const frames: (Frame | null)[] = [];
  const tags = input.metric.tags;
  for (let i = 0; i < tags.length; i += concurrency) {
    frames.push(
      ...(await Promise.all(
        tags
          .slice(i, i + concurrency)
          .map((tag) =>
            deps.client.frame(
              input.metric.taxonomy,
              tag,
              input.metric.unit,
              input.period,
            ),
          ),
      )),
    );
  }
  stats.frames = frames.filter(Boolean).length;
  if (!stats.frames)
    log(
      `SEC has no frame for ${input.metric.tags.join(" / ")} (${input.metric.unit}) in ${input.period}.`,
    );
  const rows = screenFrames(frames, input.metric, input, tickers);
  stats.matched = rows.length;
  for (const r of rows) {
    const more = await deps.emit(r);
    stats.emitted += 1;
    if (!more) {
      stats.stopReason = "budget";
      break;
    }
    if (stats.emitted >= input.maxItems) {
      stats.stopReason = "maxItems";
      break;
    }
  }
  return stats;
}
