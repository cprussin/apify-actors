import {
  codeOf,
  EDUCATION,
  EMPLOYMENT_TYPES,
  REGIONS,
  SHIFTS,
  WORKPLACE_TYPES,
  type Lookups,
} from "./codebooks.js";

/**
 * Nightly vacancy export. The gzip copy (~18 MB) holds the same JSON as
 * volna-mista.json (~185 MB); the server does not compress the plain file.
 */
export const FEED_URL =
  "https://data.mpsv.cz/od/soubory/volna-mista/volna-mista.json.gz";
/** Honest user agent naming this actor. */
export const USER_AGENT =
  "apify-actor czech-up-vacancies (+https://github.com/cprussin/passive-income)";

type Ref = { id?: string | null } | null | undefined;

interface ApiAddress {
  cisloDomovni?: number | string | null;
  cisloOrientacni?: string | null;
  psc?: string | null;
  kraj?: Ref;
  okres?: Ref;
  obec?: Ref;
  ulice?: { nazev?: string | null } | null;
  dodatekAdresy?: string | null;
}

/** One `polozky[]` item of volna-mista.json (fields used here). */
export interface ApiVacancy {
  portalId?: number | null;
  id?: string | null;
  referencniCislo?: string | null;
  azylant?: boolean | null;
  cizinecMimoEu?: boolean | null;
  datumVlozeni?: string | null;
  datumZmeny?: string | null;
  mesicniMzdaOd?: number | null;
  mesicniMzdaDo?: number | null;
  modraKarta?: boolean | null;
  zamestnaneckaKarta?: boolean | null;
  pocetHodinTydne?: number | null;
  pocetMist?: number | null;
  pozadovanaProfese?: { cs?: string | null } | null;
  statniSpravaSamosprava?: boolean | null;
  terminZahajeniPracovnihoPomeru?: string | null;
  terminUkonceniPracovnihoPomeru?: string | null;
  souhlasAgenturyAgentura?: boolean | null;
  souhlasAgenturyUzivatel?: boolean | null;
  urlAdresa?: string | null;
  expirace?: string | null;
  minPozadovaneVzdelani?: Ref;
  smennost?: Ref;
  typMzdy?: Ref;
  mistoVykonuPrace?: {
    typMistaVykonuPrace?: Ref;
    obec?: Ref;
    okresy?: Ref[] | null;
    adresaText?: string | null;
    pracoviste?: { nazev?: string | null; adresa?: ApiAddress | null }[] | null;
  } | null;
  zamestnavatel?: { ico?: string | null; nazev?: string | null } | null;
  profeseCzIsco?: Ref;
  pracovnePravniVztahy?: Ref[] | null;
}

export interface VacancyRecord {
  id: string | null;
  referenceNumber: string | null;
  title: string | null;
  iscoCode: string | null;
  iscoName: string | null;
  salaryFrom: number | null;
  salaryTo: number | null;
  salaryUnit: "month" | "hour" | null;
  salaryCurrency: string;
  positions: number | null;
  hoursPerWeek: number | null;
  shifts: string | null;
  employmentTypes: string[];
  minEducation: string | null;
  startDate: string | null;
  endDate: string | null;
  employerName: string | null;
  employerIco: string | null;
  employerWebsite: string | null;
  workplaceName: string | null;
  workplaceType: string | null;
  street: string | null;
  postcode: string | null;
  municipality: string | null;
  municipalityCode: string | null;
  district: string | null;
  districts: string[];
  region: string | null;
  regionCode: string | null;
  regionNuts3: string | null;
  addressText: string | null;
  foreignersNonEuAllowed: boolean | null;
  blueCard: boolean | null;
  employeeCard: boolean | null;
  asylumHoldersSuitable: boolean | null;
  isAgency: boolean | null;
  publicSector: boolean | null;
  insertedAt: string | null;
  changedAt: string | null;
  expiresAt: string | null;
  scrapedAt: string;
}

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim()
    ? v.trim()
    : typeof v === "number"
      ? String(v)
      : null;
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const bool = (v: unknown): boolean | null =>
  typeof v === "boolean" ? v : null;
const dateOnly = (v: unknown): string | null => str(v)?.slice(0, 10) ?? null;

/** Normalize the employer's website; drops bare schemes like "https://". */
export function website(v: unknown): string | null {
  const s = str(v)?.replace(/\s+/g, "");
  if (!s) return null;
  const url = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(url);
    return u.hostname.includes(".") ? u.href : null;
  } catch {
    return null;
  }
}

/** Workplace region code(s): workplace address, else municipality, else districts. */
export function regionCodes(v: ApiVacancy, l: Lookups): string[] {
  const m = v.mistoVykonuPrace;
  const adr = m?.pracoviste?.[0]?.adresa;
  const direct = codeOf(adr?.kraj?.id);
  if (direct) return [direct];
  const obec = codeOf(adr?.obec?.id ?? m?.obec?.id);
  const okres = obec ? l.municipalities.get(obec)?.[1] : null;
  const viaObec = okres ? l.districts.get(okres)?.[1] : null;
  if (viaObec) return [viaObec];
  const out = new Set<string>();
  for (const o of m?.okresy ?? []) {
    const k = l.districts.get(codeOf(o?.id) ?? "")?.[1];
    if (k) out.add(k);
  }
  return [...out];
}

