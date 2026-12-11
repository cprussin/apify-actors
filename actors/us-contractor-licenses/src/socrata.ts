import type { Row } from "./record.js";

export const USER_AGENT =
  "apify-actor us-contractor-licenses (+https://github.com/cprussin/passive-income)";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
    readonly url: string,
  ) {
    super(`HTTP ${status} from ${url}: ${body.slice(0, 300)}`);
  }
}

export type FetchLike = (
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    signal?: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export interface ClientOptions {
  fetch?: FetchLike;
  /** Optional Socrata app token; raises rate limits. */
  appToken?: string;
  /** Minimum gap between requests to one host (robots.txt Crawl-delay: 1). */
  minIntervalMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  log?: (msg: string) => void;
}

/** SODA 2.x query parameters. */
export interface SoqlQuery {
  where?: string;
  order?: string;
  limit?: number;
  offset?: number;
}

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

/** Quote a string literal for SoQL. */
export const soqlString = (s: string): string => `'${s.replace(/'/g, "''")}'`;

/** SODA `/resource/<id>.json` URL (the only endpoint this actor calls). */
export function resourceUrl(
  domain: string,
  datasetId: string,
  q: SoqlQuery = {},
): string {
  const params = new URLSearchParams();
  if (q.where) params.set("$where", q.where);
  if (q.order) params.set("$order", q.order);
  if (q.limit !== undefined) params.set("$limit", String(q.limit));
  if (q.offset) params.set("$offset", String(q.offset));
  const qs = params.toString();
  return `https://${domain}/resource/${datasetId}.json${qs ? `?${qs}` : ""}`;
}

export class SocrataClient {
  private readonly fetch: FetchLike;
  private readonly appToken?: string;
  private readonly minIntervalMs: number;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly timeoutMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly log: (msg: string) => void;
  private readonly lastRequest = new Map<string, number>();

  constructor(opts: ClientOptions = {}) {
    this.fetch = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.appToken = opts.appToken || undefined;
    this.minIntervalMs = opts.minIntervalMs ?? 1100;
    this.maxRetries = opts.maxRetries ?? 4;
    this.baseDelayMs = opts.baseDelayMs ?? 2000;
    this.maxDelayMs = opts.maxDelayMs ?? 30_000;
    this.timeoutMs = opts.timeoutMs ?? 60_000;
    this.sleep =
      opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = opts.now ?? Date.now;
    this.log = opts.log ?? (() => {});
  }

  /** Wait until `minIntervalMs` has passed since the last request to `host`. */
  private async throttle(host: string): Promise<void> {
    const last = this.lastRequest.get(host);
    if (last !== undefined) {
      const wait = last + this.minIntervalMs - this.now();
      if (wait > 0) await this.sleep(wait);
    }
    this.lastRequest.set(host, this.now());
  }

  async query(domain: string, datasetId: string, q: SoqlQuery): Promise<Row[]> {
    const url = resourceUrl(domain, datasetId, q);
    let attempt = 0;
    for (;;) {
      let retryAfterMs: number | undefined;
      let error: Error;
      await this.throttle(domain);
      try {
        const res = await this.fetch(url, {
          method: "GET",
          headers: {
            accept: "application/json",
            "user-agent": USER_AGENT,
            ...(this.appToken ? { "x-app-token": this.appToken } : {}),
          },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        const text = await res.text();
        if (res.ok) {
          const body = JSON.parse(text) as unknown;
          if (!Array.isArray(body)) {
            throw new HttpError(res.status, "Expected a JSON array", url);
          }
          return body as Row[];
        }
        error = new HttpError(res.status, text, url);
        if (!RETRYABLE.has(res.status)) throw error;
        const ra = res.headers.get("retry-after");
        if (ra && Number.isFinite(Number(ra))) retryAfterMs = Number(ra) * 1000;
      } catch (e) {
        if (e instanceof HttpError && !RETRYABLE.has(e.status)) throw e;
        error = e instanceof Error ? e : new Error(String(e));
      }
      if (attempt >= this.maxRetries) throw error;
      const backoff = Math.min(
        this.maxDelayMs,
        this.baseDelayMs * 2 ** attempt * (0.75 + Math.random() * 0.5),
      );
      const delay = Math.min(this.maxDelayMs, retryAfterMs ?? backoff);
      attempt += 1;
      this.log(
        `Request failed (${error.message.slice(0, 120)}); retry ${attempt}/${this.maxRetries} in ${Math.round(delay)}ms`,
      );
      await this.sleep(delay);
    }
  }
}
