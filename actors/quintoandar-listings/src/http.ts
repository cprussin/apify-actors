import { isBlockPage } from "./quintoandar.js";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
    readonly url: string,
  ) {
    super(`HTTP ${status} from ${url.slice(0, 160)}: ${body.slice(0, 160)}`);
  }
}

export type FetchLike = (
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  url?: string;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export interface ClientOptions {
  /** Primary transport (e.g. through a proxy). Default: global fetch. */
  fetch?: FetchLike;
  /**
   * Alternative transport (e.g. direct, no proxy). Used after
   * `fallbackAfter` consecutive failures (blocks, network errors, timeouts,
   * 5xx) on `fetch`; any failure on it switches back to `fetch`.
   */
  fallbackFetch?: FetchLike;
  /** Consecutive primary failures before switching to `fallbackFetch`. Default 2. */
  fallbackAfter?: number;
  /** Switch to a new proxy session (new IP). Called after every failed attempt. */
  rotate?: () => void;
  /** Delay before retrying when `rotate` gives a new IP. Default: normal backoff. */
  rotatedDelayMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Per-attempt timeout. Default 30 s. */
  timeoutMs?: number;
  /** Max total time for one request incl. retries. Default: unlimited. */
  maxRequestMs?: number;
  /**
   * Stop retrying once no request has succeeded for this long (dead
   * network/proxy): later requests get a single attempt until one succeeds.
   */
  maxFailingMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  log?: (msg: string) => void;
}

// AWS WAF answers bot checks with 405 and a "Human Verification" page.
const BLOCKED = new Set([403, 405, 429]);
const TRANSIENT = new Set([408, 500, 502, 503, 504]);
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

type Failure = "blocked" | "transient" | "fatal";

/** How to handle an error from one attempt. */
export function classify(e: unknown): Failure {
  if (e instanceof HttpError) {
    if (BLOCKED.has(e.status)) return "blocked";
    if (TRANSIENT.has(e.status) || e.status >= 500) return "transient";
    return "fatal";
  }
  // Timeouts, connection resets, proxy errors, ...
  return "transient";
}

export interface Page {
  /** Final URL after redirects, when the transport reports it. */
  url: string;
  html: string;
}

/**
 * HTTP client for quintoandar.com.br: retries blocks (403/429/captcha) and
 * transient errors (timeouts, network errors, 5xx) with a new proxy session
 * each time, falls back to `fallbackFetch` when the primary transport keeps
 * failing, and caps total retry time.
 */
export class QuintoAndarClient {
  private readonly primary: FetchLike;
  private readonly fallback: FetchLike | undefined;
  private readonly fallbackAfter: number;
  private readonly rotate: () => void;
  private readonly rotatedDelayMs: number | undefined;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly timeoutMs: number;
  private readonly maxRequestMs: number;
  private readonly maxFailingMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly log: (msg: string) => void;
  /** Redirect targets are fetched only if this returns true (robots.txt). */
  allow: (url: string) => boolean = () => true;
  private onFallback = false;
  private primaryFailures = 0;
  private lastSuccess: number;
  requests = 0;
  blocks = 0;
  errors = 0;

  constructor(opts: ClientOptions = {}) {
    this.primary = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.fallback = opts.fallbackFetch;
    this.fallbackAfter = opts.fallbackAfter ?? 2;
    this.rotate = opts.rotate ?? (() => {});
    this.rotatedDelayMs = opts.rotatedDelayMs;
    this.maxRetries = opts.maxRetries ?? 5;
    this.baseDelayMs = opts.baseDelayMs ?? 1500;
    this.maxDelayMs = opts.maxDelayMs ?? 20_000;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.maxRequestMs = opts.maxRequestMs ?? Infinity;
    this.maxFailingMs = opts.maxFailingMs ?? Infinity;
    this.sleep =
      opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = opts.now ?? Date.now;
    this.log = opts.log ?? (() => {});
    this.lastSuccess = this.now();
  }

  /** "fallback" while requests go through `fallbackFetch`. */
  get route(): "primary" | "fallback" {
    return this.onFallback ? "fallback" : "primary";
  }

  private async send(url: string, timeoutMs: number): Promise<Page> {
    let current = url;
    // Redirects are followed here (not by the transport) so that every
    // target is checked against robots.txt before it is fetched.
    for (let hops = 0; ; hops++) {
      this.requests += 1;
      const fetch = this.onFallback ? this.fallback! : this.primary;
      const res = await fetch(current, {
        method: "GET",
        headers: {
          accept:
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "accept-language": "pt-BR,pt;q=0.9,en;q=0.8",
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      const html = await res.text();
      const location = res.headers.get("location");
      if (REDIRECTS.has(res.status) && location) {
        if (hops >= 5) throw new HttpError(310, "too many redirects", url);
        const next = new URL(location, current).href;
        if (!this.allow(next))
          throw new HttpError(
            451,
            "robots.txt disallows redirect target",
            next,
          );
        current = next;
        continue;
      }
      if (isBlockPage(html)) throw new HttpError(429, "captcha", current);
      if (!res.ok) throw new HttpError(res.status, html, current);
      return { url: current, html };
    }
  }

  /** Update route after a failed attempt; returns a note for the log. */
  private switchRoute(kind: Failure): string {
    if (!this.fallback) return "";
    if (this.onFallback) {
      // Fallback (direct) is blocked or broken: back to the (new) proxy IP.
      this.onFallback = false;
      this.primaryFailures = 0;
      return "back to proxy, ";
    }
    // Blocks count too: a site may block every Apify Proxy
    // datacenter IP in a row while direct requests still go through.
    this.primaryFailures += 1;
    if (this.primaryFailures >= this.fallbackAfter) {
      this.onFallback = true;
      return `proxy ${kind}, trying direct, `;
    }
    return "";
  }

  /** Returns the final URL and body of a 2xx response; throws HttpError otherwise. */
  async get(url: string): Promise<Page> {
    const deadline = this.now() + this.maxRequestMs;
    let attempt = 0;
    for (;;) {
      let error: Error;
      try {
        const timeoutMs = Math.max(
          1000,
          Math.min(this.timeoutMs, deadline - this.now()),
        );
        const page = await this.send(url, timeoutMs);
        this.lastSuccess = this.now();
        if (!this.onFallback) this.primaryFailures = 0;
        return page;
      } catch (e) {
        error = e instanceof Error ? e : new Error(String(e));
      }
      const kind = classify(error);
      if (kind === "fatal") throw error;
      if (kind === "blocked") this.blocks += 1;
      else this.errors += 1;
      this.rotate();
      const note = this.switchRoute(kind);
      const delay =
        this.rotatedDelayMs !== undefined
          ? this.rotatedDelayMs
          : Math.min(
              this.maxDelayMs,
              this.baseDelayMs * 2 ** attempt * (0.75 + Math.random() * 0.5),
            );
      const now = this.now();
      if (attempt >= this.maxRetries) throw error;
      if (now + delay >= deadline) {
        this.log(`Giving up on request after ${attempt + 1} attempts.`);
        throw error;
      }
      if (now - this.lastSuccess >= this.maxFailingMs) {
        this.log(
          `No successful request for ${Math.round((now - this.lastSuccess) / 1000)}s; not retrying.`,
        );
        throw error;
      }
      attempt += 1;
      this.log(
        `Request failed (${error.message.slice(0, 120)}); ${note}new session, retry ${attempt}/${this.maxRetries} in ${Math.round(delay)}ms`,
      );
      await this.sleep(delay);
    }
  }
}
