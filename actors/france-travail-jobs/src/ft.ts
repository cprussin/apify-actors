import * as cheerio from "cheerio";

export const BASE_URL = "https://candidat.francetravail.fr";
/** Offers per search page (`range=N-(N+19)`). */
export const PAGE_SIZE = 20;

export interface Card {
  id: string;
  title: string | null;
  employer: string | null;
  location: string | null;
  contractType: string | null;
  workTime: string | null;
  descriptionSnippet: string | null;
  publishedText: string | null;
  source: string | null;
  url: string;
}

export interface SearchPage {
  /** Offers found for the search, as shown in the page heading. */
  totalResults: number | null;
  offers: Card[];
}

export interface Detail {
  title: string | null;
  location: string | null;
  postalCode: string | null;
  communeCode: string | null;
  contractType: string | null;
  workingHours: string | null;
  salary: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryPeriod: SalaryPeriod | null;
  publishedText: string | null;
  sector: string | null;
  occupation: string | null;
}

export type SalaryPeriod = "hour" | "day" | "week" | "month" | "year";

const clean = (s: string | null | undefined): string | null => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t || null;
};

/**
 * France Travail location code for a department or region: `75` / `75D`
 * (Paris), `2A` (Corse-du-Sud), `971` (Guadeloupe), `11R` (Île-de-France).
 * Returns null when the value is not one.
 */
export function locationCode(raw: string): string | null {
  const s = raw.trim().toUpperCase().replace(/\s+/g, "");
  if (/^(0[1-9]|[1-8]\d|9[0-5]|2[AB]|97[1-6])D?$/.test(s))
    return s.endsWith("D") ? s : `${s}D`;
  if (/^\d{2}R$/.test(s)) return s;
  return null;
}

/** Search page URL: `range=start-(start+19)`. */
export function searchUrl(code: string, start = 0): string {
  return `${BASE_URL}/offres/recherche?lieux=${encodeURIComponent(code)}&range=${start}-${start + PAGE_SIZE - 1}`;
}

export function detailUrl(id: string): string {
  return `${BASE_URL}/offres/recherche/detail/${encodeURIComponent(id)}`;
}

export function isBlockPage(html: string): boolean {
  return (
    !/zoneAfficherListeOffres|zone-resultats|descriptif-offre/.test(html) &&
    /captcha|Just a moment\.\.\.|Access Denied|Attention Required|Request unsuccessful/i.test(
      html.slice(0, 20_000),
    )
  );
}

