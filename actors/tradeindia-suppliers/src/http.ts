import { gotScraping } from "got-scraping";
import { Robots } from "./robots.js";

/** Honest, identifiable user agent (never a browser UA). */
export const USER_AGENT =
  "Mozilla/5.0 (compatible; tradeindia-suppliers/0.1; +https://apify.com/cprussin/tradeindia-suppliers)";
/** robots.txt product token matched against `User-agent` groups. */
export const ROBOTS_AGENT = "tradeindia-suppliers";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
    readonly url: string,
  ) {
    super(`HTTP ${status} from ${url.slice(0, 160)}: ${body.slice(0, 120)}`);
  }
}

/** A URL robots.txt does not allow (never fetched). */
export class RobotsError extends Error {
  constructor(readonly url: string) {
    super(`robots.txt disallows ${url.slice(0, 160)}; not fetched.`);
  }
}

export interface RawResponse {
  status: number;
  /** Redirect target (Location header), if any. */
  location: string | null;
  body: string;
}

/** One HTTP GET without following redirects. */
export type FetchLike = (
  url: string,
  init: {
    headers: Record<string, string>;
    signal: AbortSignal;
    timeoutMs?: number;
  },
) => Promise<RawResponse>;

/** got-scraping transport with the honest UA and no generated browser headers. */
export function gotFetch(
  nextProxyUrl?: () => Promise<string | undefined>,
): FetchLike {
  return async (url, init) => {
    const proxyUrl = nextProxyUrl ? await nextProxyUrl() : undefined;
    const res = await gotScraping({
      url,
      method: "GET",
      headers: init.headers,
      useHeaderGenerator: false,
      proxyUrl,
      signal: init.signal,
      // Hard per-request timeout too: a hung proxy CONNECT can outlive the signal.
      ...(init.timeoutMs ? { timeout: { request: init.timeoutMs } } : {}),
      throwHttpErrors: false,
      followRedirect: false,
      retry: { limit: 0 },
    });
    const loc = res.headers.location;
    return {
      status: res.statusCode,
      location: (Array.isArray(loc) ? loc[0] : loc) ?? null,
      body: String(res.body),
    };
  };
}

export interface ClientOptions {
  fetch: FetchLike;
  /** Direct transport, used after `fallbackAfter` consecutive primary failures. */
  fallbackFetch?: FetchLike;
  fallbackAfter?: number;
  /** New proxy session, after every failed attempt. */
  rotate?: () => void;
  maxRetries?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
  /** Detects block pages served with HTTP 200 (captcha, bot wall). */
  isBlockPage?: (html: string) => boolean;
  sleep?: (ms: number) => Promise<void>;
  log?: (msg: string) => void;
}

const BLOCKED = new Set([403, 429]);
const TRANSIENT = new Set([408, 500, 502, 503, 504]);
const MAX_REDIRECTS = 5;

export interface Page {
  /** Final URL after redirects. */
  url: string;
  html: string;
}

/**
 * HTTP client that checks robots.txt (the `*` group and our own token) for
 * every URL before fetching it, including redirect targets, retries blocks
 * and transient errors with a new proxy session, and falls back to direct
 * requests when the proxy keeps failing.
 */
export class Client {
  private readonly robots = new Map<string, Promise<Robots[]>>();
  private onFallback = false;
  private primaryFailures = 0;
  requests = 0;
  blocks = 0;
  errors = 0;

  constructor(private readonly opts: ClientOptions) {}

  private async send(url: string): Promise<RawResponse> {
    this.requests += 1;
    const f =
      this.onFallback && this.opts.fallbackFetch
        ? this.opts.fallbackFetch
        : this.opts.fetch;
    return f(url, {
      headers: {
        "user-agent": USER_AGENT,
        accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "accept-language": "en-IN,en;q=0.9",
      },
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 30_000),
      timeoutMs: this.opts.timeoutMs ?? 30_000,
    });
  }

  /** One response (no redirects) with retries; throws HttpError on 4xx/5xx. */
  private async fetchOnce(url: string): Promise<RawResponse> {
    const max = this.opts.maxRetries ?? 4;
    const sleep =
      this.opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    for (let attempt = 0; ; attempt++) {
      let error: Error;
      let blocked = false;
      try {
        const res = await this.send(url);
        if (res.status >= 300 && res.status < 400 && res.location) {
          this.primaryFailures = 0;
          return res;
        }
        if (res.status === 200 && this.opts.isBlockPage?.(res.body))
          throw new HttpError(429, "block page", url);
        if (res.status >= 200 && res.status < 300) {
          if (!this.onFallback) this.primaryFailures = 0;
          return res;
        }
        throw new HttpError(res.status, res.body, url);
      } catch (e) {
        error = e instanceof Error ? e : new Error(String(e));
        if (error instanceof HttpError) {
          blocked = BLOCKED.has(error.status);
          if (
            !blocked &&
            !TRANSIENT.has(error.status) &&
            !(error.status >= 500)
          )
            throw error;
        }
      }
      if (blocked) this.blocks += 1;
      else this.errors += 1;
      if (attempt >= max) throw error;
      this.opts.rotate?.();
      let note = "";
      if (this.opts.fallbackFetch) {
        if (this.onFallback) {
          this.onFallback = false;
          this.primaryFailures = 0;
          note = "back to proxy, ";
        } else if (++this.primaryFailures >= (this.opts.fallbackAfter ?? 2)) {
          this.onFallback = true;
          note = "trying direct, ";
        }
      }
      const delay =
        (this.opts.baseDelayMs ?? 1500) *
        2 ** attempt *
        (0.75 + Math.random() * 0.5);
      this.opts.log?.(
        `Request failed (${error.message.slice(0, 120)}); ${note}retry ${attempt + 1}/${max} in ${Math.round(delay)}ms`,
      );
      await sleep(delay);
    }
  }

  private robotsFor(origin: string): Promise<Robots[]> {
    let p = this.robots.get(origin);
    if (!p) {
      p = this.fetchOnce(`${origin}/robots.txt`).then(
        (r) =>
          r.status >= 300
            ? [Robots.disallowAll()]
            : [Robots.parse(r.body, "*"), Robots.parse(r.body, ROBOTS_AGENT)],
        (e) =>
          e instanceof HttpError && e.status >= 400 && e.status < 500
            ? [Robots.allowAll()]
            : [Robots.disallowAll()],
      );
      this.robots.set(origin, p);
    }
    return p;
  }

  /** Whether robots.txt allows fetching `url`. */
  async allowed(url: string): Promise<boolean> {
    const u = new URL(url);
    const rules = await this.robotsFor(u.origin);
    return rules.every((r) => r.isAllowed(u.pathname + u.search));
  }

  /**
   * GET with robots-checked manual redirects; throws HttpError/RobotsError.
   * With `follow: false`, a redirect throws HttpError with its 3xx status.
   */
  async get(url: string, opts: { follow?: boolean } = {}): Promise<Page> {
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!(await this.allowed(current))) throw new RobotsError(current);
      const res = await this.fetchOnce(current);
      if (res.status >= 300 && res.status < 400 && res.location) {
        if (opts.follow === false)
          throw new HttpError(res.status, res.location, current);
        current = new URL(res.location, current).toString();
        continue;
      }
      return { url: current, html: res.body };
    }
    throw new Error(`Too many redirects from ${url}`);
  }
}
