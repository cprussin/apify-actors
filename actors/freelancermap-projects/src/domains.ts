/**
 * The four freelancermap sites. Each lists the projects of its own market
 * (.de Germany, .at Austria, .ch Switzerland, .com everything outside DACH);
 * project IDs and slugs are shared across sites.
 */
export const TLDS = ["de", "at", "ch", "com"] as const;
export type Tld = (typeof TLDS)[number];

export interface Site {
  tld: Tld;
  /** "freelancermap.de" */
  domain: string;
  origin: string;
  /** Project search page: "/projekte" (German sites) or "/projects" (.com). */
  listingPath: string;
  /** Project page prefix: "/projekt/" or "/project/". */
  projectPrefix: string;
  acceptLanguage: string;
}

export function site(tld: Tld): Site {
  const en = tld === "com";
  return {
    tld,
    domain: `freelancermap.${tld}`,
    origin: `https://www.freelancermap.${tld}`,
    listingPath: en ? "/projects" : "/projekte",
    projectPrefix: en ? "/project/" : "/projekt/",
    acceptLanguage: en ? "en-GB,en;q=0.9" : "de-DE,de;q=0.9,en;q=0.5",
  };
}

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,299}$/;

/** Listing (first page; freelancermap needs a login to page further). */
export const listingUrl = (s: Site, query: string | null = null) =>
  `${s.origin}${s.listingPath}${query ? `?query=${encodeURIComponent(query)}` : ""}`;

export const projectUrl = (s: Site, slug: string) =>
  `${s.origin}${s.projectPrefix}${slug}`;

export const sitemapIndexUrl = (s: Site) => `${s.origin}/sitemaps/projects.xml`;

/** Every path shape the actor requests on a site (checked against robots.txt). */
export const samplePaths = (s: Site, keywords: string[]): string[] => [
  s.listingPath,
  ...keywords.map((k) => `${s.listingPath}?query=${encodeURIComponent(k)}`),
  "/sitemaps/projects.xml",
  "/sitemaps/projects-0.xml",
  `${s.projectPrefix}example-project`,
];

/** Slug of a project URL on this site, or null. */
export function slugOf(s: Site, href: string): string | null {
  let u: URL;
  try {
    u = new URL(href, s.origin);
  } catch {
    return null;
  }
  if (!/^www\.freelancermap\.(de|at|ch|com)$/.test(u.hostname)) return null;
  const m = /^\/(?:projekt|project)\/([^/]+)$/.exec(u.pathname);
  return m && SLUG_RE.test(m[1]!) ? m[1]! : null;
}
