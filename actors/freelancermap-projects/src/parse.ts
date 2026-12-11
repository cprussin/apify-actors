/**
 * Parsers for freelancermap pages:
 * - project search (`/projekte`, `/projects`): the server-rendered
 *   `ProjectSearch` React props (JSON) hold the first page of results;
 * - project page (`/projekt/<slug>`, `/project/<slug>`): schema.org
 *   `JobPosting` JSON-LD plus the `ProjectShow` React props;
 * - the projects sitemap (index and url sets).
 *
 * Poster names are read only so they can be removed from descriptions and
 * from the client field (see privacy.ts); they are never returned.
 */
import { SLUG_RE } from "./domains.js";

export interface ProjectData {
  id: number | null;
  slug: string | null;
  title: string | null;
  /** Company or agency as the site shows it (may be a person; see record.ts). */
  company: string | null;
  /** Poster names, for redaction only. */
  personNames: string[];
  postedAt: string | null;
  validThrough: string | null;
  remoteInPercent: number | null;
  /** schema.org jobLocationType TELECOMMUTE. */
  telecommute: boolean;
  city: string | null;
  locations: string[];
  countryCode: string | null;
  countryName: string | null;
  contractType: string | null;
  industry: string | null;
  start: string | null;
  durationMonths: number | null;
  skills: string[];
  descriptionHtml: string | null;
}

type Node = Record<string, unknown>;

const isObj = (v: unknown): v is Node =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim() : null;
const num = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
const obj = (v: unknown): Node => (isObj(v) ? v : {});

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  auml: "ä",
  ouml: "ö",
  uuml: "ü",
  Auml: "Ä",
  Ouml: "Ö",
  Uuml: "Ü",
  szlig: "ß",
  euro: "€",
  ndash: "–",
  mdash: "—",
  bull: "•",
  hellip: "…",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === "#") {
      const code =
        e[1] === "x" || e[1] === "X"
          ? parseInt(e.slice(2), 16)
          : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : all;
    }
    return ENTITIES[e] ?? ENTITIES[e.toLowerCase()] ?? all;
  });
}

/** Project description HTML → plain text with line breaks and "- " bullets. */
export function htmlToText(html: string | null): string | null {
  if (!html) return null;
  const text = decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<li\b[^>]*>/gi, "\n- ")
      .replace(/<\/(p|div|ul|ol|h[1-6]|tr|table|blockquote)>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text || null;
}

/** JSON props of a server-rendered React component (`data-component-name`). */
export function componentProps(html: string, name: string): Node | null {
  const re = new RegExp(
    `<script\\b[^>]*data-component-name="${name}"[^>]*>([\\s\\S]*?)</script>`,
  );
  const m = re.exec(html);
  if (!m) return null;
  try {
    const v: unknown = JSON.parse(m[1]!);
    return isObj(v) ? v : null;
  } catch {
    return null;
  }
}

/** All JSON-LD nodes on the page (flattening `@graph`). */
export function jsonLdNodes(html: string): Node[] {
  const out: Node[] = [];
  const re =
    /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    let data: unknown;
    try {
      data = JSON.parse(m[1]!);
    } catch {
      continue;
    }
    for (const d of [data].flat()) {
      if (!isObj(d)) continue;
      const graph = d["@graph"];
      if (Array.isArray(graph)) out.push(...graph.filter(isObj));
      else out.push(d);
    }
  }
  return out;
}

const typeIs = (n: Node, t: string) => [n["@type"]].flat().includes(t);

/** Unix seconds or an ISO string → ISO string. */
function isoDate(v: unknown): string | null {
  if (typeof v === "number" && Number.isFinite(v) && v > 0)
    return new Date(v * 1000).toISOString();
  const s = str(v);
  return s && !Number.isNaN(Date.parse(s)) ? s : null;
}

function names(nodes: Node[]): string[] {
  const companies = new Set(
    nodes.map((n) => str(n.company)?.toLowerCase()).filter(Boolean),
  );
  const out = new Set<string>();
  for (const n of nodes) {
    const full = [str(n.firstName), str(n.lastName)].filter(Boolean).join(" ");
    // Accounts named after a company ("Generic Network") are not people.
    if (full && !companies.has(full.toLowerCase())) out.add(full);
  }
  return [...out];
}

function start(text: unknown, month: unknown, year: unknown): string | null {
  const t = str(text);
  if (t) return t;
  const y = num(year);
  const m = num(month);
  if (y && m) return `${y}-${String(m).padStart(2, "0")}`;
  return y ? String(y) : null;
}

/** "Not Specified" / "Nicht angegeben" placeholders → null. */
const place = (v: unknown): string | null => {
  const s = str(v);
  return s && !/^(not specified|nicht angegeben|keine angabe)$/i.test(s)
    ? s
    : null;
};

