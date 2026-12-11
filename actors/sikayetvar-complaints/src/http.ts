/**
 * Polite, robots-aware client for www.sikayetvar.com. robots.txt is fetched
 * on every run before any page; the run aborts when it cannot be verified,
 * names a Claude crawler, or disallows a URL the actor needs. Requests are
 * sequential and spaced by max(Crawl-delay, a jittered minimum). Redirects
 * are never followed (an unknown brand redirects to a disallowed search URL).
 * On a block (403 / Cloudflare challenge) the client moves to the next route
 * (direct, then Apify datacenter proxy).
 */
import { Robots } from "./robots.js";

export const ORIGIN = "https://www.sikayetvar.com";
export const USER_AGENT =
  "sikayetvar-complaints/1.0 (+https://apify.com/cprussin/sikayetvar-complaints)";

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
  /** Location header of a 3xx response. */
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

/** The run must stop: robots.txt forbids it or cannot be verified. */
export class RobotsBlockedError extends Error {}

/** Every route is blocked by the site's bot protection. */
export class BlockedError extends Error {}

/** One way to reach the site: direct, or through a proxy. */
export interface Route {
  name: string;
  fetch: FetchLike;
  /** New identity (new proxy session / IP). */
  reset(): void;
}

/** robots.txt response → rules, or why it can't be trusted. */
export function robotsFromResponse(
  status: number,
  contentType: string | null,
  body: string,
): { ok: true; robots: Robots } | { ok: false; reason: string } {
  // A missing robots.txt would normally allow everything; this site has
  // one, so anything else means we are not seeing the real file.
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
  if (!robots.ruleCount)
    return { ok: false, reason: "robots.txt has no rules for *" };
  return { ok: true, robots };
}

/**
 * Throws unless `url` is one of the two URL shapes the actor uses:
 * `/<brand>` or `/<brand>?page=N` (listing) and `/<brand>/<slug>`
 * (complaint). Never `/sikayet/detay/`, deeper paths or other queries.
 */
export function assertUrlShape(url: string): URL {
  const u = new URL(url);
  if (u.origin !== ORIGIN) throw new RobotsBlockedError(`Off-site URL ${url}`);
  const segs = u.pathname.split("/").slice(1);
  if (
    segs.length < 1 ||
    segs.length > 2 ||
    segs.some((s) => !/^[a-z0-9][a-z0-9-]*$/.test(s)) ||
    (segs[0] === "sikayet" && segs[1] === "detay")
  )
    throw new RobotsBlockedError(`Refusing path ${u.pathname}`);
  if (u.search && !(segs.length === 1 && /^\?page=\d+$/.test(u.search)))
    throw new RobotsBlockedError(`Refusing query ${u.search}`);
  if (u.hash) throw new RobotsBlockedError(`Refusing fragment in ${url}`);
  return u;
}

const CHALLENGE_RE =
  /<title>\s*(Just a moment|Attention Required|Access denied)|cf-chl-|challenge-platform|cf_chl_opt/i;

/** Cloudflare / WAF block: 403, or a challenge page with any status. */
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
  /** Retries per route after a block, each with a new session. */
  blockedRetries?: number;
  /** Retries for timeouts, network errors, 429 and 5xx. */
  maxRetries?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
  log?: (msg: string) => void;
}

export class SikayetvarClient {
  private tier = 0;
  private last = 0;
  private robots: Robots | null = null;
  private crawlDelayMs = 0;
  requests = 0;
  blocks = 0;
  private readonly o: Required<ClientOptions>;

  constructor(
    private readonly routes: Route[],
    opts: ClientOptions = {},
  ) {
    if (!routes.length) throw new Error("SikayetvarClient needs a route.");
    this.o = {
      minDelayMs: opts.minDelayMs ?? 1500,
      jitterMs: opts.jitterMs ?? 1000,
      blockedRetries: opts.blockedRetries ?? 1,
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

  get routeName(): string {
    return this.routes[this.tier]!.name;
  }

  /** Fetches and checks robots.txt. Must be called once per run, first. */
  async loadRobots(): Promise<Robots> {
    let res: Response;
    try {
      res = await this.send(`${ORIGIN}/robots.txt`, "text/plain");
    } catch (e) {
      if (e instanceof BlockedError) throw e;
      throw new RobotsBlockedError(
        `robots.txt could not be fetched (${(e as Error).message.slice(0, 160)}); not scraping.`,
      );
    }
    const state = robotsFromResponse(res.status, res.contentType, res.text);
    if (!state.ok)
      throw new RobotsBlockedError(`${state.reason}; not scraping.`);
    this.robots = state.robots;
    this.crawlDelayMs = (state.robots.crawlDelay ?? 0) * 1000;
    return state.robots;
  }

  /** Throws RobotsBlockedError unless the URL has an allowed shape and robots.txt allows it. */
  assertAllowed(url: string): void {
    const u = assertUrlShape(url);
    if (!this.robots)
      throw new RobotsBlockedError("robots.txt not loaded; not scraping.");
    if (!this.robots.isAllowed(u.pathname + u.search))
      throw new RobotsBlockedError(
        `robots.txt disallows ${u.pathname + u.search}; not scraping.`,
      );
  }

  /** GET an HTML page. Returns 2xx, 3xx and 404 responses; throws on others. */
  async get(url: string): Promise<Response> {
    this.assertAllowed(url);
    const res = await this.send(url, "text/html,application/xhtml+xml");
    if ((res.status >= 200 && res.status < 400) || res.status === 404)
      return res;
    throw new HttpError(res.status, url);
  }

  private async pace(): Promise<void> {
    const wait = Math.max(
      this.crawlDelayMs,
      this.o.minDelayMs + this.o.random() * this.o.jitterMs,
    );
    const elapsed = this.o.now() - this.last;
    if (this.last && elapsed < wait) await this.o.sleep(wait - elapsed);
    this.last = this.o.now();
  }

  private async send(url: string, accept: string): Promise<Response> {
    let transient = 0;
    for (;;) {
      const route = this.routes[this.tier]!;
      let reason: string;
      for (let attempt = 0; ; attempt++) {
        await this.pace();
        this.requests += 1;
        let res: Response;
        let cf: string | null;
        try {
          const r = await route.fetch(url, {
            headers: {
              accept,
              "accept-language": "tr-TR,tr;q=0.9,en;q=0.5",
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
          await this.backoff(transient, `${(e as Error).message}`);
          attempt -= 1;
          continue;
        }
        if (!isBlocked(res, cf)) {
          if (TRANSIENT.has(res.status) && transient < this.o.maxRetries) {
            transient += 1;
            await this.backoff(transient, `HTTP ${res.status}`);
            attempt -= 1;
            continue;
          }
          return res;
        }
        this.blocks += 1;
        reason = cf
          ? `HTTP ${res.status}, Cloudflare challenge`
          : `HTTP ${res.status}`;
        if (attempt >= this.o.blockedRetries) break;
        route.reset();
        this.o.log(
          `Blocked via ${route.name} (${reason}); new session, retry ${attempt + 1}/${this.o.blockedRetries}.`,
        );
        await this.o.sleep(this.o.baseDelayMs * 2 ** attempt);
      }
      if (this.tier + 1 >= this.routes.length)
        throw new BlockedError(
          `sikayetvar.com is blocking this actor (${reason}) via ${this.routes.map((r) => r.name).join(" and ")}. ` +
            "Try again later; the actor does not use browsers or residential proxies to get around blocks.",
        );
      this.tier += 1;
      this.o.log(
        `${route.name} is blocked (${reason}); switching to ${this.routes[this.tier]!.name}.`,
      );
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
