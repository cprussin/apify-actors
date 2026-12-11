/**
 * Polite, robots-aware HTTP client. Each host's robots.txt is loaded once
 * per run with the actor's own (non-browser) user agent; requests to a
 * host are serialized and spaced by max(Crawl-delay, minDelayMs).
 */
import { Robots } from "./robots.js";

export const USER_AGENT =
  "economic-release-calendar/1.0 (+https://apify.com/cprussin/economic-release-calendar)";

export type FetchLike = (
  url: string,
  init: { headers: Record<string, string>; signal?: AbortSignal },
) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
  ) {
    super(`HTTP ${status} from ${url}`);
  }
}

/** The source must be skipped: robots.txt disallows it or cannot be verified. */
export class RobotsBlockedError extends Error {}

export type RobotsState =
  { ok: true; robots: Robots } | { ok: false; reason: string };

/** Interprets a robots.txt response. A clean 404 means no rules. */
export function robotsFromResponse(
  status: number,
  contentType: string | null,
  body: string,
): RobotsState {
  if (status === 404) return { ok: true, robots: Robots.allowAll() };
  if (status < 200 || status >= 300)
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

export interface HttpOptions {
  fetch?: FetchLike;
  maxRetries?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
  /** Minimum pause between two requests to the same host. */
  minDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  log?: (msg: string) => void;
}

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

interface Host {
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
  private readonly hosts = new Map<string, Host>();
  requests = 0;

  constructor(opts: HttpOptions = {}) {
    this.fetch = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.maxRetries = opts.maxRetries ?? 3;
    this.baseDelayMs = opts.baseDelayMs ?? 2000;
    this.timeoutMs = opts.timeoutMs ?? 60_000;
    this.minDelayMs = opts.minDelayMs ?? 1000;
    this.sleep =
      opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.log = opts.log ?? (() => {});
  }

  private host(origin: string): Host {
    let h = this.hosts.get(origin);
    if (!h) {
      const host: Host = {
        queue: Promise.resolve(),
        delayMs: this.minDelayMs,
        robots: Promise.resolve({ ok: false, reason: "pending" }),
      };
      // Crawl-delay is applied inside the scheduled call, so it already
      // spaces the request that follows robots.txt.
      host.robots = this.schedule(host, async (): Promise<RobotsState> => {
        const res = await this.request(`${origin}/robots.txt`, "text/plain");
        const state = robotsFromResponse(res.status, res.contentType, res.text);
        if (state.ok && state.robots.crawlDelay)
          host.delayMs = Math.max(host.delayMs, state.robots.crawlDelay * 1000);
        return state;
      }).catch((e: Error): RobotsState => ({
        ok: false as const,
        reason: `robots.txt unreachable (${e.message.slice(0, 120)})`,
      }));
      this.hosts.set(origin, host);
      h = host;
    }
    return h;
  }

  /** Runs `fn` after the host's previous request plus its delay (concurrency 1 per host). */
  private schedule<T>(host: Host, fn: () => Promise<T>): Promise<T> {
    const run = host.queue.then(fn);
    host.queue = run.then(
      () => this.sleep(host.delayMs),
      () => this.sleep(host.delayMs),
    );
    return run;
  }

  /** Robots state of a URL's host, loading robots.txt on first use. */
  robots(url: string): Promise<RobotsState> {
    return this.host(new URL(url).origin).robots;
  }

  /** Throws RobotsBlockedError unless robots.txt verifiably allows the URL. */
  async assertAllowed(url: string): Promise<void> {
    const u = new URL(url);
    const state = await this.robots(url);
    if (!state.ok) throw new RobotsBlockedError(`${u.host}: ${state.reason}`);
    if (!state.robots.isAllowed(u.pathname + u.search))
      throw new RobotsBlockedError(
        `${u.host}: robots.txt disallows ${u.pathname}`,
      );
  }

  async getText(url: string, accept = "text/html"): Promise<string> {
    await this.assertAllowed(url);
    const res = await this.schedule(this.host(new URL(url).origin), () =>
      this.request(url, accept),
    );
    if (res.status < 200 || res.status >= 300)
      throw new HttpError(res.status, url);
    return res.text;
  }

  async getBytes(url: string, accept = "application/pdf"): Promise<Uint8Array> {
    await this.assertAllowed(url);
    const res = await this.schedule(this.host(new URL(url).origin), () =>
      this.request(url, accept, true),
    );
    if (res.status < 200 || res.status >= 300)
      throw new HttpError(res.status, url);
    return res.bytes!;
  }

  private async request(
    url: string,
    accept: string,
    binary = false,
  ): Promise<{
    status: number;
    contentType: string | null;
    text: string;
    bytes?: Uint8Array;
  }> {
    let attempt = 0;
    for (;;) {
      this.requests += 1;
      let error: Error;
      let retryAfterMs: number | undefined;
      try {
        const res = await this.fetch(url, {
          headers: { accept, "user-agent": USER_AGENT },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (res.ok || !RETRYABLE.has(res.status)) {
          const contentType = res.headers.get("content-type");
          if (binary && res.ok)
            return {
              status: res.status,
              contentType,
              text: "",
              bytes: new Uint8Array(await res.arrayBuffer()),
            };
          return { status: res.status, contentType, text: await res.text() };
        }
        await res.text().catch(() => "");
        error = new HttpError(res.status, url);
        const ra = Number(res.headers.get("retry-after"));
        if (ra > 0) retryAfterMs = Math.min(60_000, ra * 1000);
      } catch (e) {
        error = e instanceof Error ? e : new Error(String(e));
      }
      if (attempt >= this.maxRetries) throw error;
      const delay =
        retryAfterMs ??
        this.baseDelayMs * 2 ** attempt * (0.75 + Math.random() * 0.5);
      attempt += 1;
      this.log(
        `Request failed (${error.message.slice(0, 120)}); retry ${attempt}/${this.maxRetries} in ${Math.round(delay)}ms`,
      );
      await this.sleep(delay);
    }
  }
}
