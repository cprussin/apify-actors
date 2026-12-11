/**
 * Polite, robots-aware HTTP client for company websites. Each origin's
 * robots.txt is loaded once per run with the actor's own (non-browser) user
 * agent; requests to an origin are serialized and spaced by
 * max(Crawl-delay, minDelayMs). Redirects are followed by hand so every hop
 * is checked against its own robots.txt and the forbidden-host list.
 */
import { isForbiddenHost, sameSite } from "./domain.js";
import { Robots } from "./robots.js";

export const USER_AGENT =
  "domain-to-linkedin/1.0 (+https://apify.com/cprussin/domain-to-linkedin)";

/** Larger bodies are cut: links sit in the header and footer. */
export const MAX_BODY_CHARS = 3_000_000;
/** Crawl-delay above this is capped (the run would otherwise stall). */
export const MAX_CRAWL_DELAY_MS = 30_000;
const MAX_REDIRECTS = 5;

export type FetchLike = (
  url: string,
  init: {
    headers: Record<string, string>;
    redirect: "manual";
    signal?: AbortSignal;
  },
) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
  ) {
    super(`HTTP ${status} from ${url.slice(0, 160)}`);
  }
}

/** robots.txt disallows the URL, names a Claude crawler or can't be verified. */
export class RobotsBlockedError extends Error {}

/** A request to LinkedIn or a search engine was refused. */
export class ForbiddenHostError extends Error {}

export type RobotsState =
  | { ok: true; robots: Robots }
  | { ok: false; reason: string; network?: boolean };

/**
 * Interprets a robots.txt response. A clean 404 means no rules; any other
 * non-200, an HTML body or a group naming a Claude crawler means "skip".
 */
export function robotsFromResponse(
  status: number,
  contentType: string | null,
  body: string,
): RobotsState {
  if (status === 404) return { ok: true, robots: Robots.allowAll() };
  if (status !== 200)
    return { ok: false, reason: `robots.txt returned HTTP ${status}` };
  if (/html/i.test(contentType ?? "") || /^\s*</.test(body))
    return { ok: false, reason: "robots.txt is not a plain-text robots file" };
  const robots = Robots.parse(body);
  if (robots.claudeAgents.length)
    return {
      ok: false,
      reason: `robots.txt has a group for a Claude crawler (${robots.claudeAgents.join(", ")})`,
    };
  return { ok: true, robots };
}

export interface Page {
  /** Final URL after redirects. */
  url: string;
  status: number;
  contentType: string;
  body: string;
}

export interface HttpOptions {
  fetch?: FetchLike;
  /** Retries for 429, 5xx and timeouts. Default 1. */
  maxRetries?: number;
  baseDelayMs?: number;
  /** Per-request timeout. Default 15 s. */
  timeoutMs?: number;
  /** Minimum pause between two requests to the same origin. Default 1 s. */
  minDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  log?: (msg: string) => void;
}

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

/** True for errors that mean the host can't be reached at all. */
export function isUnreachable(e: unknown): boolean {
  if (e instanceof HttpError) return false;
  const cause = (e as { cause?: { code?: string; message?: string } })?.cause;
  const s = `${(e as { code?: string })?.code ?? ""} ${cause?.code ?? ""} ${cause?.message ?? ""} ${e instanceof Error ? e.message : String(e)}`;
  return /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|CERT|certificate|SSL|TLS/i.test(
    s,
  );
}

const errText = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e);
  const c = (e as { cause?: { code?: string; message?: string } })?.cause;
  return (c ? `${m} (${c.code ?? c.message ?? ""})` : m).slice(0, 200);
};

interface Origin {
  robots: Promise<RobotsState>;
  queue: Promise<unknown>;
  delayMs: number;
}

export class Http {
  private readonly fetch: FetchLike;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly timeoutMs: number;
  private readonly minDelayMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly log: (msg: string) => void;
  private readonly origins = new Map<string, Origin>();
  requests = 0;

  constructor(opts: HttpOptions = {}) {
    this.fetch = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.maxRetries = opts.maxRetries ?? 1;
    this.baseDelayMs = opts.baseDelayMs ?? 2000;
    this.timeoutMs = opts.timeoutMs ?? 15_000;
    this.minDelayMs = opts.minDelayMs ?? 1000;
    this.sleep =
      opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.log = opts.log ?? (() => {});
  }