function skillNames(list: unknown, en: boolean): string[] {
  const out: string[] = [];
  for (const s of Array.isArray(list) ? list : []) {
    if (!isObj(s)) continue;
    const name = en
      ? (str(s.nameEn) ?? str(s.en) ?? str(s.localizedName) ?? str(s.de))
      : (str(s.localizedName) ?? str(s.de) ?? str(s.nameDe) ?? str(s.en));
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

const uniq = (xs: (string | null)[]) => [
  ...new Set(xs.filter((x): x is string => !!x)),
];

/** One project of the search page's `initialResults`. */
export function listingProject(p: Node, en: boolean): ProjectData | null {
  const id = num(p.id);
  const slug = str(p.slug);
  if (id === null || !slug || !SLUG_RE.test(slug)) return null;
  const country = obj(p.country);
  const pct = obj(p.projectContractType);
  const industry = obj(p.industry);
  return {
    id,
    slug,
    title: str(p.title),
    company: str(p.company),
    personNames: names([p, obj(p.poster)]),
    postedAt: isoDate(p.created),
    validThrough: isoDate(p.expires),
    remoteInPercent: num(pct.remoteInPercent),
    telecommute: false,
    city: place(p.city),
    locations: uniq(
      (Array.isArray(p.locations) ? p.locations : []).map((l) =>
        place(obj(l).name),
      ),
    ),
    countryCode: str(country.iso2),
    countryName: str(en ? country.nameEn : country.nameDe) ?? str(country.name),
    contractType: str(pct.type),
    industry: str(en ? industry.nameEn : industry.nameDe),
    start: start(p.beginningText, p.beginningMonth, p.beginningYear),
    durationMonths: num(p.duration),
    skills: skillNames(p.skills, en),
    descriptionHtml: str(p.description),
  };
}

export interface Listing {
  /** false when the page has no ProjectSearch data (markup change). */
  ok: boolean;
  projects: ProjectData[];
}

/** Parses a project search page (first page of results). */
export function parseListing(html: string, en: boolean): Listing {
  const props = componentProps(html, "ProjectSearch");
  if (!props) return { ok: false, projects: [] };
  const results = Array.isArray(props.initialResults)
    ? props.initialResults
    : [];
  const projects: ProjectData[] = [];
  const seen = new Set<number>();
  for (const r of results) {
    if (!isObj(r)) continue;
    const p = listingProject(r, en);
    if (p && !seen.has(p.id!)) {
      seen.add(p.id!);
      projects.push(p);
    }
  }
  return { ok: true, projects };
}

/** Parses a project page: JSON-LD JobPosting, enriched by the ProjectShow props. */
export function parseDetail(html: string, en: boolean): ProjectData | null {
  const ld = jsonLdNodes(html).find((n) => typeIs(n, "JobPosting")) ?? null;
  const show = componentProps(html, "ProjectShow");
  const p = show && isObj(show.project) ? show.project : null;
  if (!ld && !p) return null;
  const l = ld ?? {};
  const q = p ?? {};
  const country = obj(q.country);
  const ct = obj(q.contractType);
  const industry = obj(q.industry);
  const addresses = [l.jobLocation]
    .flat()
    .map((j) => obj(obj(j).address))
    .filter((a) => Object.keys(a).length);
  const urlSlug = /\/(?:projekt|project)\/([^/?#]+)$/.exec(str(l.url) ?? "");
  const telecommute = l.jobLocationType === "TELECOMMUTE";
  const pct = num(ct.remoteInPercent);
  return {
    id: num(q.id) ?? num(obj(l.identifier).value),
    slug: str(q.slug) ?? urlSlug?.[1] ?? null,
    title: str(q.title) ?? str(l.title),
    // hiringOrganization.name is the poster's own name when no company is
    // set, so it is only used when the ProjectShow props are missing.
    company: p ? str(q.company) : str(obj(l.hiringOrganization).name),
    personNames: p ? names([q]) : [],
    postedAt: str(l.datePosted) ?? isoDate(q.created),
    validThrough: str(l.validThrough) ?? isoDate(q.expires),
    remoteInPercent: pct,
    telecommute,
    city: place(q.city) ?? place(addresses[0]?.addressLocality),
    locations: uniq([
      ...(Array.isArray(q.locations) ? q.locations : []).map((x) =>
        place(obj(x).name),
      ),
      ...addresses.map((a) => place(a.addressLocality)),
    ]),
    countryCode: str(country.iso2) ?? str(addresses[0]?.addressCountry) ?? null,
    countryName:
      str(en ? country.nameEn : country.localizedName) ??
      str(obj(l.applicantLocationRequirements).name),
    contractType: str(ct.contractType),
    industry: str(en ? industry.nameEn : industry.nameDe),
    start: start(q.startText, q.startMonth, q.startYear),
    durationMonths: num(q.durationInMonths),
    skills: skillNames(obj(q.skills).enabled, en),
    descriptionHtml:
      str(q.displayDescription) ?? str(q.description) ?? str(l.description),
  };
}

export interface SitemapEntry {
  loc: string;
  lastmod: string | null;
}

/** <sitemap> or <url> entries of a sitemap file, in document order. */
export function parseSitemap(xml: string): {
  index: boolean;
  entries: SitemapEntry[];
} {
  const index = /<sitemapindex\b/i.test(xml);
  const tag = index ? "sitemap" : "url";
  const entries: SitemapEntry[] = [];
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "gi");
  for (const m of xml.matchAll(re)) {
    const loc = /<loc>\s*([^<]+?)\s*<\/loc>/i.exec(m[1]!)?.[1];
    if (!loc) continue;
    const lastmod = /<lastmod>\s*([^<]+?)\s*<\/lastmod>/i.exec(m[1]!)?.[1];
    entries.push({ loc: decodeEntities(loc), lastmod: lastmod ?? null });
  }
  return { index, entries };
}

/**
 * Project sitemap chunks (`/sitemaps/projects-<firstId>.xml`), newest
 * (highest first ID) first.
 */
export function projectChunks(indexXml: string, origin: string): string[] {
  const out: { url: string; n: number }[] = [];
  for (const e of parseSitemap(indexXml).entries) {
    let u: URL;
    try {
      u = new URL(e.loc);
    } catch {
      continue;
    }
    const m = /^\/sitemaps\/projects-(\d+)\.xml$/.exec(u.pathname);
    if (u.origin === origin && m && !u.search)
      out.push({ url: u.href, n: Number(m[1]) });
  }
  return out.sort((a, b) => b.n - a.n).map((c) => c.url);
}
