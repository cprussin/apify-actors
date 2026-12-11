import { projectUrl, type Site } from "./domains.js";
import { htmlToText, type ProjectData } from "./parse.js";
import { isPersonName, redact } from "./privacy.js";

export type Workplace = "remote" | "hybrid" | "onsite";

/** One dataset item. No poster or contact names, e-mails or phone numbers. */
export interface ProjectRecord {
  projectId: number;
  title: string | null;
  /** Company or agency name; null for private posters (people). */
  clientOrAgency: string | null;
  postedAt: string | null;
  validThrough: string | null;
  workplace: Workplace | null;
  remoteInPercent: number | null;
  location: string | null;
  locations: string[];
  /** ISO 3166-1 alpha-2 ("UK" normalized to "GB"). */
  country: string | null;
  countryName: string | null;
  skills: string[];
  description: string | null;
  contractType: string | null;
  industry: string | null;
  start: string | null;
  durationMonths: number | null;
  url: string;
  domain: string;
  /** true when the project page was read (full skills, JSON-LD dates). */
  detailsIncluded: boolean;
  scrapedAt: string;
}

export function workplace(
  pct: number | null,
  telecommute: boolean,
): Workplace | null {
  if (pct === null) return telecommute ? "remote" : null;
  if (pct >= 100) return "remote";
  if (pct <= 0) return telecommute ? "remote" : "onsite";
  return "hybrid";
}

const country = (c: string | null) =>
  c ? (c.toUpperCase() === "UK" ? "GB" : c.toUpperCase()) : null;

/**
 * Builds a record from listing data and/or project page data (the page wins
 * field by field). Returns null without a project ID and slug.
 */
export function toRecord(
  site: Site,
  listing: ProjectData | null,
  detail: ProjectData | null,
  now: Date = new Date(),
): ProjectRecord | null {
  const d = detail ?? ({} as Partial<ProjectData>);
  const l = listing ?? ({} as Partial<ProjectData>);
  const id = d.id ?? l.id ?? null;
  const slug = d.slug ?? l.slug ?? null;
  if (id === null || !slug) return null;
  const names = [
    ...new Set([...(d.personNames ?? []), ...(l.personNames ?? [])]),
  ];
  const pick = <K extends keyof ProjectData>(k: K): ProjectData[K] | null =>
    (d[k] ?? l[k] ?? null) as ProjectData[K] | null;
  let company = pick("company");
  if (isPersonName(company, names)) company = null;
  const pct = pick("remoteInPercent");
  const skills = d.skills?.length ? d.skills : (l.skills ?? []);
  const locations = d.locations?.length ? d.locations : (l.locations ?? []);
  return {
    projectId: id,
    title: redact(pick("title")?.trim() ?? null, names, company),
    clientOrAgency: company,
    postedAt: pick("postedAt"),
    validThrough: pick("validThrough"),
    workplace: workplace(pct, !!(d.telecommute || l.telecommute)),
    remoteInPercent: pct,
    location: pick("city"),
    locations,
    country: country(pick("countryCode")),
    countryName: pick("countryName"),
    skills,
    description: redact(htmlToText(pick("descriptionHtml")), names, company),
    contractType: pick("contractType"),
    industry: pick("industry"),
    start: pick("start"),
    durationMonths: pick("durationMonths"),
    url: projectUrl(site, slug),
    domain: site.domain,
    detailsIncluded: detail !== null,
    scrapedAt: now.toISOString(),
  };
}
