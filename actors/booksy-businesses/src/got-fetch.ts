import { gunzipSync } from "node:zlib";
import { gotScraping } from "got-scraping";
import type { FetchLike } from "./http.js";

/**
 * fetch()-like transport on got-scraping, with the caller's headers only (no
 * generated browser headers: the actor identifies itself with its own user
 * agent). Gzip files (`sitemap.xml.gz`) are decompressed. With
 * `nextProxyUrl`, each request goes through the URL it returns
 * (undefined = direct).
 */
export function gotFetch(
  nextProxyUrl?: () => Promise<string | undefined>,
): FetchLike {
  return async (url, init) => {
    const proxyUrl = nextProxyUrl ? await nextProxyUrl() : undefined;
    const res = await gotScraping({
      url,
      method: (init?.method ?? "GET") as "GET",
      headers: init?.headers,
      body: init?.body,
      proxyUrl,
      signal: init?.signal,
      responseType: "buffer",
      throwHttpErrors: false,
      followRedirect: true,
      maxRedirects: 8,
      retry: { limit: 0 },
      useHeaderGenerator: false,
      decompress: true,
    });
    let buf = res.body as Buffer;
    if (buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b)
      buf = gunzipSync(buf);
    const body = buf.toString("utf8");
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
