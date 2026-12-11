/**
 * Declared User-Agent per the SEC's fair-access policy
 * (https://www.sec.gov/os/accessing-edgar-data). Override with SEC_USER_AGENT.
 */
export const DEFAULT_USER_AGENT =
  "sec-xbrl-fundamentals/0.1 (Apify actor; +https://apify.com/cprussin/sec-xbrl-fundamentals)";
/** SEC allows 10 requests/second; stay a little below. */
export const MIN_INTERVAL_MS = 125;

export const DATA_BASE = "https://data.sec.gov/api/xbrl";
export const TICKERS_URL = "https://www.sec.gov/files/company_tickers.json";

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

/** One XBRL fact as served by companyfacts. */
export interface Fact {
  start?: string;
  end: string;
  val: number;
  accn: string;
  fy?: number | null;
  fp?: string | null;
  form: string;
  filed: string;
  frame?: string;
}

export interface CompanyFacts {
  cik: number | string;
  entityName?: string;
  facts?: Record<
    string,
    Record<string, { label?: string; units?: Record<string, Fact[]> }>
  >;
}

export interface FramePoint {
  accn: string;
  cik: number;
  entityName: string;
  loc?: string | null;
  start?: string;
  end: string;
  val: number;
}

export interface Frame {
  taxonomy: string;
  tag: string;
  ccp: string;
  uom: string;
  label?: string;
  pts?: number;
  data: FramePoint[];
}

export const companyFactsUrl = (cik: string): string =>
  `${DATA_BASE}/companyfacts/CIK${cik.padStart(10, "0")}.json`;

/** Frame unit in the URL: "USD/shares" is written "USD-per-shares". */
export const frameUrl = (
  taxonomy: string,
  tag: string,
  unit: string,
  period: string,
): string =>
  `${DATA_BASE}/frames/${encodeURIComponent(taxonomy)}/${encodeURIComponent(tag)}/${encodeURIComponent(unit.replace("/", "-per-"))}/${encodeURIComponent(period)}.json`;

export interface TickerEntry {
  cik: string;
  ticker: string;
  title: string;
}

/** company_tickers.json, in file order (roughly by market value). */
export function parseTickers(body: string): TickerEntry[] {
  const raw = JSON.parse(body) as Record<
    string,
    { cik_str?: number; ticker?: string; title?: string }
  >;
  const out: TickerEntry[] = [];
  for (const v of Object.values(raw)) {
    if (!v.cik_str || !v.ticker) continue;
    out.push({
      cik: String(v.cik_str),
      ticker: v.ticker.toUpperCase(),
      title: v.title ?? "",
    });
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

/** SEC client: global rate limit, retries with backoff on 429/5xx. */
export class SecClient {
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
    this.timeoutMs = opts.timeoutMs ?? 60_000;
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

  async get(url: string): Promise<string> {
    let attempt = 0;
    for (;;) {
      await this.throttle();
      this.requests += 1;
      let retryAfterMs: number | undefined;
      let error: Error;
      try {
        const res = await this.fetch(url, {
          headers: { accept: "application/json", "user-agent": this.userAgent },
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

  async companyFacts(cik: string): Promise<CompanyFacts> {
    return JSON.parse(await this.get(companyFactsUrl(cik))) as CompanyFacts;
  }

  /** A frame, or null when SEC has none for this tag/unit/period (404). */
  async frame(
    taxonomy: string,
    tag: string,
    unit: string,
    period: string,
  ): Promise<Frame | null> {
    try {
      const f = JSON.parse(
        await this.get(frameUrl(taxonomy, tag, unit, period)),
      ) as Frame;
      return Array.isArray(f?.data) ? f : null;
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) return null;
      throw e;
    }
  }

  async tickers(): Promise<TickerEntry[]> {
    return parseTickers(await this.get(TICKERS_URL));
  }
}