/** Parses a search page; null when the page is not one. */
export function parseSearchPage(html: string): SearchPage | null {
  const $ = cheerio.load(html);
  const zone = $("#resultatRechercheZone");
  if (!zone.length) return null;
  const h1 = clean($("#zoneAfficherListeOffres h1.title").first().text());
  const m = h1 ? /^([\d\s.]+)\s*offres?/i.exec(h1) : null;
  let totalResults = m ? Number(m[1]!.replace(/\D/g, "")) : null;
  if (zone.find(".zone-resultats.vide").length) totalResults = 0;
  const offers: Card[] = [];
  zone.find("li.result[data-id-offre]").each((_, el) => {
    const li = $(el);
    const id = clean(li.attr("data-id-offre"));
    if (!id) return;
    const subtext = li.find("p.subtext").first();
    const location = clean(subtext.find("span").first().text());
    const employer = clean(
      subtext
        .clone()
        .children("span")
        .remove()
        .end()
        .text()
        .replace(/\s*-\s*$/, ""),
    );
    const contrat = li.find(".media-right p.contrat").first();
    const workTime = clean(contrat.find(".type-contrat").text());
    const contractType = clean(
      contrat.clone().children().remove().end().text(),
    );
    const alt = li.find(".media-left img").attr("alt") ?? "";
    const href = li.find("a.media").attr("href");
    offers.push({
      id,
      title: clean(li.find(".media-heading-title").first().text()),
      employer,
      location,
      contractType,
      workTime,
      descriptionSnippet: clean(li.find("p.description").first().text()),
      publishedText: clean(li.find("p.date").first().text()),
      source: clean(alt.replace(/^Origine de l'offre\s*:\s*/i, "")),
      url: href ? new URL(href, BASE_URL).href : detailUrl(id),
    });
  });
  return { totalResults, offers };
}

const PERIODS: Record<string, SalaryPeriod> = {
  horaire: "hour",
  journalier: "day",
  hebdomadaire: "week",
  mensuel: "month",
  annuel: "year",
};

/** "Annuel de 31000.0 Euros à 34000.0 Euros" → min, max, period. */
export function parseSalary(text: string | null): {
  min: number | null;
  max: number | null;
  period: SalaryPeriod | null;
} {
  const none = { min: null, max: null, period: null };
  if (!text) return none;
  const m =
    /^(\w+)\s+de\s+([\d.,\s]+)\s*Euros?(?:\s+à\s+([\d.,\s]+)\s*Euros?)?/i.exec(
      text,
    );
  if (!m) return none;
  const num = (s: string | undefined) => {
    if (!s) return null;
    const n = Number(s.replace(/\s/g, "").replace(",", "."));
    return Number.isFinite(n) ? n : null;
  };
  return {
    min: num(m[2]),
    max: num(m[3]),
    period: PERIODS[m[1]!.toLowerCase()] ?? null,
  };
}

const SALARY_RE =
  /Salaire\s*:\s*((?:Annuel|Mensuel|Horaire|Hebdomadaire|Journalier|Autre|Cachet)\b.*?)(?=\s+-\s|$)/i;

/** Parses an offer page; null when the page is not one. */
export function parseDetailPage(html: string): Detail | null {
  const $ = cheerio.load(html);
  if (!$("descriptif-offre, .sticky-title-container").length) return null;
  const meta = clean($('meta[name="description"]').attr("content"));
  const title = clean($(".sticky-title-container .title").first().text());
  const location = clean(
    $(".sticky-title-container .title-complementary .location").first().text(),
  );
  const published = meta
    ? /^Offre publiée\s+(.+?)\s+-\s/i.exec(meta)?.[1]
    : null;
  const parts = (meta ?? "").split(/\s+-\s+/);
  const contractType =
    parts.length > 1 && /^Offre publiée/i.test(parts[0]!)
      ? clean(parts[1])
      : null;
  const workingHours = meta
    ? (/\b(\d{1,2}H\d{0,2}\/semaine)/i.exec(meta)?.[1] ?? null)
    : null;
  const salary = meta ? clean(SALARY_RE.exec(meta)?.[1]) : null;
  const s = parseSalary(salary);
  let postalCode: string | null = null;
  const mappy = $('a[href*="mappy.com/plan#/"]').attr("href");
  if (mappy) {
    let place = mappy.split("plan#/")[1]?.split("#")[0] ?? "";
    try {
      place = decodeURIComponent(place);
    } catch {
      // Keep as is.
    }
    postalCode = /^(\d{5})\b/.exec(place)?.[1] ?? null;
  }
  const communeCode = /\bLieu:\s*'([0-9AB]{5})'/.exec(html)?.[1] ?? null;
  let sector: string | null = null;
  let occupation: string | null = null;
  const crumbs = $("ft-breadcrumb").attr("links");
  if (crumbs) {
    try {
      const links = (JSON.parse(crumbs) as { label?: string }[])
        .map((l) => clean(l.label))
        .filter((l): l is string => !!l);
      // Accueil, Emploi, <sector>, <occupation>, <place>, Détail de l'offre.
      if (links.length >= 6) {
        sector = links[2]!;
        occupation = links[3]!;
      }
    } catch {
      // No breadcrumb.
    }
  }
  return {
    title,
    location,
    postalCode,
    communeCode,
    contractType,
    workingHours,
    salary,
    salaryMin: s.min,
    salaryMax: s.max,
    salaryPeriod: s.period,
    publishedText: published ? `Publié ${published}` : null,
    sector,
    occupation,
  };
}

/** Calendar date (YYYY-MM-DD) in Paris. */
export function parisDate(now: Date): string {
  return now.toLocaleDateString("en-CA", { timeZone: "Europe/Paris" });
}

/**
 * "Publié il y a 3 jours" → date (YYYY-MM-DD, Paris time); null for
 * "il y a plus de 30 jours" or unknown text.
 */
export function publishedDate(text: string | null, now: Date): string | null {
  if (!text) return null;
  const t = text.toLowerCase();
  let days: number | null = null;
  if (/aujourd/.test(t)) days = 0;
  else if (/\bhier\b/.test(t)) days = 1;
  else if (!/plus de/.test(t)) {
    const m = /il y a\s+(\d+)\s+jours?/.exec(t);
    if (m) days = Number(m[1]);
  }
  if (days === null) return null;
  const [y, mo, d] = parisDate(now).split("-").map(Number);
  return new Date(Date.UTC(y!, mo! - 1, d! - days)).toISOString().slice(0, 10);
}

/** Department code from "75 - Paris 18e Arrondissement". */
export function departmentOf(location: string | null): string | null {
  return location
    ? (/^(\d{2,3}|2[AB])\s+-\s/.exec(location)?.[1] ?? null)
    : null;
}

const fold = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Whether `title` contains any of `terms` (case- and accent-insensitive). */
export function titleMatches(title: string | null, terms: string[]): boolean {
  if (!terms.length) return true;
  if (!title) return false;
  const t = fold(title);
  return terms.some((x) => t.includes(fold(x)));
}