  private origin(origin: string): Origin {
    let o = this.origins.get(origin);
    if (!o) {
      const entry: Origin = {
        queue: Promise.resolve(),
        delayMs: this.minDelayMs,
        robots: Promise.resolve({ ok: false, reason: "pending" }),
      };
      entry.robots = this.schedule(entry, async (): Promise<RobotsState> => {
        // RFC 9309: follow up to five redirects. Only within the same site
        // (apex <-> www, http -> https); anything else is unverifiable.
        let url = `${origin}/robots.txt`;
        for (let hop = 0; ; hop++) {
          const res = await this.request(url, "text/plain");
          const loc = res.location;
          if (res.status >= 300 && res.status < 400 && loc) {
            const next = new URL(loc, url);
            if (hop >= MAX_REDIRECTS)
              return { ok: false, reason: "robots.txt redirects too often" };
            if (
              !sameSite(next.hostname, new URL(origin).hostname) ||
              isForbiddenHost(next.hostname)
            )
              return {
                ok: false,
                reason: `robots.txt redirects to another site (${next.hostname})`,
              };
            url = next.href;
            continue;
          }
          const state = robotsFromResponse(
            res.status,
            res.contentType,
            res.text,
          );
          if (state.ok && state.robots.crawlDelay)
            entry.delayMs = Math.max(
              entry.delayMs,
              Math.min(MAX_CRAWL_DELAY_MS, state.robots.crawlDelay * 1000),
            );
          return state;
        }
      }).catch((e: unknown): RobotsState =>
        e instanceof HttpError
          ? { ok: false, reason: `robots.txt returned HTTP ${e.status}` }
          : {
              ok: false,
              network: true,
              reason: `robots.txt unreachable (${errText(e)})`,
            },
      );
      this.origins.set(origin, entry);
      o = entry;
    }
    return o;
  }

  /** Runs `fn` after the origin's previous request plus its delay. */
  private schedule<T>(o: Origin, fn: () => Promise<T>): Promise<T> {
    const run = o.queue.then(fn);
    o.queue = run.then(
      () => this.sleep(o.delayMs),
      () => this.sleep(o.delayMs),
    );
    return run;
  }

  /** Robots state of an origin, loading robots.txt on first use. */
  robots(origin: string): Promise<RobotsState> {
    if (isForbiddenHost(new URL(origin).hostname))
      return Promise.resolve({ ok: false, reason: "forbidden host" });
    return this.origin(origin).robots;
  }

  /** Throws unless robots.txt verifiably allows the URL. */
  async assertAllowed(url: string): Promise<void> {
    const u = new URL(url);
    if (isForbiddenHost(u.hostname))
      throw new ForbiddenHostError(`Refusing to request ${u.hostname}`);
    const state = await this.robots(u.origin);
    if (!state.ok) throw new RobotsBlockedError(`${u.host}: ${state.reason}`);
    if (!state.robots.isAllowed(u.pathname + u.search))
      throw new RobotsBlockedError(
        `${u.host}: robots.txt disallows ${u.pathname}`,
      );
  }

  /** GETs an HTML page, following redirects; throws HttpError on non-2xx. */
  async get(url: string): Promise<Page> {
    let current = url;
    for (let hop = 0; ; hop++) {
      await this.assertAllowed(current);
      const res = await this.schedule(
        this.origin(new URL(current).origin),
        () =>
          this.request(
            current,
            "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
          ),
      );
      if (res.status >= 300 && res.status < 400 && res.location) {
        if (hop >= MAX_REDIRECTS)
          throw new HttpError(res.status, `${current} (too many redirects)`);
        const next = new URL(res.location, current);
        if (next.protocol !== "https:" && next.protocol !== "http:")
          throw new HttpError(res.status, current);
        next.hash = "";
        current = next.href;
        continue;
      }
      if (res.status < 200 || res.status >= 300)
        throw new HttpError(res.status, current);
      return {
        url: current,
        status: res.status,
        contentType: res.contentType ?? "",
        body: res.text,
      };
    }
  }

  private async request(
    url: string,
    accept: string,
  ): Promise<{
    status: number;
    contentType: string | null;
    location: string | null;
    text: string;
  }> {
    let attempt = 0;
    for (;;) {
      this.requests += 1;
      let error: Error;
      let retryAfterMs: number | undefined;
      try {
        const res = await this.fetch(url, {
          headers: {
            accept,
            "accept-language": "en-US,en;q=0.8",
            "user-agent": USER_AGENT,
          },
          redirect: "manual",
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (!RETRYABLE.has(res.status)) {
          const text = await res.text();
          return {
            status: res.status,
            contentType: res.headers.get("content-type"),
            location: res.headers.get("location"),
            text:
              text.length > MAX_BODY_CHARS
                ? text.slice(0, MAX_BODY_CHARS)
                : text,
          };
        }
        await res.text().catch(() => "");
        error = new HttpError(res.status, url);
        const ra = Number(res.headers.get("retry-after"));
        if (ra > 0) retryAfterMs = Math.min(30_000, ra * 1000);
      } catch (e) {
        error = e instanceof Error ? e : new Error(String(e));
        if (isUnreachable(error)) throw error;
      }
      if (attempt >= this.maxRetries) throw error;
      const delay =
        retryAfterMs ??
        this.baseDelayMs * 2 ** attempt * (0.75 + Math.random() * 0.5);
      attempt += 1;
      this.log(
        `Request failed (${errText(error)}); retry ${attempt}/${this.maxRetries} in ${Math.round(delay)}ms`,
      );
      await this.sleep(delay);
    }
  }
}
