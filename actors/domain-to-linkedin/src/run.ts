import { sameSite, type DomainTarget } from "./domain.js";
import {
  ForbiddenHostError,
  HttpError,
  RobotsBlockedError,
  isUnreachable,
  type Page,
  type RobotsState,
} from "./http.js";
import type { NormalizedInput } from "./input.js";
import {
  OTHER_NETWORKS,
  emptySocials,
  isChallenge,
  parsePage,
  type MatchMethod,
  type OtherSocials,
} from "./social.js";

export const CHARGE_EVENT = "linkedin-found";

export type DomainStatus = "found" | "not_found" | "skipped_robots" | "error";

export interface LinkedinResult {
  /** The input line as given. */
  input: string;
  /** Domain without "www." (null for invalid input lines). */
  domain: string | null;
  status: DomainStatus;
  linkedinCompanyUrl: string | null;
  slug: string | null;
  matchMethod: MatchMethod | null;
  /** The company page the LinkedIn URL was found on. */
  evidenceUrl: string | null;
  otherSocials: OtherSocials;
  /** HTML pages fetched for this domain (robots.txt and redirects excluded). */
  pagesFetched: number;
  error: string | null;
  scrapedAt: string;
}

export interface Fetcher {
  /** GET an HTML page (robots-checked; throws on non-2xx or disallow). */
  get: (url: string) => Promise<Page>;
  /** robots.txt state of an origin. */
  robots: (origin: string) => Promise<RobotsState>;
}

export interface RunDeps {
  http: Fetcher;
  /** Push one item, charging when `charge` is set. `false` stops the run. */
  emit: (item: LinkedinResult, charge: boolean) => Promise<boolean>;
  log?: (msg: string) => void;
  now?: () => Date;
}

export interface RunStats {
  domains: number;
  found: number;
  notFound: number;
  skippedRobots: number;
  errors: number;
  pagesFetched: number;
  stopReason: "done" | "budget";
}

/** About / company / contact links taken from the home page. */
const MAX_CANDIDATE_LINKS = 6;
const FALLBACK_PATHS = ["/about", "/contact"];

const errMsg = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).slice(0, 300);

const isHtml = (p: Page) =>
  !p.contentType ||
  /html|xml/i.test(p.contentType) ||
  /^\s*</.test(p.body.slice(0, 200));

const key = (u: string) => {
  try {
    const x = new URL(u);
    x.hash = "";
    return `${x.hostname.replace(/^www\./, "")}${x.pathname.replace(/\/+$/, "")}${x.search}`;
  } catch {
    return u;
  }
};

