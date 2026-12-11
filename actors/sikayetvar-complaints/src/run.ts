import {
  BlockedError,
  HttpError,
  ORIGIN,
  RobotsBlockedError,
  type Response,
} from "./http.js";
import type { NormalizedInput } from "./input.js";
import {
  MAX_PAGES,
  parseDetail,
  parseListing,
  type BrandInfo,
  type Detail,
} from "./parse.js";
import { toRecord, type ComplaintRecord } from "./record.js";

export interface PageClient {
  get(url: string): Promise<Response>;
}

export interface RunDeps {
  client: PageClient;
  /** Saves (and bills) one record; false = stop (charge limit reached). */
  emit: (r: ComplaintRecord) => Promise<boolean>;
  log?: (msg: string) => void;
  now?: () => Date;
}

export type BrandStatus = "ok" | "notFound" | "failed";

export interface BrandStats {
  status: BrandStatus;
  emitted: number;
  pages: number;
  detailErrors: number;
  message?: string;
}

export interface RunStats {
  emitted: number;
  brands: Record<string, BrandStats>;
  stopReason: "done" | "budget";
}

export const listingUrl = (brand: string, page: number) =>
  page <= 1 ? `${ORIGIN}/${brand}` : `${ORIGIN}/${brand}?page=${page}`;

const isRedirect = (s: number) => s >= 300 && s < 400;

/** Fatal for the whole run: robots.txt or bot protection says stop. */
const isFatal = (e: unknown) =>
  e instanceof RobotsBlockedError || e instanceof BlockedError;

export async function runScrape(
  input: NormalizedInput,
  deps: RunDeps,
): Promise<RunStats> {
  const log = deps.log ?? (() => {});
  const now = deps.now ?? (() => new Date());
  const stats: RunStats = { emitted: 0, brands: {}, stopReason: "done" };
  const since = input.since?.getTime() ?? null;

  for (const brand of input.brands) {
    const s: BrandStats = {
      status: "ok",
      emitted: 0,
      pages: 0,
      detailErrors: 0,
    };
    stats.brands[brand] = s;
    const seen = new Set<string>();
    let info: BrandInfo = { name: null, rating: null, ratingCount: null };
    try {
      pages: for (let page = 1; page <= MAX_PAGES; page++) {
        const url = listingUrl(brand, page);
        const res = await deps.client.get(url);
        // Unknown brands redirect to search; pages past the end redirect
        // back to page 1. Neither is followed.
        if (isRedirect(res.status) || res.status === 404) {
          if (page === 1) s.status = "notFound";
          break;
        }
        s.pages += 1;
        const listing = parseListing(res.text, brand);
        if (page === 1) {
          info = listing.brand;
          if (!listing.items.length && !info.name) s.status = "notFound";
        }
        const fresh = listing.items.filter((i) => !seen.has(i.url));
        if (!fresh.length) break;
        let reachedOld = false;
        for (const item of fresh) {
          seen.add(item.url);
          const t = item.date ? Date.parse(item.date) : NaN;
          if (since !== null && Number.isFinite(t) && t < since) {
            reachedOld = true;
            continue;
          }
          let detail: Detail | null = null;
          if (input.includeDetails) {
            try {
              const d = await deps.client.get(item.url);
              if (d.status >= 200 && d.status < 300)
                detail = parseDetail(d.text, brand);
              else {
                s.detailErrors += 1;
                log(`${item.url}: HTTP ${d.status}; using listing data.`);
              }
            } catch (e) {
              if (isFatal(e)) throw e;
              s.detailErrors += 1;
              log(`${item.url}: ${(e as Error).message}; using listing data.`);
            }
          }
          const rec = toRecord(brand, info, item, detail, now());
          // A detail page can show a later publication date than the listing.
          const rt = rec.date ? Date.parse(rec.date) : NaN;
          if (since !== null && Number.isFinite(rt) && rt < since) continue;
          const more = await deps.emit(rec);
          s.emitted += 1;
          stats.emitted += 1;
          if (!more) {
            stats.stopReason = "budget";
            return stats;
          }
          if (s.emitted >= input.maxComplaintsPerBrand) break pages;
        }
        // Listings are newest first: once a page reaches complaints older
        // than sinceDate, later pages are older still.
        if (reachedOld) break;
        // No short-page check: "thank you" posts take card slots, so a full
        // page can hold fewer than 24 complaints. The end is a redirect.
      }
    } catch (e) {
      if (isFatal(e)) throw e;
      s.status = "failed";
      s.message =
        e instanceof HttpError
          ? `HTTP ${e.status}`
          : (e as Error).message.slice(0, 200);
      log(`${brand}: ${s.message}`);
    }
    if (s.status === "notFound")
      log(`${brand}: no Şikayetvar brand page found.`);
  }
  return stats;
}
