import { isBlockPage } from "./wellfound.js";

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

export const USER_AGENT =
  "Mozilla/5.0 (compatible; wellfound-jobs/0.1; +https://apify.com/cprussin/wellfound-jobs)";

export const BLOCKED_MESSAGE = "Wellfound blocked this request (Cloudflare)";

/**
 * A 403/429 or Cloudflare challenge page. Not retried on a route that has
 * a fallback; retried with backoff only on the last route.
 */
export class BlockedError extends HttpError {
  constructor(
    status: number,
    body: string,
    url: string,
    /** From a Retry-After header, when the server sent one. */
    readonly retryAfterMs: number | null = null,
  ) {
    super(status, body, url);
    this.message = `${BLOCKED_MESSAGE}: HTTP ${status} from ${url.slice(0, 160)}`;
  }
}

/** Parses Retry-After (seconds or an HTTP date) into milliseconds. */
export function parseRetryAfter(
  value: string | null,
  now = Date.now(),
): number | null {
  if (!value) return null;
  const v = value.trim();
  if (/^\d+$/.test(v)) return Number(v) * 1000;
  const at = Date.parse(v);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

/** One way to reach wellfound.com (a proxy session, or a direct connection). */
export interface Route {
  name: string;
  fetch: FetchLike;
}

export interface ClientOptions {
  /** Transport when `routes` is not given. Default: global fetch. */
  fetch?: FetchLike;
  /**
   * Routes to try in order. When a request through the current route is
   * blocked or cannot connect, the same request is tried through the next
   * route, which then serves the rest of the run. Routes are never revisited.
   */
  routes?: Route[];
  maxRetries?: number;
  /**
   * Retries of a blocked request on the last route (there is nowhere left
   * to fall back to). Blocks are often brief (rate limits, a busy IP), so a
   * pause can get through. Default 2.
   */
  blockRetries?: number;
  /** Base delay before a block retry (x3 each time, with jitter). Default 10 s. */
  blockDelayMs?: number;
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

const BLOCKED = new Set([403, 429]);
const TRANSIENT = new Set([408, 500, 502, 503, 504]);

type Failure = "blocked" | "transient" | "fatal";

/** How to handle an error from one attempt. */
export function classify(e: unknown): Failure {
  if (e instanceof BlockedError) return "blocked";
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
 * HTTP client for wellfound.com. Identifies itself with an honest
 * User-Agent, retries transient errors (timeouts, network errors, 5xx) with
 * backoff, and caps total retry time. A block (403/429 or a Cloudflare
 * challenge page) moves the request to the next route, if any (e.g. proxy ->
 * direct); on the last route it is retried a few times with long, jittered
 * backoff (or after Retry-After). Once every route is blocked, all further
 * requests fail at once without being sent.
 */
export class WellfoundClient {
  private readonly routes: Route[];
  private route = 0;
  private exhausted: HttpError | null = null;
  private readonly maxRetries: number;
  private readonly blockRetries: number;
  private readonly blockDelayMs: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly timeoutMs: number;
  private readonly maxRequestMs: number;
  private readonly maxFailingMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly log: (msg: string) => void;
  private lastSuccess: number;
  requests = 0;
  /** Blocked attempts (on any route). */
  blocks = 0;
  /** Requests that failed because every route was blocked. */
  blockedRequests = 0;
  errors = 0;

  constructor(opts: ClientOptions = {}) {
    this.routes = opts.routes?.length
      ? opts.routes
      : [
          {
            name: "direct",
            fetch: opts.fetch ?? (globalThis.fetch as unknown as FetchLike),
          },
        ];
    this.maxRetries = opts.maxRetries ?? 5;
    this.blockRetries = opts.blockRetries ?? 2;
    this.blockDelayMs = opts.blockDelayMs ?? 10_000;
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

  /** Name of the route currently in use. */
  get routeName(): string {
    return this.routes[this.route]!.name;
  }

  private async send(
    fetch: FetchLike,
    url: string,
    timeoutMs: number,
  ): Promise<Page> {
    this.requests += 1;
    const res = await fetch(url, {
      method: "GET",
      headers: {
        "user-agent": USER_AGENT,
        accept: "text/html",
        "accept-language": "en-US,en;q=0.9",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const html = await res.text();
    if (
      BLOCKED.has(res.status) ||
      res.headers.get("cf-mitigated") === "challenge" ||
      isBlockPage(html)
    )
      throw new BlockedError(
        res.status,
        html,
        url,
        parseRetryAfter(res.headers.get("retry-after"), this.now()),
      );
    if (!res.ok) throw new HttpError(res.status, html, url);
    return { url: res.url || url, html };
  }

  /** Returns the final URL and body of a 2xx response; throws HttpError otherwise. */
  async get(url: string): Promise<Page> {
    if (this.exhausted) {
      this.blockedRequests += 1;
      throw this.blockedEverywhere(this.exhausted.status, url);
    }
    for (let i = this.route; ; i++) {
      const route = this.routes[i]!;
      const last = i === this.routes.length - 1;
      try {
        const page = await this.getVia(route.fetch, url, last);
        this.useRoute(i);
        return page;
      } catch (e) {
        const blocked = classify(e) === "blocked";
        // Other HTTP errors (404, 5xx) come from Wellfound itself: the route
        // works and another one would get the same answer.
        if (e instanceof HttpError && !blocked) {
          this.useRoute(i);
          throw e;
        }
        const next = this.routes[i + 1];
        if (next) {
          this.log(
            `${blocked ? "Blocked" : "Request failed"} via ${route.name} (${(e as Error).message.slice(0, 120)}); trying ${next.name}.`,
          );
          continue;
        }
        if (blocked) {
          this.blockedRequests += 1;
          this.exhausted = e as HttpError;
          this.log("Every route is blocked; no further requests will be sent.");
          throw this.blockedEverywhere(this.exhausted.status, url);
        }
        throw e;
      }
    }
  }

  private blockedEverywhere(status: number, url: string): BlockedError {
    const err = new BlockedError(status, "", url);
    if (this.routes.length > 1)
      err.message += ` (tried ${this.routes.map((r) => r.name).join(", ")})`;
    return err;
  }

  private useRoute(i: number) {
    if (i === this.route) return;
    this.route = i;
    this.log(`Using ${this.routeName} for the rest of the run.`);
  }

  /**
   * One request through one route, with retries for transient errors and,
   * when `retryBlocks` (the last route), for blocks.
   */
  private async getVia(
    fetch: FetchLike,
    url: string,
    retryBlocks: boolean,
  ): Promise<Page> {
    const deadline = this.now() + this.maxRequestMs;
    let attempt = 0;
    let blockAttempt = 0;
    for (;;) {
      let error: Error;
      try {
        const timeoutMs = Math.max(
          1000,
          Math.min(this.timeoutMs, deadline - this.now()),
        );
        const page = await this.send(fetch, url, timeoutMs);
        this.lastSuccess = this.now();
        return page;
      } catch (e) {
        error = e instanceof Error ? e : new Error(String(e));
      }
      const kind = classify(error);
      if (kind === "blocked") {
        this.blocks += 1;
        if (!retryBlocks || blockAttempt >= this.blockRetries) throw error;
        const retryAfter =
          error instanceof BlockedError ? error.retryAfterMs : null;
        const delay =
          retryAfter ??
          this.blockDelayMs * 3 ** blockAttempt * (0.75 + Math.random() * 0.5);
        if (this.now() + delay >= deadline) throw error;
        blockAttempt += 1;
        this.log(
          `Blocked (HTTP ${(error as BlockedError).status}); waiting ${Math.round(delay / 1000)}s before retry ${blockAttempt}/${this.blockRetries}.`,
        );
        await this.sleep(delay);
        continue;
      }
      if (kind === "fatal") throw error;
      this.errors += 1;
      const delay = Math.min(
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
        `Request failed (${error.message.slice(0, 120)}); retry ${attempt}/${this.maxRetries} in ${Math.round(delay)}ms`,
      );
      await this.sleep(delay);
    }
  }
}
