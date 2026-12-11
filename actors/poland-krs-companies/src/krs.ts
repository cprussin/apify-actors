export const API_BASE = "https://api-krs.ms.gov.pl";
/** Honest user agent naming this actor. */
export const USER_AGENT =
  "apify-actor poland-krs-companies (+https://github.com/cprussin/passive-income)";

/** P = entrepreneurs (companies), S = associations, foundations, SPZOZ. */
export type Register = "P" | "S";

export type FetchLike = (
  url: string,
  init: { headers: Record<string, string>; signal?: AbortSignal },
) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export class HttpError extends Error {
  constructor(
    readonly status: number,
    body: string,
    readonly url: string,
  ) {
    super(`HTTP ${status} from ${url}: ${body.slice(0, 300)}`);
  }
}

/** Zero-pad a KRS number to 10 digits; null when not a KRS number. */
export function padKrs(v: string | number): string | null {
  const s = String(v)
    .trim()
    .replace(/^KRS\s*/i, "");
  if (!/^\d{1,10}$/.test(s) || /^0+$/.test(s)) return null;
  return s.padStart(10, "0");
}

export const odpisUrl = (krs: string, register: Register): string =>
  `${API_BASE}/api/krs/OdpisAktualny/${krs}?rejestr=${register}&format=json`;

/** Daily bulletin, or the hourly one when an hour window is given. */
export function biuletynUrl(
  date: string,
  hours?: { from: number; to: number },
): string {
  return hours
    ? `${API_BASE}/api/Krs/BiuletynGodzinowy/${date}?godzinaOd=${hours.from}&godzinaDo=${hours.to}`
    : `${API_BASE}/api/Krs/Biuletyn/${date}`;
}

// ---- Raw API shapes (only what is read) ----

interface Person {
  nazwisko?: {
    nazwiskoICzlon?: string | null;
    nazwiskoCzlonDrugi?: string | null;
  };
  imiona?: { imie?: string | null; imieDrugie?: string | null };
  nazwa?: string | null;
  funkcjaWOrganie?: string | null;
  czyZawieszona?: boolean | null;
  rodzajProkury?: string | null;
}

interface Pkd {
  opis?: string | null;
  kodDzial?: string | null;
  kodKlasa?: string | null;
  kodPodklasa?: string | null;
}

interface Place {
  kraj?: string | null;
  wojewodztwo?: string | null;
  powiat?: string | null;
  gmina?: string | null;
  miejscowosc?: string | null;
}

interface Address {
  ulica?: string | null;
  nrDomu?: string | null;
  nrLokalu?: string | null;
  miejscowosc?: string | null;
  kodPocztowy?: string | null;
  poczta?: string | null;
  kraj?: string | null;
}

interface Filing {
  dataZlozenia?: string | null;
  zaOkresOdDo?: string | null;
}

export interface Odpis {
  odpis: {
    naglowekA?: {
      rejestr?: string | null;
      numerKRS?: string | null;
      stanZDnia?: string | null;
      dataRejestracjiWKRS?: string | null;
      numerOstatniegoWpisu?: number | null;
      dataOstatniegoWpisu?: string | null;
      sygnaturaAktSprawyDotyczacejOstatniegoWpisu?: string | null;
      oznaczenieSaduDokonujacegoOstatniegoWpisu?: string | null;
    };
    dane?: {
      dzial1?: {
        danePodmiotu?: {
          formaPrawna?: string | null;
          identyfikatory?: { regon?: string | null; nip?: string | null };
          nazwa?: string | null;
          czyPosiadaStatusOPP?: boolean | null;
        };
        siedzibaIAdres?: {
          siedziba?: Place;
          adres?: Address;
          adresPocztyElektronicznej?: string | null;
          adresStronyInternetowej?: string | null;
          adresDoDoreczenElektronicznychWpisanyDoBAE?: string | null;
        };
        kapital?: {
          wysokoscKapitaluZakladowego?: {
            wartosc?: string | null;
            waluta?: string | null;
          };
        };
      };
      dzial2?: {
        reprezentacja?: {
          nazwaOrganu?: string | null;
          sposobReprezentacji?: string | null;
          sklad?: Person[] | null;
        };
        /** Head of a public health unit / research institute (register S). */
        reprezentacjaIBIGBPPSPZOZ?: Person & { nazwaOrganu?: string | null };
        organNadzoru?: { nazwa?: string | null; sklad?: Person[] | null }[];
        prokurenci?: Person[] | null;
      };
      dzial3?: {
        przedmiotDzialalnosci?: {
          przedmiotPrzewazajacejDzialalnosci?: Pkd[] | null;
          przedmiotPozostalejDzialalnosci?: Pkd[] | null;
        };
        celDzialaniaOrganizacji?: { celDzialania?: string | null };
        wzmiankiOZlozonychDokumentach?: Record<string, Filing[] | null>;
        sprawozdaniaGrupyKapitalowej?: Record<string, Filing[] | null>;
      };
      dzial6?: Record<string, unknown>;
    };
  };
}

