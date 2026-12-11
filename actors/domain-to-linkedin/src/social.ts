/**
 * Social profile extraction from a company's own HTML: `<a href>` anchors
 * and JSON-LD `sameAs`. No requests are made here.
 */
import * as cheerio from "cheerio";
import { sameSite } from "./domain.js";

export type MatchMethod = "anchor" | "json-ld";

export interface LinkedinHit {
  /** Normalized: https://www.linkedin.com/company/<slug> */
  url: string;
  slug: string;
  method: MatchMethod;
}

export const OTHER_NETWORKS = [
  "x",
  "facebook",
  "instagram",
  "youtube",
  "github",
  "tiktok",
] as const;
export type Network = (typeof OTHER_NETWORKS)[number];
export type OtherSocials = Record<Network, string | null>;

export const emptySocials = (): OtherSocials => ({
  x: null,
  facebook: null,
  instagram: null,
  youtube: null,
  github: null,
  tiktok: null,
});

const toUrl = (raw: string, base?: string): URL | null => {
  const s = raw.trim();
  if (!s) return null;
  try {
    // Protocol-less "linkedin.com/company/x" in JSON-LD.
    const fixed = /^(www\.)?[a-z0-9-]+\.[a-z]{2,}\//i.test(s)
      ? `https://${s}`
      : s;
    const u = base ? new URL(fixed, base) : new URL(fixed);
    return u.protocol === "https:" || u.protocol === "http:" ? u : null;
  } catch {
    return null;
  }
};

const host = (u: URL) => u.hostname.toLowerCase().replace(/^www\./, "");

const segments = (u: URL): string[] =>
  u.pathname
    .split("/")
    .filter(Boolean)
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    });

/**
 * Normalizes a LinkedIn company, school or showcase URL to
 * `https://www.linkedin.com/company/<slug>`; null for any other URL
 * (profiles, posts, share buttons, ...).
 */
