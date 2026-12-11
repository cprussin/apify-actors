import type { BrandInfo, BrandReply, Detail, ListingItem } from "./parse.js";
import { redact } from "./privacy.js";

/** One dataset item. No complainant names, usernames or profile links. */
export interface ComplaintRecord {
  brand: string;
  brandName: string | null;
  complaintUrl: string;
  title: string | null;
  text: string | null;
  /** false when `text` is the listing snippet (details off or detail page failed). */
  textComplete: boolean;
  date: string | null;
  views: number | null;
  resolved: boolean;
  satisfactionRating: number | null;
  tags: string[];
  brandReply: string | null;
  brandReplyDate: string | null;
  replyTimeMinutes: number | null;
  brandReplyCount: number | null;
  brandReplies: BrandReply[] | null;
  brandRating: number | null;
  brandRatingCount: number | null;
  scrapedAt: string;
}

/** Minutes from complaint creation (or publication) to the first brand reply, ≥ 0. */
export function replyMinutes(
  from: string | null,
  reply: string | null,
): number | null {
  if (!from || !reply) return null;
  const ms = Date.parse(reply) - Date.parse(from);
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.round(ms / 60_000));
}

export function toRecord(
  brand: string,
  info: BrandInfo,
  item: ListingItem,
  detail: Detail | null,
  now: Date = new Date(),
): ComplaintRecord {
  const author = detail?.authorName ?? item.authorName;
  const replies = detail
    ? detail.brandReplies.map((r) => ({
        text: redact(r.text, author),
        date: r.date,
      }))
    : null;
  const first = replies?.[0] ?? null;
  const fullText = detail?.text ?? null;
  return {
    brand,
    brandName: info.name,
    complaintUrl: item.url,
    title: redact(detail?.title ?? item.title, author),
    text: redact(fullText ?? item.snippet, author),
    textComplete: fullText !== null,
    date: detail?.date ?? item.date,
    views: detail?.views ?? item.views,
    resolved: detail ? detail.resolved || item.resolved : item.resolved,
    satisfactionRating: detail?.satisfactionRating ?? item.satisfactionRating,
    tags: item.tags,
    brandReply: first?.text ?? null,
    brandReplyDate: first?.date ?? null,
    replyTimeMinutes: detail
      ? replyMinutes(detail.createdDate ?? detail.date, first?.date ?? null)
      : null,
    brandReplyCount: replies ? replies.length : null,
    brandReplies: replies,
    brandRating: info.rating,
    brandRatingCount: info.ratingCount,
    scrapedAt: now.toISOString(),
  };
}