// ---- Output record ----

export interface PkdCode {
  code: string;
  description: string | null;
}

export interface Officer {
  /** As published: the register masks names (e.g. "J**** K********"). */
  name: string | null;
  function: string | null;
  suspended: boolean | null;
}

export interface FiledDocument {
  type: string;
  consolidated: boolean;
  filedOn: string | null;
  period: string | null;
}

export interface CompanyRecord {
  krs: string;
  register: Register;
  name: string | null;
  legalForm: string | null;
  nip: string | null;
  regon: string | null;
  registrationDate: string | null;
  voivodeship: string | null;
  county: string | null;
  municipality: string | null;
  city: string | null;
  street: string | null;
  buildingNumber: string | null;
  unitNumber: string | null;
  postalCode: string | null;
  postOffice: string | null;
  country: string | null;
  address: string | null;
  email: string | null;
  www: string | null;
  eDeliveryAddress: string | null;
  shareCapital: number | null;
  shareCapitalCurrency: string | null;
  mainPkd: string | null;
  mainPkdDescription: string | null;
  otherPkd: PkdCode[];
  pkdCodes: string[];
  organisationPurpose: string | null;
  publicBenefitOrganisation: boolean | null;
  representationBody: string | null;
  representationRules: string | null;
  boardMembers: Officer[];
  supervisoryBoard: Officer[];
  proxies: Officer[];
  filedDocuments: FiledDocument[];
  latestFinancialStatementFiledOn: string | null;
  latestFinancialStatementPeriod: string | null;
  section6Entries: string[];
  lastEntryNumber: number | null;
  lastEntryDate: string | null;
  lastEntryCaseNumber: string | null;
  lastEntryCourt: string | null;
  stateAsOf: string | null;
  bulletinDates: string[];
  sourceUrl: string;
  scrapedAt: string;
}

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim() : null;

/**
 * Free text with PESEL numbers (11-digit national IDs, sometimes written
 * into representation or proxy text) redacted.
 */
export function text(v: unknown): string | null {
  const s = str(v);
  return (
    s &&
    s.replace(/(?<!\d)\d{11}(?!\d)/g, (m) =>
      isPesel(m) ? "[PESEL REDACTED]" : m,
    )
  );
}

/** PESEL checksum (weights 1,3,7,9,...). */
export function isPesel(v: string): boolean {
  if (!/^\d{11}$/.test(v)) return false;
  const w = [1, 3, 7, 9, 1, 3, 7, 9, 1, 3];
  const sum = w.reduce((a, x, i) => a + x * Number(v[i]), 0);
  return (10 - (sum % 10)) % 10 === Number(v[10]);
}