export function normalizeLinkedin(
  raw: string,
  base?: string,
): { url: string; slug: string } | null {
  const u = toUrl(raw, base);
  if (!u) return null;
  if (!/(^|\.)linkedin\.com$/i.test(u.hostname)) return null;
  const segs = segments(u);
  const i = segs.findIndex((s) => /^(company|school|showcase)$/i.test(s));
  // Only /company/x, /school/x, /showcase/x (optionally after a locale
  // prefix such as /de/ or /comm/).
  if (i < 0 || i > 1) return null;
  if (i === 1 && !/^([a-z]{2}(-[a-z]{2})?|comm)$/i.test(segs[0]!)) return null;
  const slug = (segs[i + 1] ?? "").trim().toLowerCase();
  if (!/^[\p{L}\p{N}][\p{L}\p{N}._&'-]{0,99}$/u.test(slug)) return null;
  if (/^(company|school|showcase|admin|setup|login)$/.test(slug)) return null;
  return {
    url: `https://www.linkedin.com/company/${encodeURIComponent(slug)}`,
    slug,
  };
}

const RESERVED: Record<Network, RegExp> = {
  x: /^(intent|share|home|hashtag|search|i|explore|login|signup|settings|messages|notifications|compose|tos|privacy|about|status|statuses)$/i,
  facebook:
    /^(sharer|sharer\.php|share|share\.php|dialog|plugins|tr|login|login\.php|home\.php|watch|events|groups|hashtag|policies|privacy|help|legal|business|ads|profile\.php|photo\.php|story\.php|permalink\.php|l\.php)$/i,
  instagram: /^(p|reel|reels|explore|stories|accounts|direct|tv|about|legal)$/i,
  youtube:
    /^(watch|embed|shorts|playlist|results|feed|redirect|live|t|v|about|account|premium|kids|music|signin)$/i,
  github:
    /^(features|login|join|about|pricing|sponsors|marketplace|topics|trending|collections|explore|settings|orgs|apps|site|security|contact|enterprise|team|customer-stories|readme|search|new|notifications|issues|pulls|codespaces|events)$/i,
  tiktok:
    /^(discover|tag|music|video|embed|foryou|following|live|login|signup|legal)$/i,
};

const HANDLE = /^[\p{L}\p{N}._-]{1,100}$/u;

/** Canonical profile URL for one of the other networks, or null. */
export function normalizeSocial(
  raw: string,
  base?: string,
): { network: Network; url: string } | null {
  const u = toUrl(raw, base);
  if (!u) return null;
  const h = host(u);
  const segs = segments(u);
  const first = segs[0] ?? "";
  const ok = (n: Network, s: string) => HANDLE.test(s) && !RESERVED[n].test(s);

  if (/^(m\.|mobile\.)?(twitter\.com|x\.com)$/.test(h)) {
    const handle = first.replace(/^@/, "");
    if (!/^[A-Za-z0-9_]{1,15}$/.test(handle) || !ok("x", handle)) return null;
    return { network: "x", url: `https://x.com/${handle}` };
  }
  if (/^([a-z]{2}(-[a-z]{2})?\.|m\.|web\.)?(facebook\.com|fb\.com)$/.test(h)) {
    if (/^pages$/i.test(first)) {
      // /pages/Name/12345 or /pages/category/Name
      const name = segs.slice(1).join("/");
      if (!name) return null;
      return {
        network: "facebook",
        url: `https://www.facebook.com/pages/${segs.slice(1).map(encodeURIComponent).join("/")}`,
      };
    }
    if (!first || !ok("facebook", first) || first.endsWith(".php")) return null;
    return {
      network: "facebook",
      url: `https://www.facebook.com/${encodeURIComponent(first)}`,
    };
  }
  if (/^(m\.)?instagram\.com$/.test(h)) {
    if (!first || !ok("instagram", first)) return null;
    return {
      network: "instagram",
      url: `https://www.instagram.com/${encodeURIComponent(first)}`,
    };
  }
  if (/^(m\.)?youtube\.com$/.test(h)) {
    if (first.startsWith("@")) {
      const handle = first.slice(1);
      if (!HANDLE.test(handle)) return null;
      return {
        network: "youtube",
        url: `https://www.youtube.com/@${encodeURIComponent(handle)}`,
      };
    }
    if (/^(channel|c|user)$/i.test(first)) {
      const id = segs[1] ?? "";
      if (!HANDLE.test(id)) return null;
      return {
        network: "youtube",
        url: `https://www.youtube.com/${first.toLowerCase()}/${encodeURIComponent(id)}`,
      };
    }
    // Legacy custom URL: youtube.com/Name
    if (first && segs.length === 1 && ok("youtube", first))
      return {
        network: "youtube",
        url: `https://www.youtube.com/${encodeURIComponent(first)}`,
      };
    return null;
  }
  if (h === "github.com") {
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(first)) return null;
    if (!ok("github", first)) return null;
    return { network: "github", url: `https://github.com/${first}` };
  }
  if (/^(m\.)?tiktok\.com$/.test(h)) {
    if (!first.startsWith("@")) return null;
    const handle = first.slice(1);
    if (!/^[A-Za-z0-9_.]{1,24}$/.test(handle)) return null;
    return { network: "tiktok", url: `https://www.tiktok.com/@${handle}` };
  }
  return null;
}

/** Strings found in JSON-LD `sameAs` (and `url`) anywhere in the graph. */
export function jsonLdSameAs(blocks: string[]): string[] {
  const out: string[] = [];
  const visit = (v: unknown, depth: number) => {
    if (depth > 12 || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const x of v) visit(x, depth + 1);
      return;
    }
    const o = v as Record<string, unknown>;
    for (const [k, val] of Object.entries(o)) {
      if (k === "sameAs") {
        for (const s of [val].flat())
          if (typeof s === "string") out.push(s);
          else if (s && typeof s === "object" && "@id" in s)
            out.push(String((s as { "@id": unknown })["@id"]));
      } else visit(val, depth + 1);
    }
  };
  for (const b of blocks) {
    const txt = b
      .trim()
      .replace(/^<!--|-->$/g, "")
      .replace(/^\s*\/\/\s*<!\[CDATA\[|\/\/\s*\]\]>\s*$/g, "")
      .trim();
    if (!txt) continue;
    try {
      visit(JSON.parse(txt), 0);
    } catch {
      // Malformed JSON-LD is common; skip the block.
    }
  }
  return out;
}

export interface ParsedPage {
  /** Best LinkedIn company URL on the page, if any. */
  linkedin: LinkedinHit | null;
  /** Every distinct LinkedIn company slug seen on the page. */
  linkedinSlugs: string[];
  /** Other social profiles (JSON-LD first, then the most-linked anchor). */
  socials: OtherSocials;
  /** Same-site links whose path looks like about / company / contact. */
  candidateLinks: string[];
}

