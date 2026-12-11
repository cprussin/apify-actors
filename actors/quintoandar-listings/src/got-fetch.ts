import { gotScraping } from "got-scraping";
import type { FetchLike } from "./http.js";

/** Honest user agent naming this actor (never a browser UA). */
export const USER_AGENT =
  "Mozilla/5.0 (compatible; quintoandar-listings/0.1; +https://apify.com/cprussin/quintoandar-listings)";

/**
 * fetch()-like transport on got-scraping with the actor's own user agent
 * (no generated browser headers). With `nextProxyUrl`, each request goes
 * through the URL it returns (undefined = direct).
 */
export function gotFetch(
  nextProxyUrl?: () => Promise<string | undefined>,
): FetchLike {
  return async (url, init) => {
    const proxyUrl = nextProxyUrl ? await nextProxyUrl() : undefined;
    const res = await gotScraping({
      url,
      method: (init?.method ?? "GET") as "GET",
      headers: { ...init?.headers, "user-agent": USER_AGENT },
      body: init?.body,
      proxyUrl,
      signal: init?.signal,
      throwHttpErrors: false,
      followRedirect: false,
      retry: { limit: 0 },
      useHeaderGenerator: false,
    });
    const body = String(res.body);
    return {
      ok: res.statusCode >= 200 && res.statusCode < 300,
      status: res.statusCode,
      url: res.url,
      headers: {
        get: (name: string) => {
          const v = res.headers[name.toLowerCase()];
          return Array.isArray(v) ? v.join(", ") : (v ?? null);
        },
      },
      text: async () => body,
    };
  };
}
