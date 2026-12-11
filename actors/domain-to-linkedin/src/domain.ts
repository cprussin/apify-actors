export interface DomainTarget {
  /** The input line as given. */
  input: string;
  /** Lower-case host as given (may include "www."). */
  host: string;
  /** Host without "www.": the row key. */
  domain: string;
  /** Scheme + host (+ port), e.g. "https://example.com". */
  origin: string;
}

export const stripWww = (h: string) => h.replace(/^www\./, "");

/** Parses a domain or URL input line; null when it isn't a website. */
export function parseDomain(raw: string): DomainTarget | null {
  const input = raw.trim();
  if (!input || /\s/.test(input)) return null;
  let u: URL;
  try {
    u = new URL(
      /^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : `https://${input}`,
    );
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password) return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return null;
  // No IP literals or TLD-less hosts: company websites only.
  if (/^\d+(\.\d+){3}$/.test(host) || !/\.[a-z][a-z0-9-]*[a-z0-9]$/.test(host))
    return null;
  if (isForbiddenHost(host)) return null;
  return {
    input,
    host,
    domain: stripWww(host),
    origin: `${u.protocol}//${host}${u.port ? `:${u.port}` : ""}`,
  };
}

/** Whether two hosts belong to the same site (www, subdomain or parent). */
export function sameSite(a: string, b: string): boolean {
  const x = stripWww(a.toLowerCase());
  const y = stripWww(b.toLowerCase());
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
}

/**
 * Hosts the actor never requests: LinkedIn itself and search engines. The
 * LinkedIn URL comes only from the company's own pages.
 */
const FORBIDDEN_HOST =
  /(^|\.)(linkedin\.com|lnkd\.in|licdn\.com|google\.[a-z.]+|googleapis\.com|bing\.com|duckduckgo\.com|search\.yahoo\.com|yandex\.[a-z.]+|baidu\.com|ask\.com|ecosia\.org|search\.brave\.com|startpage\.com|qwant\.com|naver\.com|seznam\.cz)$/i;

export const isForbiddenHost = (host: string): boolean =>
  FORBIDDEN_HOST.test(host.replace(/\.$/, ""));
