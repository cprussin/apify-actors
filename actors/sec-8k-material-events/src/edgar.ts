import { filingDir, stripCik, type FilingRef } from "./eightk.js";

export const SEARCH_BASE = "https://efts.sec.gov/LATEST/search-index";
/** EFTS page size (fixed by the API). */
export const PAGE_SIZE = 100;
/** EFTS refuses offsets beyond its 10,000-hit result window. */
export const MAX_OFFSET = 10_000;
/**
 * Declared User-Agent per the SEC's fair-access policy
 * (https://www.sec.gov/os/accessing-edgar-data). Override with SEC_USER_AGENT.
 */
export const DEFAULT_USER_AGENT =
  "sec-8k-material-events/0.1 (Apify actor; +https://apify.com/cprussin/sec-8k-material-events)";
/** SEC allows 10 requests/second; stay a little below. */
export const MIN_INTERVAL_MS = 125;

export type FetchLike = (
  url: string,
  init: { headers: Record<string, string>; signal?: AbortSignal },
) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export class HttpError extends Error {
  constructor(
    readonly status: number,
    body: string,
    readonly url: string,
  ) {
    super(
      status === 403
        ? `HTTP 403 from ${url}: SEC refused the request (User-Agent or rate limit).`
        : `HTTP ${status} from ${url}: ${body.slice(0, 200)}`,
    );
  }
}

export interface SearchHit {
  _id: string;
  _source: {
    ciks?: string[];
    adsh?: string;
    form?: string;
    file_type?: string;
    file_date?: string;
    period_ending?: string | null;
    display_names?: string[];
    biz_states?: string[];
    biz_locations?: string[];
    inc_states?: string[];
    sics?: string[];
    file_num?: string[];
    items?: string[];
  };
}

export interface SearchResponse {
  hits: { total?: { value: number }; hits: SearchHit[] };
}

export interface SearchParams {
  /** Filing date (YYYY-MM-DD); one day per query keeps under 10,000 hits. */
  date: string;
  /** Business-address state codes (EFTS `locationCodes`). */
  states: string[];
  from: number;
}

/** EFTS `forms=8-K` also returns 8-K/A amendments. */
export function searchUrl(p: SearchParams): string {
  const q = new URLSearchParams({
    forms: "8-K",
    dateRange: "custom",
    startdt: p.date,
    enddt: p.date,
  });
  if (p.states.length) q.set("locationCodes", p.states.join(","));
  if (p.from) q.set("from", String(p.from));
  return `${SEARCH_BASE}?${q}`;
}

const ADSH = /^\d{10}-\d{2}-\d{6}$/;
export const is8K = (form: string | undefined): boolean =>
  form === "8-K" || form === "8-K/A";

/** "Acme Corp /DE/  (ACME, ACMEW)  (CIK 0001234567)" → name + tickers. */
export function parseDisplayName(s: string | undefined): {
  name: string | null;
  tickers: string[];
} {
  if (!s) return { name: null, tickers: [] };
  const rest = s.replace(/\s*\(CIK \d+\)\s*$/, "");
  const m = /^(.*?)\s+\(([A-Z0-9.\-, ]+)\)$/.exec(rest);
  if (!m) return { name: rest.trim() || null, tickers: [] };
  return {
    name: m[1]!.trim() || null,
    tickers: m[2]!
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean),
  };
}

/** Map a search hit to a filing reference (null for non-8-K documents). */
export function toFilingRef(hit: SearchHit): FilingRef | null {
  const s = hit._source;
  const [idAdsh, file] = hit._id.split(":");
  const adsh = s.adsh ?? idAdsh;
  const cik = s.ciks?.[0];
  if (!adsh || !cik || !ADSH.test(adsh) || !file || !is8K(s.form)) return null;
  // Exhibits are separate hits; keep the main 8-K document only.
  if (s.file_type && !is8K(s.file_type)) return null;
  const { name, tickers } = parseDisplayName(s.display_names?.[0]);
  return {
    accessionNumber: adsh,
    cik: stripCik(cik),
    formType: s.form!,
    filingDate: s.file_date ?? null,
    acceptedAt: null,
    reportDate: s.period_ending ?? null,
    companyName: name,
    tickers,
    items: s.items ?? [],
    state: s.biz_states?.[0] ?? null,
    location: s.biz_locations?.find((l) => !!l) ?? null,
    stateOfIncorporation: s.inc_states?.find((l) => !!l) ?? null,
    sic: s.sics?.[0] ?? null,
    fileNumber: s.file_num?.[0] ?? null,
    primaryDocument: file,
  };
}

export type SubmissionColumns = Partial<
  Record<
    | "accessionNumber"
    | "filingDate"
    | "reportDate"
    | "acceptanceDateTime"
    | "form"
    | "fileNumber"
    | "items"
    | "primaryDocument",
    string[]
  >
>;
export interface SubmissionFile {
  name: string;
  filingFrom?: string;
  filingTo?: string;
}
export interface Submissions {
  cik?: string;
  name?: string;
  tickers?: string[];
  sic?: string;
  stateOfIncorporation?: string;
  addresses?: { business?: { stateOrCountry?: string; city?: string } };
  filings?: { recent?: SubmissionColumns; files?: SubmissionFile[] };
}

export const submissionsUrl = (cikOrFile: string): string =>
  /^\d+$/.test(cikOrFile)
    ? `https://data.sec.gov/submissions/CIK${cikOrFile.padStart(10, "0")}.json`
    : `https://data.sec.gov/submissions/${encodeURIComponent(cikOrFile)}`;

