import {
  listingUrl,
  projectUrl,
  site as siteOf,
  sitemapIndexUrl,
  slugOf,
  type Site,
} from "./domains.js";
import {
  BlockedError,
  HttpError,
  RobotsBlockedError,
  type Response,
} from "./http.js";
import type { NormalizedInput } from "./input.js";
import {
  parseDetail,
  parseListing,
  parseSitemap,
  projectChunks,
  type ProjectData,
} from "./parse.js";
import { toRecord, type ProjectRecord } from "./record.js";
import type { Robots } from "./robots.js";
import type { Seen } from "./state.js";

export interface PageClient {
  loadRobots(site: Site, keywords: string[]): Promise<Robots>;
  get(url: string, site: Site, accept?: string): Promise<Response>;
}

export interface RunDeps {
  client: PageClient;
  /** Saves (and bills) one record; false = stop (charge limit reached). */
  emit: (r: ProjectRecord) => Promise<boolean>;
  /** newSinceLastRun: projects returned by earlier runs (updated in place). */
  seen?: Seen;
  log?: (msg: string) => void;
  now?: () => Date;
}

export type DomainStatus = "ok" | "skipped" | "failed";

export interface DomainStats {
  status: DomainStatus;
  emitted: number;
  listingPages: number;
  sitemapFiles: number;
  projectPages: number;
  /** Already returned for another domain or search in this run. */
  duplicates: number;
  /** newSinceLastRun: returned by an earlier run. */
  alreadySeen: number;
  /** Project pages that were gone (404 / redirect) or unreadable. */
  detailErrors: number;
  message?: string;
}

export interface RunStats {
  emitted: number;
  domains: Record<string, DomainStats>;
  stopReason: "done" | "budget";
}

/** newSinceLastRun: stop reading a sitemap after this many known projects in a row. */
export const SEEN_STOP = 50;

const XML = "application/xml,text/xml;q=0.9,*/*;q=0.5";

const isFatal = (e: unknown) => e instanceof BlockedError;

class Budget extends Error {}

export async function runScrape(
  input: NormalizedInput,
  deps: RunDeps,
): Promise<RunStats> {
  const log = deps.log ?? (() => {});
  const now = deps.now ?? (() => new Date());
  const stats: RunStats = { emitted: 0, domains: {}, stopReason: "done" };
  const runIds = new Set<number>();
  const runSlugs = new Set<string>();
  const seen = input.mode === "newSinceLastRun" ? deps.seen : undefined;
  // State entries: "id:<projectId>" and "slug:<slug>".
  const seenId = (id: number) => !!seen?.has(`id:${id}`);
  const seenSlug = (slug: string) => !!seen?.has(`slug:${slug}`);
  const remember = (id: number, slug: string) => {
    seen?.add(`slug:${slug}`);
    seen?.add(`id:${id}`);
  };

  for (const tld of input.domains) {
    const site = siteOf(tld);
    const en = tld === "com";
    const s: DomainStats = {
      status: "ok",
      emitted: 0,
      listingPages: 0,
      sitemapFiles: 0,
      projectPages: 0,
      duplicates: 0,
      alreadySeen: 0,
      detailErrors: 0,
    };
    stats.domains[site.domain] = s;
    const want = () => s.emitted < input.maxProjects;

    try {
      await deps.client.loadRobots(site, input.keywords);
    } catch (e) {
      if (isFatal(e)) throw e;
      s.status = "skipped";
      s.message = (e as Error).message.slice(0, 300);
      log(`Skipping ${site.domain}: ${s.message}`);
      continue;
    }

    /** One project: optional project page, then emit. False = budget reached. */
    const handle = async (
      listing: ProjectData | null,
      slug: string,
    ): Promise<void> => {
      if (listing) {
        if (runIds.has(listing.id!)) return void (s.duplicates += 1);
        if (seenId(listing.id!)) return void (s.alreadySeen += 1);
      }
      if (runSlugs.has(slug)) return void (s.duplicates += 1);
      let detail: ProjectData | null = null;
      if (!listing || input.includeDetails) {
        const url = projectUrl(site, slug);
        try {
          const res = await deps.client.get(url, site);
          s.projectPages += 1;
          if (res.status >= 200 && res.status < 300)
            detail = parseDetail(res.text, en);
          if (!detail) {
            s.detailErrors += 1;
            log(
              `${url}: ${res.status === 200 ? "no project data" : `HTTP ${res.status}`}` +
                (listing ? "; using listing data." : "; skipped."),
            );
          }
        } catch (e) {
          if (isFatal(e) || e instanceof RobotsBlockedError) throw e;
          s.detailErrors += 1;
          log(`${url}: ${(e as Error).message.slice(0, 200)}`);
        }
        if (!listing && !detail) return;
      }
      const rec = toRecord(site, listing, detail, now());
      runSlugs.add(slug);
      if (!rec) return;
      if (runIds.has(rec.projectId)) return void (s.duplicates += 1);
      if (seenId(rec.projectId)) {
        remember(rec.projectId, slug);
        return void (s.alreadySeen += 1);
      }
      runIds.add(rec.projectId);
      const more = await deps.emit(rec);
      remember(rec.projectId, slug);
      s.emitted += 1;
      stats.emitted += 1;
      if (!more) throw new Budget();
    };

    try {
      // 1. Search page(s): the newest projects (one page; paging needs a login).
      for (const q of input.keywords.length ? input.keywords : [null]) {
        if (!want()) break;
        const url = listingUrl(site, q);
        const res = await deps.client.get(url, site);
        if (res.status !== 200) {
          log(`${url}: HTTP ${res.status}; skipped.`);
          continue;
        }
        s.listingPages += 1;
        const listing = parseListing(res.text, en);
        if (!listing.ok) log(`${url}: no project data found (site change?).`);
        for (const p of listing.projects) {
          if (!want()) break;
          await handle(p, p.slug!);
        }
      }

      // 2. Without keywords: older projects from the projects sitemap,
      // newest first, each read from its project page.
      if (!input.keywords.length && want()) {
        const idx = await deps.client.get(sitemapIndexUrl(site), site, XML);
        s.sitemapFiles += 1;
        const chunks =
          idx.status === 200 ? projectChunks(idx.text, site.origin) : [];
        if (!chunks.length)
          log(
            `${site.domain}: projects sitemap unavailable (HTTP ${idx.status}).`,
          );
        let known = 0;
        chunks: for (const chunk of chunks) {
          const res = await deps.client.get(chunk, site, XML);
          s.sitemapFiles += 1;
          if (res.status !== 200) {
            log(`${chunk}: HTTP ${res.status}; skipped.`);
            continue;
          }
          const entries = parseSitemap(res.text).entries.reverse();
          for (const e of entries) {
            if (!want()) break chunks;
            const slug = slugOf(site, e.loc);
            if (!slug || runSlugs.has(slug)) continue;
            if (seenSlug(slug)) {
              s.alreadySeen += 1;
              // Sitemaps run oldest → newest: a long run of known
              // projects means the rest is older still.
              if (++known >= SEEN_STOP) break chunks;
              continue;
            }
            known = 0;
            await handle(null, slug);
          }
        }
      }
    } catch (e) {
      if (e instanceof Budget) {
        stats.stopReason = "budget";
        return stats;
      }
      if (isFatal(e)) throw e;
      s.status = "failed";
      s.message =
        e instanceof HttpError
          ? `HTTP ${e.status} from ${e.url}`
          : (e as Error).message.slice(0, 300);
      log(`${site.domain}: ${s.message}`);
    }
  }
  return stats;
}
