/**
 * KVKK-minded output: complainant names, usernames and profile links are
 * never returned. Text fields additionally get the complainant's display
 * name, e-mail addresses and Turkish phone numbers masked, since people
 * sometimes sign their complaint or brands greet them by name.
 */
const EMAIL_RE = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
// Turkish mobile (5xx) and landline numbers, with optional +90 / 0 prefix.
const PHONE_RE =
  /(?<![\p{N}])(?:\+?90[\s.-]?)?\(?0?[2-5]\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?![\p{N}])/gu;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Masks the complainant's name (each word of it), e-mails and phone numbers. */
export function redact(text: string, authorName: string | null): string;
export function redact(text: null, authorName: string | null): null;
export function redact(
  text: string | null,
  authorName: string | null,
): string | null;
export function redact(
  text: string | null,
  authorName: string | null,
): string | null {
  if (text === null) return null;
  let out = text.replace(EMAIL_RE, "[e-posta]").replace(PHONE_RE, "[telefon]");
  const words = (authorName ?? "")
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}'-]/gu, ""))
    // Skip initials and the site's own masking ("A.", "S****").
    .filter((w) => w.length >= 3);
  for (const w of new Set(words)) {
    // As written and in capitals; not lowercased, since many Turkish names
    // are also common words ("Can", "Umut", "Deniz").
    const variants = new Set([w, w.toLocaleUpperCase("tr")]);
    const re = new RegExp(
      `(?<![\\p{L}\\p{N}])(?:${[...variants].map(escape).join("|")})(?![\\p{L}\\p{N}])`,
      "gu",
    );
    out = out.replace(re, "***");
  }
  return out;
}
