import { filingDir, stripCik, type FilingRef } from "./form4.js";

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
  "sec-form-4-insider-trades/0.1 (Apify actor; +https://apify.com/cprussin/sec-form-4-insider-trades)";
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
    root_forms?: string[];
    file_date?: string;
    display_names?: string[];
  };
}

export interface SearchResponse {
  hits: { total?: { value: number }; hits: SearchHit[] };
}

export interface SearchParams {
  /** Filing date (YYYY-MM-DD); one day per query keeps under 10,000 hits. */
  date: string;
  from: number;
}

export function searchUrl(p: SearchParams): string {
  const q = new URLSearchParams({
    forms: "4",
    dateRange: "custom",
    startdt: p.date,
    enddt: p.date,
  });
  if (p.from) q.set("from", String(p.from));
  return `${SEARCH_BASE}?${q}`;
}

const ADSH = /^\d{10}-\d{2}-\d{6}$/;
export const isForm4 = (form: string | undefined): boolean =>
  form === "4" || form === "4/A";

/** Map a search hit to a filing reference (null for non-Form 4 documents). */
export function toFilingRef(hit: SearchHit): FilingRef | null {
  const s = hit._source;
  const [idAdsh, file] = hit._id.split(":");
  const adsh = s.adsh ?? idAdsh;
  const cik = s.ciks?.[0];
  if (!adsh || !cik || !ADSH.test(adsh) || !file) return null;
  if (!file.toLowerCase().endsWith(".xml") || !isForm4(s.form)) return null;
  return {
    accessionNumber: adsh,
    cik: stripCik(cik),
    formType: s.form!,
    filingDate: s.file_date ?? null,
    xmlFile: file,
  };
}

export const dailyIndexUrl = (date: string): string => {
  const [y, m, d] = date.split("-");
  const q = Math.floor((Number(m) - 1) / 3) + 1;
  return `https://www.sec.gov/Archives/edgar/daily-index/${y}/QTR${q}/form.${y}${m}${d}.idx`;
};

const INDEX_LINE =
  /^(4|4\/A)\s+.*?\s(\d+)\s+\d{8}\s+edgar\/data\/\d+\/(\d{10}-\d{2}-\d{6})\.txt/;

/** Form 4 / 4/A filings in an EDGAR daily form index (one per accession). */
export function parseDailyIndex(body: string, date: string): FilingRef[] {
  const out = new Map<string, FilingRef>();
  for (const line of body.split("\n")) {
    const m = INDEX_LINE.exec(line);
    if (!m || out.has(m[3]!)) continue;
    out.set(m[3]!, {
      accessionNumber: m[3]!,
      cik: stripCik(m[2]!),
      formType: m[1]!,
      filingDate: date,
      xmlFile: null,
    });
  }
  return [...out.values()];
}

export type SubmissionColumns = Partial<
  Record<
    "accessionNumber" | "filingDate" | "form" | "primaryDocument",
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
  filings?: { recent?: SubmissionColumns; files?: SubmissionFile[] };
}

export const submissionsUrl = (cikOrFile: string): string =>
  /^\d+$/.test(cikOrFile)
    ? `https://data.sec.gov/submissions/CIK${cikOrFile.padStart(10, "0")}.json`
    : `https://data.sec.gov/submissions/${encodeURIComponent(cikOrFile)}`;

/** Form 4 filings in a submissions column block, within [from, to]. */
export function submissionRefs(
  cols: SubmissionColumns | undefined,
  cik: string,
  from: string,
  to: string,
): FilingRef[] {
  const out: FilingRef[] = [];
  const n = cols?.accessionNumber?.length ?? 0;
  for (let i = 0; i < n; i++) {
    const form = cols?.form?.[i];
    const date = cols?.filingDate?.[i] ?? null;
    const adsh = cols?.accessionNumber?.[i];
    if (!isForm4(form) || !adsh || !date || date < from || date > to) continue;
    // primaryDocument is the XSL-rendered view, e.g. "xslF345X06/form4.xml".
    const doc = cols?.primaryDocument?.[i]?.replace(/^xsl[^/]*\//, "") ?? "";
    out.push({
      accessionNumber: adsh,
      cik,
      formType: form!,
      filingDate: date,
      xmlFile: doc.toLowerCase().endsWith(".xml") ? doc : null,
    });
  }
  return out;
}

/** Pick the ownership XML from a filing directory's index.json. */
export function pickXmlFile(indexJson: string): string | null {
  const items = (
    JSON.parse(indexJson) as { directory?: { item?: { name?: string }[] } }
  ).directory?.item;
  const xml = (items ?? [])
    .map((i) => i.name ?? "")
    .filter((n) => n.toLowerCase().endsWith(".xml"));
  return xml.find((n) => !/^(filingsummary|metadata)/i.test(n)) ?? null;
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

  /** Daily form index; null when not published (weekend, holiday, today). */
  async dailyIndex(date: string): Promise<FilingRef[] | null> {
    try {
      return parseDailyIndex(
        await this.get(dailyIndexUrl(date), "text/plain"),
        date,
      );
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) return null;
      throw e;
    }
  }

  async submissions(cikOrFile: string): Promise<Submissions> {
    return JSON.parse(
      await this.get(submissionsUrl(cikOrFile), "application/json"),
    ) as Submissions;
  }

  async tickers(): Promise<Map<string, string>> {
    return parseTickers(await this.get(TICKERS_URL, "application/json"));
  }

  /** Name of the filing's ownership XML (for refs from the daily index). */
  async xmlFile(ref: FilingRef): Promise<string> {
    const name = pickXmlFile(
      await this.get(`${filingDir(ref)}/index.json`, "application/json"),
    );
    if (!name) throw new Error("No XML document in filing.");
    return name;
  }

  ownershipXml(ref: FilingRef & { xmlFile: string }): Promise<string> {
    return this.get(
      `${filingDir(ref)}/${ref.xmlFile}`,
      "application/xml,text/xml",
    );
  }
}