/** 8-K filings in a submissions column block, within [from, to]. */
export function submissionRefs(
  cols: SubmissionColumns | undefined,
  company: Submissions,
  cik: string,
  from: string,
  to: string,
): FilingRef[] {
  const out: FilingRef[] = [];
  const n = cols?.accessionNumber?.length ?? 0;
  const biz = company.addresses?.business;
  for (let i = 0; i < n; i++) {
    const form = cols?.form?.[i];
    const date = cols?.filingDate?.[i] ?? null;
    const adsh = cols?.accessionNumber?.[i];
    if (!is8K(form) || !adsh || !date || date < from || date > to) continue;
    out.push({
      accessionNumber: adsh,
      cik,
      formType: form!,
      filingDate: date,
      acceptedAt: cols?.acceptanceDateTime?.[i] || null,
      reportDate: cols?.reportDate?.[i] || null,
      companyName: company.name ?? null,
      tickers: company.tickers ?? [],
      items: (cols?.items?.[i] ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      state: biz?.stateOrCountry || null,
      location:
        biz?.city && biz.stateOrCountry
          ? `${biz.city}, ${biz.stateOrCountry}`
          : null,
      stateOfIncorporation: company.stateOfIncorporation || null,
      sic: company.sic || null,
      fileNumber: cols?.fileNumber?.[i] || null,
      primaryDocument: cols?.primaryDocument?.[i] || null,
    });
  }
  return out;
}

export const TICKERS_URL = "https://www.sec.gov/files/company_tickers.json";

/** company_tickers.json: ticker (upper case) to CIK. */
export function parseTickers(body: string): Map<string, string> {
  const raw = JSON.parse(body) as Record<
    string,
    { cik_str?: number; ticker?: string }
  >;
  const out = new Map<string, string>();
  for (const v of Object.values(raw)) {
    const t = v.ticker?.toUpperCase();
    if (t && v.cik_str && !out.has(t)) out.set(t, String(v.cik_str));
  }
  return out;
}

export interface ClientOptions {
  fetch?: FetchLike;
  userAgent?: string;
  minIntervalMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  log?: (msg: string) => void;
}

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

/** EDGAR client: global rate limit, retries with backoff on 429/5xx. */
export class EdgarClient {
  private readonly fetch: FetchLike;
  private readonly userAgent: string;
  private readonly minIntervalMs: number;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly timeoutMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly log: (msg: string) => void;
  private nextSlot = 0;
  requests = 0;

  constructor(opts: ClientOptions = {}) {
    this.fetch = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.userAgent = opts.userAgent || DEFAULT_USER_AGENT;
    this.minIntervalMs = opts.minIntervalMs ?? MIN_INTERVAL_MS;
    this.maxRetries = opts.maxRetries ?? 5;
    this.baseDelayMs = opts.baseDelayMs ?? 1000;
    this.maxDelayMs = opts.maxDelayMs ?? 60_000;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.sleep =
      opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = opts.now ?? Date.now;
    this.log = opts.log ?? (() => {});
  }

  /** Wait for the next request slot (shared by concurrent callers). */
  private async throttle(): Promise<void> {
    const now = this.now();
    const slot = Math.max(now, this.nextSlot);
    this.nextSlot = slot + this.minIntervalMs;
    if (slot > now) await this.sleep(slot - now);
  }

  async get(url: string, accept: string): Promise<string> {
    let attempt = 0;
    for (;;) {
      await this.throttle();
      this.requests += 1;
      let retryAfterMs: number | undefined;
      let error: Error;
      try {
        const res = await this.fetch(url, {
          headers: { accept, "user-agent": this.userAgent },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        const body = await res.text();
        if (res.ok) return body;
        error = new HttpError(res.status, body, url);
        if (!RETRYABLE.has(res.status)) throw error;
        const ra = Number(res.headers.get("retry-after"));
        if (ra > 0) retryAfterMs = ra * 1000;
      } catch (e) {
        if (e instanceof HttpError && !RETRYABLE.has(e.status)) throw e;
        error = e instanceof Error ? e : new Error(String(e));
      }
      if (attempt >= this.maxRetries) throw error;
      const backoff =
        this.baseDelayMs * 2 ** attempt * (0.75 + Math.random() * 0.5);
      const delay = Math.min(this.maxDelayMs, retryAfterMs ?? backoff);
      attempt += 1;
      // Back off every concurrent caller, not just this one.
      this.nextSlot = Math.max(this.nextSlot, this.now() + delay);
      this.log(
        `Request failed (${error.message.slice(0, 120)}); retry ${attempt}/${this.maxRetries} in ${Math.round(delay)}ms`,
      );
      await this.sleep(delay);
    }
  }

  async search(p: SearchParams): Promise<SearchResponse> {
    const body = await this.get(searchUrl(p), "application/json");
    const res = JSON.parse(body) as SearchResponse;
    if (!res?.hits || !Array.isArray(res.hits.hits)) {
      throw new Error(
        `Unexpected EDGAR search response: ${body.slice(0, 200)}`,
      );
    }
    return res;
  }

  async submissions(cikOrFile: string): Promise<Submissions> {
    return JSON.parse(
      await this.get(submissionsUrl(cikOrFile), "application/json"),
    ) as Submissions;
  }

  async submissionsPage(name: string): Promise<SubmissionColumns> {
    return JSON.parse(
      await this.get(submissionsUrl(name), "application/json"),
    ) as SubmissionColumns;
  }

  async tickers(): Promise<Map<string, string>> {
    return parseTickers(await this.get(TICKERS_URL, "application/json"));
  }

  /** The filing's main 8-K document (HTML or text). */
  document(ref: FilingRef & { primaryDocument: string }): Promise<string> {
    return this.get(
      `${filingDir(ref)}/${ref.primaryDocument}`,
      "text/html,text/plain",
    );
  }
}