export function toRecord(
  v: ApiVacancy,
  l: Lookups,
  scrapedAt: string,
): VacancyRecord {
  const m = v.mistoVykonuPrace;
  const wp = m?.pracoviste?.[0];
  const adr = wp?.adresa;
  const munCode = codeOf(adr?.obec?.id ?? m?.obec?.id);
  const mun = munCode ? l.municipalities.get(munCode) : undefined;
  const okresCode = codeOf(adr?.okres?.id) ?? mun?.[1] ?? null;
  const okres = okresCode ? l.districts.get(okresCode) : undefined;
  const regions = regionCodes(v, l);
  const reg = regions.length === 1 ? regions[0]! : null;
  const isco = codeOf(v.profeseCzIsco?.id);
  const unit = codeOf(v.typMzdy?.id);
  const ulice = str(adr?.ulice?.nazev);
  const number = [str(adr?.cisloDomovni), str(adr?.cisloOrientacni)]
    .filter(Boolean)
    .join("/");
  const shift = codeOf(v.smennost?.id);
  const edu = codeOf(v.minPozadovaneVzdelani?.id);
  const wpType = codeOf(m?.typMistaVykonuPrace?.id);
  const agency =
    v.souhlasAgenturyAgentura == null && v.souhlasAgenturyUzivatel == null
      ? null
      : Boolean(v.souhlasAgenturyAgentura || v.souhlasAgenturyUzivatel);
  return {
    id: str(v.portalId) ?? codeOf(v.id),
    referenceNumber: str(v.referencniCislo),
    title: str(v.pozadovanaProfese?.cs),
    iscoCode: isco,
    iscoName: isco ? (l.isco.get(isco) ?? null) : null,
    salaryFrom: num(v.mesicniMzdaOd),
    salaryTo: num(v.mesicniMzdaDo),
    salaryUnit: unit === "hod" ? "hour" : unit === "mesic" ? "month" : null,
    salaryCurrency: "CZK",
    positions: num(v.pocetMist),
    hoursPerWeek: num(v.pocetHodinTydne),
    shifts: shift ? (SHIFTS[shift] ?? shift) : null,
    employmentTypes: (v.pracovnePravniVztahy ?? [])
      .map((r) => codeOf(r?.id))
      .filter((c): c is string => !!c)
      .map((c) => EMPLOYMENT_TYPES[c] ?? c),
    minEducation: edu ? (EDUCATION[edu] ?? edu) : null,
    startDate: dateOnly(v.terminZahajeniPracovnihoPomeru),
    endDate: dateOnly(v.terminUkonceniPracovnihoPomeru),
    employerName: str(v.zamestnavatel?.nazev),
    employerIco: str(v.zamestnavatel?.ico),
    employerWebsite: website(v.urlAdresa),
    workplaceName: str(wp?.nazev),
    workplaceType: wpType ? (WORKPLACE_TYPES[wpType] ?? wpType) : null,
    street: ulice ? (number ? `${ulice} ${number}` : ulice) : null,
    postcode: str(adr?.psc),
    municipality: mun?.[0] ?? null,
    municipalityCode: munCode,
    district: okres?.[0] ?? null,
    districts: (m?.okresy ?? [])
      .map((o) => l.districts.get(codeOf(o?.id) ?? "")?.[0])
      .filter((n): n is string => !!n),
    region: reg ? (REGIONS[reg]?.[0] ?? null) : null,
    regionCode: reg,
    regionNuts3: reg ? (REGIONS[reg]?.[1] ?? null) : null,
    addressText: str(m?.adresaText),
    foreignersNonEuAllowed: bool(v.cizinecMimoEu),
    blueCard: bool(v.modraKarta),
    employeeCard: bool(v.zamestnaneckaKarta),
    asylumHoldersSuitable: bool(v.azylant),
    isAgency: agency,
    publicSector: bool(v.statniSpravaSamosprava),
    insertedAt: dateOnly(v.datumVlozeni),
    changedAt: str(v.datumZmeny),
    expiresAt: dateOnly(v.expirace),
    scrapedAt,
  };
}

/**
 * Splits a streamed `{"polozky": [ {...}, {...} ]}` document into the JSON
 * text of each item, so only one item is held in memory at a time.
 */
export class ItemSplitter {
  private depth = 0;
  private inString = false;
  private escaped = false;
  private capturing = false;
  private buf = "";

  push(chunk: string): string[] {
    const out: string[] = [];
    let start = this.capturing ? 0 : -1;
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk.charCodeAt(i);
      if (this.inString) {
        if (this.escaped) this.escaped = false;
        else if (c === 92) this.escaped = true;
        else if (c === 34) this.inString = false;
        continue;
      }
      if (c === 34) this.inString = true;
      else if (c === 123 || c === 91) {
        this.depth++;
        if (this.depth === 3 && c === 123) {
          this.capturing = true;
          start = i;
        }
      } else if (c === 125 || c === 93) {
        if (this.depth === 3 && this.capturing) {
          out.push(this.buf + chunk.slice(start, i + 1));
          this.buf = "";
          this.capturing = false;
          start = -1;
        }
        this.depth--;
      }
    }
    if (this.capturing) this.buf += chunk.slice(start);
    return out;
  }
}
