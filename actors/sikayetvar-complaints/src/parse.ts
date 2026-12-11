/**
 * Parsers for Şikayetvar brand listing pages (`/<brand>?page=N`) and
 * complaint pages (`/<brand>/<slug>`). Structured data comes from the
 * schema.org JSON-LD (`DiscussionForumPosting`, `Organization` with
 * `AggregateRating`); view counts, resolution badges and text snippets on
 * listing pages come from the server-rendered complaint cards.
 *
 * Complainant names are read only to redact them from text (see privacy.ts);
 * they are never returned.
 */
import { ORIGIN } from "./http.js";

/** Complaints per listing page. */
export const PAGE_SIZE = 24;
/** The site serves at most 200 listing pages per brand. */
export const MAX_PAGES = 200;

export interface BrandInfo {
  name: string | null;
  /** AggregateRating.ratingValue (0–100 scale on Şikayetvar). */
  rating: number | null;
  ratingCount: number | null;
}

export interface ListingItem {
  url: string;
  title: string | null;
  /** datePublished, ISO 8601 with offset. */
  date: string | null;
  /** Snippet shown on the card (the start of the complaint). */
  snippet: string | null;
  views: number | null;
  resolved: boolean;
  /** Stars (1–5) the complainant gave after resolution, when shown. */
  satisfactionRating: number | null;
  tags: string[];
  /** Used only for redaction; never output. */
  authorName: string | null;
}

export interface Listing {
  brand: BrandInfo;
  items: ListingItem[];
}

export interface BrandReply {
  text: string;
  date: string | null;
}

export interface Detail {
  url: string | null;
  title: string | null;
  text: string | null;
  date: string | null;
  createdDate: string | null;
  views: number | null;
  resolved: boolean;
  satisfactionRating: number | null;
  /** Replies written by the brand, oldest first. */
  brandReplies: BrandReply[];
  authorName: string | null;
}

type Node = Record<string, unknown>;

const isObj = (v: unknown): v is Node =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim() : null;
const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};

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

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === "#") {
      const code =
        e[1] === "x" || e[1] === "X"
          ? parseInt(e.slice(2), 16)
          : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : all;
    }
    return ENTITIES[e.toLowerCase()] ?? all;
  });
}

const stripTags = (s: string) =>
  decodeEntities(s.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, ""));

/** "1.234" → 1234, "1,2B" / "1,2 Bin" / "1.2K" → 1200. */
export function parseCount(s: string | null | undefined): number | null {
  if (!s) return null;
  const t = s.replace(/\s+/g, "").trim();
  const m = /^(\d+(?:[.,]\d+)?)(b|bin|k|m|mn|milyon)?$/i.exec(t);
  if (m) {
    const unit = m[2]?.toLowerCase();
    if (!unit) {
      const n = Number(m[1]!.replace(/[.,]/g, ""));
      return Number.isFinite(n) ? n : null;
    }
    const base = Number(m[1]!.replace(",", "."));
    const mult = unit.startsWith("m") ? 1e6 : 1e3;
    return Math.round(base * mult);
  }
  const digits = t.replace(/[.,]/g, "");
  return /^\d+$/.test(digits) ? Number(digits) : null;
}

/** Canonical complaint URL: `https://www.sikayetvar.com/<brand>/<slug>`, or null. */
export function complaintUrl(href: string | null): string | null {
  if (!href) return null;
  let u: URL;
  try {
    u = new URL(href, ORIGIN);
  } catch {
    return null;
  }
  if (u.origin !== ORIGIN) return null;
  const segs = u.pathname.split("/").slice(1);
  if (segs.length !== 2 || !segs.every((s) => /^[a-z0-9][a-z0-9-]*$/.test(s)))
    return null;
  if (segs[0] === "sikayet") return null;
  return `${ORIGIN}/${segs[0]}/${segs[1]}`;
}

function brandInfo(nodes: Node[], slug: string): BrandInfo {
  const id = `${ORIGIN}/${slug}#organization`;
  const org =
    nodes.find((n) => typeIs(n, "Organization") && n["@id"] === id) ??
    nodes.find(
      (n) =>
        typeIs(n, "Organization") &&
        isObj(n.aggregateRating) &&
        n["@id"] !== `${ORIGIN}/#organization`,
    );
  const ar = org && isObj(org.aggregateRating) ? org.aggregateRating : null;
  return {
    name: org ? str(org.name) : null,
    rating: ar ? num(ar.ratingValue) : null,
    ratingCount: ar ? num(ar.ratingCount) : null,
  };
}

const authorName = (n: Node): string | null =>
  isObj(n.author) && n.author["@type"] === "Person" ? str(n.author.name) : null;

interface Card {
  views: number | null;
  resolved: boolean;
  satisfactionRating: number | null;
  snippet: string | null;
  tags: string[];
  title: string | null;
}

function stars(html: string): number | null {
  const n = [...html.matchAll(/aria-label="Filled star (\d)"/g)].map((m) =>
    Number(m[1]),
  );
  return n.length ? Math.max(...n) : null;
}

