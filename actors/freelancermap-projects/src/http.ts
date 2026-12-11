/**
 * Polite, robots-aware client for the freelancermap sites. Each site's
 * robots.txt is fetched on every run before any of its pages; a site is
 * skipped when its robots.txt cannot be verified, names a Claude crawler, or
 * disallows a URL the actor needs. Requests are sequential (one at a time
 * across all sites) and spaced by max(Crawl-delay, a jittered minimum).
 * Redirects are never followed. A block (403 / bot challenge) stops the run:
 * the actor does not switch IPs or use proxies to get around it.
 */
import { samplePaths, type Site } from "./domains.js";
import { Robots } from "./robots.js";

export const USER_AGENT =
  "freelancermap-projects/1.0 (+https://apify.com/cprussin/freelancermap-projects)";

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

export interface Response {
  status: number;
  contentType: string | null;
  location: string | null;
  text: string;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
  ) {
    super(`HTTP ${status} from ${url}`);
  }
}

/** robots.txt forbids a URL, or the site's robots.txt was not verified. */
export class RobotsBlockedError extends Error {}

/** The site's bot protection blocks this IP. Fatal for the run. */
export class BlockedError extends Error {}

/** robots.txt response → rules, or why it can't be trusted. */
export function robotsFromResponse(
  status: number,
  contentType: string | null,
  body: string,
): { ok: true; robots: Robots } | { ok: false; reason: string } {
  // A missing robots.txt would normally allow everything; these sites have
  // one, so anything else means we are not seeing the real file.
  if (status < 200 || status >= 300)
    return { ok: false, reason: `robots.txt returned HTTP ${status}` };
  if (/html/i.test(contentType ?? "") || /^\s*</.test(body))
    return { ok: false, reason: "robots.txt is not a plain-text robots file" };
  if (!/^\s*user-agent\s*:/im.test(body))
    return { ok: false, reason: "robots.txt has no User-agent groups" };
  const robots = Robots.parse(body);
  if (robots.claudeAgents.length)
    return {
      ok: false,
      reason: `robots.txt has a group for a Claude crawler (${robots.claudeAgents.join(", ")})`,
    };
  return { ok: true, robots };
}

const CHALLENGE_RE =
  /<title>\s*(Just a moment|Attention Required|Access denied|Request Rejected)|cf-chl-|challenge-platform|cf_chl_opt|captcha-delivery/i;

/** WAF block: 403, or a challenge page with any status. */
export function isBlocked(res: Response, cfMitigated: string | null): boolean {
  if (res.status === 403) return true;
  if (cfMitigated) return true;
  return (
    (res.status === 503 || res.status === 429 || res.status === 200) &&
    CHALLENGE_RE.test(res.text.slice(0, 20_000))
  );
}

const TRANSIENT = new Set([408, 425, 429, 500, 502, 503, 504]);

export interface ClientOptions {
  /** Minimum pause between requests (plus up to `jitterMs`). */
  minDelayMs?: number;
  jitterMs?: number;
  /** Retries for timeouts, network errors, 429 and 5xx. */
  maxRetries?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
  log?: (msg: string) => void;
}

export class FreelancermapClient {
  private last = 0;
  private readonly robots = new Map<string, Robots>();
  requests = 0;
  private readonly o: Required<ClientOptions>;

  constructor(
    private readonly fetch: FetchLike,
    opts: ClientOptions = {},
  ) {
    this.o = {
      minDelayMs: opts.minDelayMs ?? 1200,
      jitterMs: opts.jitterMs ?? 800,
      maxRetries: opts.maxRetries ?? 3,
      baseDelayMs: opts.baseDelayMs ?? 3000,
      timeoutMs: opts.timeoutMs ?? 30_000,
      sleep:
        opts.sleep ??
        ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
      random: opts.random ?? Math.random,
      now: opts.now ?? Date.now,
      log: opts.log ?? (() => {}),
    };
  }

