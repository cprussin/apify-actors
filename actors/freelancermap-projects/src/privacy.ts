/**
 * GDPR-minded output: no poster or contact-person names, e-mail addresses
 * or phone numbers. Poster names are never copied to a field; inside titles
 * and descriptions the poster's name, e-mail addresses and phone numbers are
 * masked (best effort).
 */
const EMAIL_RE = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
// Starts with +, 00, 0 or "(0"/"(+"; digits with spaces, /, -, ., ().
const PHONE_RE =
  /(?<![\p{L}\p{N}+])(?:\+|\(\+|\(0|0)[\d\s()/.-]{6,24}\d(?![\p{N}])/gu;
const DATE_RE = /\d{1,2}\.\d{1,2}\.\d{2,4}/;
// A name right after a contact label ("Ansprechpartner: Max Muster",
// "Contact person:\nJane Doe"): optional title, then 1–4 capitalized words
// or particles.
const NAME = String.raw`(?:(?:Dr|Prof|Mr|Mrs|Ms|Herr|Frau)\.?\s+)*\p{Lu}[\p{L}'’-]*(?:[ \t]+(?:von|van|de|der|den|zu|\p{Lu}[\p{L}'’-]*)){0,4}`;
const CONTACT_RE = new RegExp(
  String.raw`((?:[Aa]nsprechpartner(?:in)?|[Aa]nsprechperson|[Kk]ontaktperson|[Cc]ontact [Pp]erson|[Yy]our [Cc]ontact|[Rr]ecruiter(?:in)?)[ \t]*:[ \t]*\n?[ \t]*)(?!(?:E-?[Mm]ail|Tel|Telefon|Phone|Mobil|Bitte|Please)\b)${NAME}(?![\p{L}])`,
  "gu",
);

/** Name particles and titles that are not names on their own. */
const PARTICLES = new Set([
  "von",
  "van",
  "der",
  "den",
  "dem",
  "des",
  "zu",
  "zum",
  "und",
  "dr",
  "prof",
  "herr",
  "frau",
  "mr",
  "mrs",
  "ms",
  "dipl",
  "ing",
]);

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const words = (s: string | null) =>
  (s ?? "")
    .split(/[\s.,]+/)
    .map((w) => w.replace(/[^\p{L}\p{N}'-]/gu, ""))
    .filter(Boolean);

function phone(m: string): string {
  const digits = m.replace(/\D/g, "").length;
  if (digits < 8 || digits > 15 || DATE_RE.test(m)) return m;
  return "[phone]";
}

/**
 * Masks e-mails, phone numbers and each poster name (full name, and every
 * word of it with ≥3 letters that is not a particle or part of the company
 * name, so "Max Dimmler von QUINCEY" keeps "QUINCEY" for QUINCEY GmbH).
 */
export function redact(
  text: string | null,
  personNames: string[],
  company: string | null = null,
): string | null {
  if (text === null) return null;
  let out = text
    .replace(EMAIL_RE, "[email]")
    .replace(PHONE_RE, phone)
    .replace(CONTACT_RE, "$1***");
  const keep = new Set(words(company).map((w) => w.toLowerCase()));
  const parts = new Set<string>();
  for (const name of personNames) {
    for (const w of words(name))
      if (
        w.length >= 3 &&
        !PARTICLES.has(w.toLowerCase()) &&
        !keep.has(w.toLowerCase())
      )
        parts.add(w);
  }
  // Longest first, so "Dimmler-Schmidt" goes before "Dimmler".
  for (const w of [...parts].sort((a, b) => b.length - a.length)) {
    const re = new RegExp(
      `(?<![\\p{L}\\p{N}])${escape(w)}(?![\\p{L}\\p{N}])`,
      "gu",
    );
    out = out.replace(re, "***");
  }
  return out;
}

/** Whether `company` is really a person's name (a private poster). */
export function isPersonName(
  company: string | null,
  personNames: string[],
): boolean {
  if (!company) return false;
  const c = words(company).join(" ").toLowerCase();
  return personNames.some((n) => words(n).join(" ").toLowerCase() === c);
}