/** Finds one domain's LinkedIn company URL. Never throws. */
export async function processDomain(
  t: DomainTarget,
  http: Fetcher,
  maxPages: number,
  scrapedAt: string,
): Promise<LinkedinResult> {
  let pages = 0;
  const socials = emptySocials();
  const result = (
    status: DomainStatus,
    error: string | null = null,
    hit: {
      url: string;
      slug: string;
      method: MatchMethod;
      evidence: string;
    } | null = null,
  ): LinkedinResult => ({
    input: t.input,
    domain: t.domain,
    status,
    linkedinCompanyUrl: hit?.url ?? null,
    slug: hit?.slug ?? null,
    matchMethod: hit?.method ?? null,
    evidenceUrl: hit?.evidence ?? null,
    otherSocials: socials,
    pagesFetched: pages,
    error,
    scrapedAt,
  });

  try {
    // robots.txt first; fall back to http:// when https doesn't connect.
    let origin = t.origin;
    let state = await http.robots(origin);
    if (!state.ok && state.network && origin.startsWith("https:")) {
      const alt = origin.replace(/^https:/, "http:");
      const s2 = await http.robots(alt);
      if (s2.ok || !s2.network) {
        origin = alt;
        state = s2;
      }
    }
    if (!state.ok)
      return state.network
        ? result("error", state.reason)
        : result("skipped_robots", state.reason);
    if (!state.robots.isAllowed("/"))
      return result("skipped_robots", "robots.txt disallows /");

    const queue: string[] = [`${origin}/`];
    const seen = new Set<string>(queue.map(key));
    const enqueue = (u: string) => {
      if (seen.has(key(u))) return;
      seen.add(key(u));
      queue.push(u);
    };
    const disallowed: string[] = [];
    let lastError: string | null = null;
    let siteHost = t.host;
    let home = true;
    let parsedPages = 0;

    while (queue.length && pages < maxPages) {
      const url = queue.shift()!;
      let page: Page;
      try {
        page = await http.get(url);
      } catch (e) {
        if (e instanceof RobotsBlockedError) {
          // The home page (or where it redirects) is off limits: skip.
          if (home) return result("skipped_robots", e.message);
          disallowed.push(e.message);
        } else if (e instanceof ForbiddenHostError) lastError = e.message;
        else {
          // A missing /about is normal; other failures count as fetched.
          pages += 1;
          if (!(e instanceof HttpError && e.status === 404))
            lastError = errMsg(e);
          if (home && isUnreachable(e)) return result("error", errMsg(e));
        }
        if (home) {
          home = false;
          for (const p of FALLBACK_PATHS) enqueue(`${origin}${p}`);
        }
        continue;
      }
      pages += 1;
      seen.add(key(page.url));
      const finalUrl = new URL(page.url);
      if (home) siteHost = finalUrl.hostname;
      if (!isHtml(page)) continue;
      if (isChallenge(page.body)) {
        lastError = `Bot challenge page at ${page.url.slice(0, 160)}`;
        continue;
      }

      const parsed = parsePage(page.body, page.url, siteHost);
      parsedPages += 1;
      for (const n of OTHER_NETWORKS) socials[n] ??= parsed.socials[n];
      if (parsed.linkedin)
        return result("found", null, {
          ...parsed.linkedin,
          evidence: page.url,
        });

      if (home) {
        home = false;
        const links = parsed.candidateLinks
          .filter((u) => sameSite(new URL(u).hostname, siteHost))
          .slice(0, MAX_CANDIDATE_LINKS);
        const fallbacks = FALLBACK_PATHS.map((p) => `${finalUrl.origin}${p}`);
        for (const u of [...links, ...fallbacks]) enqueue(u);
      }
    }

    if (disallowed.length)
      return result("skipped_robots", disallowed.slice(0, 3).join("; "));
    // Nothing readable at all (blocked, challenge, errors): an error row.
    if (!parsedPages)
      return result("error", lastError ?? "No readable HTML page.");
    return result("not_found", null);
  } catch (e) {
    return result("error", errMsg(e));
  }
}

export async function runLinkedin(
  input: NormalizedInput,
  deps: RunDeps,
): Promise<RunStats> {
  const log = deps.log ?? (() => {});
  const now = deps.now ?? (() => new Date());
  const stats: RunStats = {
    domains: input.targets.length + input.invalid.length,
    found: 0,
    notFound: 0,
    skippedRobots: 0,
    errors: 0,
    pagesFetched: 0,
    stopReason: "done",
  };
  let stopped = false;

  const emit = async (item: LinkedinResult) => {
    if (stopped) return;
    const charge = item.status === "found";
    const more = await deps.emit(item, charge);
    stats.pagesFetched += item.pagesFetched;
    if (item.status === "found") stats.found += 1;
    else if (item.status === "not_found") stats.notFound += 1;
    else if (item.status === "skipped_robots") stats.skippedRobots += 1;
    else stats.errors += 1;
    if (!more) {
      stopped = true;
      stats.stopReason = "budget";
    }
  };

  for (const raw of input.invalid) {
    log(`"${raw}" is not a domain or URL; skipped.`);
    await emit({
      input: raw,
      domain: null,
      status: "error",
      linkedinCompanyUrl: null,
      slug: null,
      matchMethod: null,
      evidenceUrl: null,
      otherSocials: emptySocials(),
      pagesFetched: 0,
      error: "Not a company domain or website URL.",
      scrapedAt: now().toISOString(),
    });
  }

  let next = 0;
  const worker = async () => {
    while (!stopped && next < input.targets.length) {
      const t = input.targets[next++]!;
      const item = await processDomain(
        t,
        deps.http,
        input.maxPagesPerDomain,
        now().toISOString(),
      );
      if (item.status !== "found" && item.error)
        log(`${t.domain}: ${item.status} (${item.error.slice(0, 160)})`);
      await emit(item);
    }
  };
  await Promise.all(
    Array.from(
      { length: Math.min(input.maxConcurrency, input.targets.length) },
      worker,
    ),
  );
  return stats;
}