const CANDIDATE_PATH = /(^|[/_.-])(about|company|contact)([/_.-]|$|us)/i;
const CANDIDATE_RANK = (path: string) =>
  /about/i.test(path) ? 0 : /company/i.test(path) ? 1 : 2;

interface Tally {
  count: number;
  first: number;
  jsonLd: boolean;
}

const bump = (
  m: Map<string, Tally>,
  key: string,
  order: number,
  jsonLd: boolean,
) => {
  const t = m.get(key);
  if (t) {
    t.count += 1;
    t.jsonLd ||= jsonLd;
  } else m.set(key, { count: 1, first: order, jsonLd });
};

/** JSON-LD first, then more links, then earlier on the page. */
const best = (m: Map<string, Tally>, bonus: (k: string) => number = () => 0) =>
  [...m.entries()].sort(
    ([ka, a], [kb, b]) =>
      Number(b.jsonLd) - Number(a.jsonLd) ||
      b.count + bonus(kb) - (a.count + bonus(ka)) ||
      a.first - b.first,
  )[0];

const labelOf = (domain: string) =>
  (domain.replace(/^www\./, "").split(".")[0] ?? "").replace(/[^a-z0-9]/g, "");

/** Parses one HTML page of the company's site. */
export function parsePage(
  html: string,
  pageUrl: string,
  siteHost: string,
): ParsedPage {
  const $ = cheerio.load(html);
  const baseHref = $("base[href]").attr("href");
  let base = pageUrl;
  if (baseHref)
    try {
      base = new URL(baseHref, pageUrl).href;
    } catch {
      // Keep the page URL.
    }

  const li = new Map<string, Tally>();
  const other: Record<Network, Map<string, Tally>> = {
    x: new Map(),
    facebook: new Map(),
    instagram: new Map(),
    youtube: new Map(),
    github: new Map(),
    tiktok: new Map(),
  };
  let order = 0;
  const add = (raw: string, jsonLd: boolean, b?: string) => {
    order += 1;
    const l = normalizeLinkedin(raw, b);
    if (l) return bump(li, l.slug, order, jsonLd);
    const s = normalizeSocial(raw, b);
    if (s) bump(other[s.network], s.url, order, jsonLd);
  };

  const blocks = $('script[type="application/ld+json"]')
    .map((_, el) => $(el).text())
    .get();
  for (const s of jsonLdSameAs(blocks)) add(s, true);

  const candidates = new Map<string, number>();
  $("a[href], link[href][rel~='me']").each((_, el) => {
    const href = $(el).attr("href") ?? "";
    if (!href || /^(#|mailto:|tel:|javascript:)/i.test(href)) return;
    add(href, false, base);
    let u: URL;
    try {
      u = new URL(href, base);
    } catch {
      return;
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") return;
    if (!sameSite(u.hostname, siteHost)) return;
    if (!CANDIDATE_PATH.test(u.pathname)) return;
    if (/\.(pdf|jpe?g|png|gif|svg|webp|zip|mp4|docx?)$/i.test(u.pathname))
      return;
    u.hash = "";
    if (!candidates.has(u.href)) candidates.set(u.href, candidates.size);
  });

  const label = labelOf(siteHost);
  const top = best(li, (slug) =>
    label && slug.replace(/[^a-z0-9]/g, "").includes(label) ? 0.5 : 0,
  );
  const socials = emptySocials();
  for (const n of OTHER_NETWORKS) socials[n] = best(other[n])?.[0] ?? null;

  return {
    linkedin: top
      ? {
          url: `https://www.linkedin.com/company/${encodeURIComponent(top[0])}`,
          slug: top[0],
          method: top[1].jsonLd ? "json-ld" : "anchor",
        }
      : null,
    linkedinSlugs: [...li.keys()],
    socials,
    candidateLinks: [...candidates.entries()]
      .sort(
        ([a, ia], [b, ib]) =>
          CANDIDATE_RANK(new URL(a).pathname) -
            CANDIDATE_RANK(new URL(b).pathname) || ia - ib,
      )
      .map(([u]) => u),
  };
}

/** Bot-challenge / interstitial pages (no company content). */
export function isChallenge(html: string): boolean {
  const head = html.slice(0, 20_000);
  return (
    /<title>\s*(Client Challenge|Just a moment|Attention Required|Access denied|Pardon Our Interruption|Request unsuccessful|Bot Verification|Human Verification)/i.test(
      head,
    ) ||
    /cf-browser-verification|cf_chl_opt|_Incapsula_Resource|px-captcha|captcha-delivery/i.test(
      head,
    )
  );
}