/** DD.MM.YYYY -> YYYY-MM-DD (other values: null). */
export function isoDate(v: unknown): string | null {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(str(v) ?? "");
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

/** "10150715600,00" -> 10150715600. */
export function parseAmount(v: unknown): number | null {
  const s = str(v)?.replace(/\s/g, "").replace(",", ".");
  if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}

/** PKD 2007/2025 code, e.g. "70.10.Z". */
export function pkdCode(p: Pkd): string | null {
  const dz = str(p.kodDzial);
  if (!dz) return null;
  const kl = str(p.kodKlasa);
  const pk = str(p.kodPodklasa);
  return [dz, kl, kl && pk].filter(Boolean).join(".");
}

const pkdList = (v: Pkd[] | null | undefined): PkdCode[] =>
  (v ?? []).flatMap((p) => {
    const code = pkdCode(p);
    return code ? [{ code, description: str(p.opis) }] : [];
  });

function personName(p: Person): string | null {
  const parts = [
    p.imiona?.imie,
    p.imiona?.imieDrugie,
    p.nazwisko?.nazwiskoICzlon,
    p.nazwisko?.nazwiskoCzlonDrugi,
  ]
    .map(str)
    .filter(Boolean);
  return parts.length ? parts.join(" ") : str(p.nazwa);
}

/** Identifiers (PESEL, birth dates) are never copied. */
const officer = (p: Person, fn?: string | null): Officer => ({
  name: personName(p),
  function: text(p.funkcjaWOrganie) ?? text(p.rodzajProkury) ?? text(fn),
  suspended: typeof p.czyZawieszona === "boolean" ? p.czyZawieszona : null,
});

const FILING_TYPES: [RegExp, string][] = [
  [/OpiniiBieglegoRewidenta|SprawozdaniaZBadania/, "auditorReport"],
  [/Uchwaly|Postanowienia/, "approvalResolution"],
  [/SprawozdaniaZDzialalnosci/, "managementReport"],
  [/SprawozdaniaFinansowego/, "annualFinancialStatement"],
];

function filingType(key: string): string {
  for (const [re, t] of FILING_TYPES) if (re.test(key)) return t;
  return key.replace(/^wzmiankaOZlozeniu/, "");
}

function filings(
  groups: Record<string, Filing[] | null> | undefined,
  consolidated: boolean,
): FiledDocument[] {
  return Object.entries(groups ?? {}).flatMap(([key, list]) =>
    Array.isArray(list)
      ? list.map((f) => ({
          type: filingType(key),
          consolidated,
          filedOn: isoDate(f?.dataZlozenia),
          period: str(f?.zaOkresOdDo),
        }))
      : [],
  );
}

function formatAddress(a: Address): string | null {
  const street = [str(a.ulica), str(a.nrDomu)].filter(Boolean).join(" ");
  const line1 = str(a.nrLokalu) ? `${street}/${str(a.nrLokalu)}` : street;
  const line2 = [str(a.kodPocztowy), str(a.miejscowosc)]
    .filter(Boolean)
    .join(" ");
  const out = [line1, line2, str(a.kraj)].filter(Boolean).join(", ");
  return out || null;
}

/** Flatten an OdpisAktualny response into an output record. */
export function toRecord(
  doc: Odpis,
  opts: {
    krs: string;
    register: Register;
    sourceUrl: string;
    scrapedAt: string;
    bulletinDates?: string[];
  },
): CompanyRecord {
  const h = doc.odpis?.naglowekA ?? {};
  const d = doc.odpis?.dane ?? {};
  const d1 = d.dzial1 ?? {};
  const d2 = d.dzial2 ?? {};
  const d3 = d.dzial3 ?? {};
  const dp = d1.danePodmiotu ?? {};
  const seat = d1.siedzibaIAdres?.siedziba ?? {};
  const addr = d1.siedzibaIAdres?.adres ?? {};
  const cap = d1.kapital?.wysokoscKapitaluZakladowego;
  const main = pkdList(
    d3.przedmiotDzialalnosci?.przedmiotPrzewazajacejDzialalnosci,
  )[0];
  const other = pkdList(
    d3.przedmiotDzialalnosci?.przedmiotPozostalejDzialalnosci,
  );
  const head = d2.reprezentacjaIBIGBPPSPZOZ;
  const board = d2.reprezentacja?.sklad
    ? d2.reprezentacja.sklad.map((p) => officer(p))
    : head
      ? [officer(head, head.nazwaOrganu)]
      : [];
  const docs = [
    ...filings(d3.wzmiankiOZlozonychDokumentach, false),
    ...filings(d3.sprawozdaniaGrupyKapitalowej, true),
  ];
  const latest = docs
    .filter((f) => f.type === "annualFinancialStatement" && !f.consolidated)
    .at(-1);
  const register: Register =
    h.rejestr === "RejS" ? "S" : h.rejestr === "RejP" ? "P" : opts.register;
  return {
    krs: str(h.numerKRS) ?? opts.krs,
    register,
    name: str(dp.nazwa),
    legalForm: str(dp.formaPrawna),
    nip: str(dp.identyfikatory?.nip),
    regon: str(dp.identyfikatory?.regon),
    registrationDate: isoDate(h.dataRejestracjiWKRS),
    voivodeship: str(seat.wojewodztwo),
    county: str(seat.powiat),
    municipality: str(seat.gmina),
    city: str(seat.miejscowosc) ?? str(addr.miejscowosc),
    street: str(addr.ulica),
    buildingNumber: str(addr.nrDomu),
    unitNumber: str(addr.nrLokalu),
    postalCode: str(addr.kodPocztowy),
    postOffice: str(addr.poczta),
    country: str(addr.kraj) ?? str(seat.kraj),
    address: formatAddress(addr),
    email: str(d1.siedzibaIAdres?.adresPocztyElektronicznej),
    www: str(d1.siedzibaIAdres?.adresStronyInternetowej),
    eDeliveryAddress: str(
      d1.siedzibaIAdres?.adresDoDoreczenElektronicznychWpisanyDoBAE,
    ),
    shareCapital: parseAmount(cap?.wartosc),
    shareCapitalCurrency: str(cap?.waluta),
    mainPkd: main?.code ?? null,
    mainPkdDescription: main?.description ?? null,
    otherPkd: other,
    pkdCodes: [...(main ? [main] : []), ...other].map((p) => p.code),
    organisationPurpose: text(d3.celDzialaniaOrganizacji?.celDzialania),
    publicBenefitOrganisation:
      typeof dp.czyPosiadaStatusOPP === "boolean"
        ? dp.czyPosiadaStatusOPP
        : null,
    representationBody: str(d2.reprezentacja?.nazwaOrganu ?? head?.nazwaOrganu),
    representationRules: text(d2.reprezentacja?.sposobReprezentacji),
    boardMembers: board,
    supervisoryBoard: (d2.organNadzoru ?? []).flatMap((o) =>
      (o.sklad ?? []).map((p) => officer(p, o.nazwa)),
    ),
    proxies: (d2.prokurenci ?? []).map((p) => officer(p)),
    filedDocuments: docs,
    latestFinancialStatementFiledOn: latest?.filedOn ?? null,
    latestFinancialStatementPeriod: latest?.period ?? null,
    section6Entries: Object.keys(d.dzial6 ?? {}),
    lastEntryNumber:
      typeof h.numerOstatniegoWpisu === "number"
        ? h.numerOstatniegoWpisu
        : null,
    lastEntryDate: isoDate(h.dataOstatniegoWpisu),
    lastEntryCaseNumber: str(h.sygnaturaAktSprawyDotyczacejOstatniegoWpisu),
    lastEntryCourt: str(h.oznaczenieSaduDokonujacegoOstatniegoWpisu),
    stateAsOf: isoDate(h.stanZDnia),
    bulletinDates: opts.bulletinDates ?? [],
    sourceUrl: opts.sourceUrl,
    scrapedAt: opts.scrapedAt,
  };
}

export interface ClientOptions {
  fetch?: FetchLike;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  log?: (msg: string) => void;
}

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

export interface Found {
  krs: string;
  register: Register;
  url: string;
  doc: Odpis;
}

/** KRS API client: plain GET, retries with backoff on 429/5xx, 404 = null. */
export class KrsClient {
  private readonly fetch: FetchLike;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly timeoutMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly log: (msg: string) => void;
  requests = 0;

  constructor(opts: ClientOptions = {}) {
    this.fetch = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.maxRetries = opts.maxRetries ?? 5;
    this.baseDelayMs = opts.baseDelayMs ?? 1000;
    this.maxDelayMs = opts.maxDelayMs ?? 60_000;
    this.timeoutMs = opts.timeoutMs ?? 60_000;
    this.sleep =
      opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.log = opts.log ?? (() => {});
  }

  /** Body, or null on 404. */
  async get(url: string): Promise<string | null> {
    let attempt = 0;
    for (;;) {
      this.requests += 1;
      let retryAfterMs: number | undefined;
      let error: Error;
      try {
        const res = await this.fetch(url, {
          headers: { accept: "application/json", "user-agent": USER_AGENT },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        const body = await res.text();
        if (res.ok) return body;
        if (res.status === 404) return null;
        error = new HttpError(res.status, body, url);
        if (!RETRYABLE.has(res.status)) throw error;
        const ra = Number(res.headers.get("retry-after"));
        if (ra > 0) retryAfterMs = ra * 1000;
      } catch (e) {
        if (e instanceof HttpError && !RETRYABLE.has(e.status)) throw e;
        error = e instanceof Error ? e : new Error(String(e));
      }
      if (attempt >= this.maxRetries) throw error;
      const backoff =
        this.baseDelayMs * 2 ** attempt * (0.75 + Math.random() * 0.5);
      const delay = Math.min(this.maxDelayMs, retryAfterMs ?? backoff);
      attempt += 1;
      this.log(
        `Request failed (${error.message.slice(0, 120)}); retry ${attempt}/${this.maxRetries} in ${Math.round(delay)}ms`,
      );
      await this.sleep(delay);
    }
  }

  /** Current extract, trying each register in order; null if in none. */
  async company(krs: string, registers: Register[]): Promise<Found | null> {
    for (const register of registers) {
      const url = odpisUrl(krs, register);
      const body = await this.get(url);
      if (body === null) continue;
      const doc = JSON.parse(body) as Odpis;
      if (!doc?.odpis) {
        throw new Error(`Unexpected KRS response: ${body.slice(0, 200)}`);
      }
      return { krs, register, url, doc };
    }
    return null;
  }

  /** Padded, deduplicated KRS numbers changed on a day. */
  async bulletin(
    date: string,
    hours?: { from: number; to: number },
  ): Promise<string[]> {
    const url = biuletynUrl(date, hours);
    const body = await this.get(url);
    if (body === null) return [];
    const list = JSON.parse(body) as unknown;
    if (!Array.isArray(list)) {
      throw new Error(`Unexpected Biuletyn response: ${body.slice(0, 200)}`);
    }
    const out = new Set<string>();
    for (const v of list) {
      const k =
        typeof v === "string" || typeof v === "number" ? padKrs(v) : null;
      if (k) out.add(k);
    }
    return [...out];
  }
}