/** Snippet paragraph: visible text plus the desktop continuation, without "..." markers. */
function snippet(html: string): string | null {
  const p =
    /<p\b[^>]*class="[^"]*wrap-anywhere[^"]*"[^>]*>([\s\S]*?)<\/p>/.exec(html);
  if (!p) return null;
  const inner = p[1]!.replace(/<span\b[^>]*>\s*(\.\.\.|…)\s*<\/span>/g, "");
  const text = stripTags(inner).trim();
  return text || null;
}

/** Complaint cards keyed by complaint URL. */
function cards(html: string): Map<string, Card> {
  const out = new Map<string, Card>();
  const re =
    /<article\b[^>]*data-ga-element="Complaint_Card"[^>]*>([\s\S]*?)<\/article>/g;
  for (const m of html.matchAll(re)) {
    const a = m[1]!;
    const h3 = /<h3\b[^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a>/.exec(a);
    const href = h3 ? /href="([^"]+)"/.exec(h3[1]!)?.[1] : undefined;
    const url = complaintUrl(href ? decodeEntities(href) : null);
    if (!url || out.has(url)) continue;
    const views =
      /#ic-view(?:-2)?"[^>]*>(?:<\/use>)?<\/svg>\s*<span[^>]*>([^<]*)<\/span>/.exec(
        a,
      );
    const tags = [
      ...a.matchAll(
        /<a\b[^>]*data-ga-element="Collection_Name_Button"[^>]*>([\s\S]*?)<\/a>/g,
      ),
    ]
      .map((t) => stripTags(t[1]!).replace(/^#/, "").trim())
      .filter(Boolean);
    const resolved = a.includes('data-ga-element="Complaint_Card_Solved"');
    out.set(url, {
      title: h3 ? stripTags(h3[2]!).trim() || null : null,
      // The card shows no counter while a complaint has 0 views.
      views: views ? parseCount(views[1]) : 0,
      resolved,
      satisfactionRating: a.includes('data-ga-element="Result_Stars"')
        ? stars(a)
        : null,
      snippet: snippet(a),
      tags,
    });
  }
  return out;
}

/** Parses a brand listing page. */
export function parseListing(html: string, slug: string): Listing {
  const nodes = jsonLdNodes(html);
  const byCard = cards(html);
  const postings = nodes.filter((n) => typeIs(n, "DiscussionForumPosting"));
  const items: ListingItem[] = [];
  const seen = new Set<string>();
  for (const p of postings) {
    const url = complaintUrl(str(p.url) ?? str(p["@id"]));
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const c = byCard.get(url);
    items.push({
      url,
      title: str(p.headline) ?? c?.title ?? null,
      date: str(p.datePublished),
      snippet: c?.snippet ?? null,
      views: c?.views ?? null,
      resolved: c?.resolved ?? false,
      satisfactionRating: c?.satisfactionRating ?? null,
      tags: c?.tags ?? [],
      authorName: authorName(p),
    });
  }
  // No JSON-LD (markup change): fall back to the cards alone.
  if (!postings.length)
    for (const [url, c] of byCard)
      items.push({
        url,
        title: c.title,
        date: null,
        snippet: c.snippet,
        views: c.views,
        resolved: c.resolved,
        satisfactionRating: c.satisfactionRating,
        tags: c.tags,
        authorName: null,
      });
  return { brand: brandInfo(nodes, slug), items };
}

function viewCount(p: Node): number | null {
  for (const s of [p.interactionStatistic].flat()) {
    if (!isObj(s)) continue;
    if (/ViewAction/.test(String(s.interactionType)))
      return num(s.userInteractionCount);
  }
  return null;
}

/** Parses a complaint page. */
export function parseDetail(html: string, slug: string): Detail {
  const nodes = jsonLdNodes(html);
  const p = nodes.find((n) => typeIs(n, "DiscussionForumPosting"));
  const brandId = `${ORIGIN}/${slug}#organization`;
  const replies: BrandReply[] = [];
  for (const c of [p?.comment ?? []].flat()) {
    if (!isObj(c) || !isObj(c.author)) continue;
    const id = str(c.author["@id"]);
    // Brand replies are authored by the brand's Organization node; member
    // comments (Person) are skipped.
    if (
      id !== brandId &&
      !(id?.endsWith("#organization") && id !== `${ORIGIN}/#organization`)
    )
      continue;
    const text = str(c.text);
    if (text)
      replies.push({
        text: text.replace(/\r\n?/g, "\n"),
        date: str(c.datePublished),
      });
  }
  replies.sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""));
  const review = nodes.find((n) => typeIs(n, "Review"));
  const rating =
    review && isObj(review.reviewRating)
      ? num(review.reviewRating.ratingValue)
      : null;
  // The badge of this complaint sits above its text; related complaints
  // further down the page carry their own badges.
  const end = html.indexOf('data-ga-element="Complaint_Content_End"');
  const head = end > 0 ? html.slice(0, end) : html;
  return {
    url: p ? complaintUrl(str(p.url) ?? str(p["@id"])) : null,
    title: p ? str(p.headline) : null,
    text: p ? (str(p.text)?.replace(/\r\n?/g, "\n") ?? null) : null,
    date: p ? str(p.datePublished) : null,
    createdDate: p ? str(p.dateCreated) : null,
    views: p ? viewCount(p) : null,
    resolved: head.includes('data-ga-element="Complaint_Card_Solved"'),
    satisfactionRating: rating,
    brandReplies: replies,
    authorName: p ? authorName(p) : null,
  };
}