  /**
   * Fetches and checks the site's robots.txt (once per run, before any of
   * its pages). Throws RobotsBlockedError (skip this site) when it is
   * unverifiable, names a Claude crawler or disallows a path the actor uses;
   * BlockedError when the site blocks this IP.
   */
  async loadRobots(site: Site, keywords: string[] = []): Promise<Robots> {
    let res: Response;
    try {
      res = await this.send(`${site.origin}/robots.txt`, site, "text/plain");
    } catch (e) {
      if (e instanceof BlockedError) throw e;
      throw new RobotsBlockedError(
        `${site.domain}: robots.txt could not be fetched (${(e as Error).message.slice(0, 160)})`,
      );
    }
    const state = robotsFromResponse(res.status, res.contentType, res.text);
    if (!state.ok)
      throw new RobotsBlockedError(`${site.domain}: ${state.reason}`);
    for (const p of samplePaths(site, keywords))
      if (!state.robots.isAllowed(p))
        throw new RobotsBlockedError(
          `${site.domain}: robots.txt disallows ${p}`,
        );
    this.robots.set(site.origin, state.robots);
    return state.robots;
  }

  /** Throws RobotsBlockedError unless robots.txt of the URL's site was loaded and allows it. */
  assertAllowed(url: string): URL {
    const u = new URL(url);
    const robots = this.robots.get(u.origin);
    if (!robots)
      throw new RobotsBlockedError(`robots.txt of ${u.host} not loaded`);
    if (u.hash || !robots.isAllowed(u.pathname + u.search))
      throw new RobotsBlockedError(
        `robots.txt disallows ${u.host}${u.pathname + u.search}`,
      );
    return u;
  }

  /** GET a page. Returns 2xx, 3xx and 404/410 responses; throws on others. */
  async get(url: string, site: Site, accept = "text/html"): Promise<Response> {
    this.assertAllowed(url);
    const res = await this.send(url, site, accept);
    if (
      (res.status >= 200 && res.status < 400) ||
      res.status === 404 ||
      res.status === 410
    )
      return res;
    throw new HttpError(res.status, url);
  }

  private async pace(crawlDelayMs: number): Promise<void> {
    const wait = Math.max(
      crawlDelayMs,
      this.o.minDelayMs + this.o.random() * this.o.jitterMs,
    );
    const elapsed = this.o.now() - this.last;
    if (this.last && elapsed < wait) await this.o.sleep(wait - elapsed);
    this.last = this.o.now();
  }

  private async send(
    url: string,
    site: Site,
    accept: string,
  ): Promise<Response> {
    const crawlDelayMs = (this.robots.get(site.origin)?.crawlDelay ?? 0) * 1000;
    for (let transient = 0; ;) {
      await this.pace(crawlDelayMs);
      this.requests += 1;
      let res: Response;
      let cf: string | null;
      try {
        const r = await this.fetch(url, {
          headers: {
            accept,
            "accept-language": site.acceptLanguage,
            "user-agent": USER_AGENT,
          },
          redirect: "manual",
          signal: AbortSignal.timeout(this.o.timeoutMs),
        });
        cf = r.headers.get("cf-mitigated");
        res = {
          status: r.status,
          contentType: r.headers.get("content-type"),
          location: r.headers.get("location"),
          text: await r.text(),
        };
      } catch (e) {
        if (transient >= this.o.maxRetries) throw e;
        transient += 1;
        await this.backoff(transient, (e as Error).message);
        continue;
      }
      if (isBlocked(res, cf))
        throw new BlockedError(
          `${site.domain} is blocking this actor's IP address (HTTP ${res.status}${cf ? ", bot challenge" : ""}). ` +
            "The actor does not use proxies or browsers to get around blocks; try again later.",
        );
      if (TRANSIENT.has(res.status) && transient < this.o.maxRetries) {
        transient += 1;
        await this.backoff(transient, `HTTP ${res.status}`);
        continue;
      }
      return res;
    }
  }

  private async backoff(n: number, why: string): Promise<void> {
    const ms = this.o.baseDelayMs * 2 ** (n - 1) * (0.75 + this.o.random() / 2);
    this.o.log(
      `Request failed (${why.slice(0, 120)}); retry ${n}/${this.o.maxRetries} in ${Math.round(ms)}ms.`,
    );
    await this.o.sleep(ms);
  }
}
