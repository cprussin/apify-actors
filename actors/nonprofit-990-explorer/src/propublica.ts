/**
 * ProPublica Nonprofit Explorer API v2 (https://projects.propublica.org/nonprofits/api).
 * Only the documented `/nonprofits/api/v2/` JSON endpoints are fetched.
 */
export const API_BASE = "https://projects.propublica.org/nonprofits/api/v2";
export const PER_PAGE = 25;
export const DEFAULT_USER_AGENT =
  "nonprofit-990-explorer/0.1 (Apify actor; +https://apify.com/cprussin/nonprofit-990-explorer)";
/** No published limit; stay polite. */
export const MIN_INTERVAL_MS = 250;

/** Major NTEE groups as used by the API's `ntee[id]` filter. */
export const NTEE_GROUPS: Record<string, string> = {
  "1": "Arts, Culture & Humanities",
  "2": "Education",
  "3": "Environment and Animals",
  "4": "Health",
  "5": "Human Services",
  "6": "International, Foreign Affairs",
  "7": "Public, Societal Benefit",
  "8": "Religion Related",
  "9": "Mutual/Membership Benefit",
  "10": "Unknown, Unclassified",
};

/** NTEE major group letter to name. */
export const NTEE_LETTERS: Record<string, string> = {
  A: "Arts, Culture & Humanities",
  B: "Education",
  C: "Environment",
  D: "Animal-Related",
  E: "Health Care",
  F: "Mental Health & Crisis Intervention",
  G: "Voluntary Health Associations & Medical Disciplines",
  H: "Medical Research",
  I: "Crime & Legal-Related",
  J: "Employment",
  K: "Food, Agriculture & Nutrition",
  L: "Housing & Shelter",
  M: "Public Safety, Disaster Preparedness & Relief",
  N: "Recreation & Sports",
  O: "Youth Development",
  P: "Human Services",
  Q: "International, Foreign Affairs & National Security",
  R: "Civil Rights, Social Action & Advocacy",
  S: "Community Improvement & Capacity Building",
  T: "Philanthropy, Voluntarism & Grantmaking Foundations",
  U: "Science & Technology",
  V: "Social Science",
  W: "Public & Societal Benefit",
  X: "Religion-Related",
  Y: "Mutual & Membership Benefit",
  Z: "Unknown",
};

const FORM_TYPES: Record<number, string> = { 0: "990", 1: "990EZ", 2: "990PF" };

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
    super(`HTTP ${status} from ${url}: ${body.slice(0, 200)}`);
  }
}

export interface SearchOrg {
  ein: number;
  strein?: string;
  name?: string;
  sub_name?: string;
  city?: string;
  state?: string;
  ntee_code?: string | null;
  subseccd?: number | null;
}

export interface SearchResponse {
  total_results?: number;
  num_pages?: number;
  cur_page?: number;
  organizations?: SearchOrg[];
}

export interface ApiOrganization {
  ein: number;
  name?: string;
  careofname?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  zipcode?: string | null;
  subsection_code?: number | null;
  ruling_date?: string | null;
  deductibility_code?: number | null;
  foundation_code?: number | null;
  tax_period?: string | null;
  asset_amount?: number | null;
  income_amount?: number | null;
  revenue_amount?: number | null;
  ntee_code?: string | null;
  updated_at?: string | null;
}

export type ApiFiling = Record<string, unknown> & {
  tax_prd?: number;
  tax_prd_yr?: number;
  formtype?: number;
  formtype_str?: string;
  pdf_url?: string | null;
};

export interface OrganizationResponse {
  organization?: ApiOrganization;
  filings_with_data?: ApiFiling[];
  filings_without_data?: ApiFiling[];
}

export interface SearchParams {
  query: string;
  state?: string;
  nteeGroup?: string;
  subsection?: number;
  /** 0-based page. */
  page: number;
}

export function searchUrl(p: SearchParams): string {
  const q = new URLSearchParams();
  if (p.query) q.set("q", p.query);
  if (p.state) q.set("state[id]", p.state);
  if (p.nteeGroup) q.set("ntee[id]", p.nteeGroup);
  if (p.subsection !== undefined) q.set("c_code[id]", String(p.subsection));
  if (p.page) q.set("page", String(p.page));
  return `${API_BASE}/search.json?${q}`;
}

export const organizationUrl = (ein: string): string =>
  `${API_BASE}/organizations/${ein}.json`;

export interface Filing {
  taxYear: number | null;
  /** Tax period end, YYYY-MM. */
  taxPeriod: string | null;
  formType: string | null;
  totalRevenue: number | null;
  totalExpenses: number | null;
  totalAssets: number | null;
  totalLiabilities: number | null;
  netAssets: number | null;
  contributions: number | null;
  programServiceRevenue: number | null;
  investmentIncome: number | null;
  officerCompensation: number | null;
  otherSalaries: number | null;
  fundraisingExpenses: number | null;
  pdfUrl: string | null;
}

export interface NonprofitRecord {
  ein: string;
  einFormatted: string;
  name: string | null;
  careOfName: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  nteeCode: string | null;
  nteeCategory: string | null;
  subsectionCode: number | null;
  /** e.g. "501(c)(3)". */
  taxExemptStatus: string | null;
  deductibleDonations: boolean | null;
  rulingDate: string | null;
  /** From the IRS Business Master File (most recent return). */
  revenueAmount: number | null;
  incomeAmount: number | null;
  assetAmount: number | null;
  latestFiling: Filing | null;
  filings: Filing[];
  /** Years with a filing PDF but no extracted financials. */
  otherFilingYears: number[];
  profileUrl: string;
  dataUpdatedAt: string | null;
}

export const padEin = (ein: string | number): string =>
  String(ein).replace(/\D/g, "").padStart(9, "0");

export const formatEin = (ein: string): string =>
  `${ein.slice(0, 2)}-${ein.slice(2)}`;

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

const first = (f: ApiFiling, ...keys: string[]): number | null => {
  for (const k of keys) {
    const n = num(f[k]);
    if (n !== null) return n;
  }
  return null;
};

export function toFiling(f: ApiFiling): Filing {
  const prd = f.tax_prd ? String(f.tax_prd) : null;
  const assets = first(f, "totassetsend", "fairmrktvalamt");
  const liabilities = first(f, "totliabend");
  return {
    taxYear: num(f.tax_prd_yr),
    taxPeriod:
      prd && /^\d{6}$/.test(prd) ? `${prd.slice(0, 4)}-${prd.slice(4)}` : null,
    formType:
      f.formtype_str ??
      (typeof f.formtype === "number"
        ? (FORM_TYPES[f.formtype] ?? null)
        : null),
    totalRevenue: first(f, "totrevenue", "totrcptperbks"),
    totalExpenses: first(f, "totfuncexpns", "totexpnspbks"),
    totalAssets: assets,
    totalLiabilities: liabilities,
    netAssets:
      first(f, "totnetassetend", "tfundnworth") ??
      (assets !== null && liabilities !== null ? assets - liabilities : null),
    contributions: first(f, "totcntrbgfts", "grscontrgifts"),
    programServiceRevenue: first(f, "totprgmrevnue"),
    investmentIncome: first(f, "invstmntinc", "netinvstinc"),
    officerCompensation: first(f, "compnsatncurrofcr", "compofficers"),
    otherSalaries: first(f, "othrsalwages"),
    fundraisingExpenses: first(f, "profndraising"),
    pdfUrl: typeof f.pdf_url === "string" ? f.pdf_url : null,
  };
}

const nteeCategory = (code: string | null | undefined): string | null =>
  code ? (NTEE_LETTERS[code[0]!.toUpperCase()] ?? null) : null;

const taxExemptStatus = (code: number | null | undefined): string | null =>
  code === null || code === undefined
    ? null
    : code === 92
      ? "4947(a)(1)"
      : `501(c)(${code})`;

/** Organization detail response → record (filings newest first). */
export function toRecord(
  res: OrganizationResponse,
  maxFilings: number,
): NonprofitRecord {
  const o = res.organization;
  if (!o?.ein) throw new Error("Organization not found in API response.");
  const ein = padEin(o.ein);
  const filings = (res.filings_with_data ?? [])
    .map(toFiling)
    .sort((a, b) => (b.taxPeriod ?? "").localeCompare(a.taxPeriod ?? ""));
  const withData = new Set(filings.map((f) => f.taxYear));
  const otherFilingYears = [
    ...new Set(
      (res.filings_without_data ?? [])
        .map((f) => num(f.tax_prd_yr))
        .filter((y): y is number => y !== null && !withData.has(y)),
    ),
  ].sort((a, b) => b - a);
  const subsection = num(o.subsection_code);
  return {
    ein,
    einFormatted: formatEin(ein),
    name: o.name ?? null,
    careOfName: o.careofname ?? null,
    address: o.address ?? null,
    city: o.city ?? null,
    state: o.state ?? null,
    zip: o.zipcode ?? null,
    nteeCode: o.ntee_code ?? null,
    nteeCategory: nteeCategory(o.ntee_code),
    subsectionCode: subsection,
    taxExemptStatus: taxExemptStatus(subsection),
    deductibleDonations:
      typeof o.deductibility_code === "number"
        ? o.deductibility_code === 1
        : null,
    rulingDate: o.ruling_date ?? null,
    revenueAmount: num(o.revenue_amount),
    incomeAmount: num(o.income_amount),
    assetAmount: num(o.asset_amount),
    latestFiling: filings[0] ?? null,
    filings: filings.slice(0, maxFilings),
    otherFilingYears,
    profileUrl: `https://projects.propublica.org/nonprofits/organizations/${Number(ein)}`,
    dataUpdatedAt: o.updated_at ?? null,
  };
}

/** Search hit → basic record (no financials) for `includeFinancials: false`. */
export function searchRecord(o: SearchOrg): NonprofitRecord {
  const ein = padEin(o.ein);
  const subsection = num(o.subseccd);
  return {
    ein,
    einFormatted: formatEin(ein),
    name: o.name ?? null,
    careOfName: null,
    address: null,
    city: o.city ?? null,
    state: o.state ?? null,
    zip: null,
    nteeCode: o.ntee_code ?? null,
    nteeCategory: nteeCategory(o.ntee_code),
    subsectionCode: subsection,
    taxExemptStatus: taxExemptStatus(subsection),
    deductibleDonations: null,
    rulingDate: null,
    revenueAmount: null,
    incomeAmount: null,
    assetAmount: null,
    latestFiling: null,
    filings: [],
    otherFilingYears: [],
    profileUrl: `https://projects.propublica.org/nonprofits/organizations/${Number(ein)}`,
    dataUpdatedAt: null,
  };
}

/** The API answers unknown EINs with a placeholder "Unknown Organization". */
export const isUnknown = (res: OrganizationResponse): boolean =>
  !res.organization?.ein ||
  (res.organization.name === "Unknown Organization" &&
    !res.organization.city &&
    !res.filings_with_data?.length &&
    !res.filings_without_data?.length);

export interface ClientOptions {
  fetch?: FetchLike;
  userAgent?: string;
  minIntervalMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  log?: (msg: string) => void;
}

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

/** API client: global rate limit, retries with backoff on 429/5xx. */
export class ProPublicaClient {
  private readonly fetch: FetchLike;
  private readonly userAgent: string;
  private readonly minIntervalMs: number;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly timeoutMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly log: (msg: string) => void;
  private nextSlot = 0;
  requests = 0;

  constructor(opts: ClientOptions = {}) {
    this.fetch = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.userAgent = opts.userAgent || DEFAULT_USER_AGENT;
    this.minIntervalMs = opts.minIntervalMs ?? MIN_INTERVAL_MS;
    this.maxRetries = opts.maxRetries ?? 5;
    this.baseDelayMs = opts.baseDelayMs ?? 1000;
    this.maxDelayMs = opts.maxDelayMs ?? 60_000;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.sleep =
      opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = opts.now ?? Date.now;
    this.log = opts.log ?? (() => {});
  }

  private async throttle(): Promise<void> {
    const now = this.now();
    const slot = Math.max(now, this.nextSlot);
    this.nextSlot = slot + this.minIntervalMs;
    if (slot > now) await this.sleep(slot - now);
  }

  async getJson<T>(url: string): Promise<T> {
    let attempt = 0;
    for (;;) {
      await this.throttle();
      this.requests += 1;
      let retryAfterMs: number | undefined;
      let error: Error;
      try {
        const res = await this.fetch(url, {
          headers: { accept: "application/json", "user-agent": this.userAgent },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        const body = await res.text();
        if (res.ok) return JSON.parse(body) as T;
        error = new HttpError(res.status, body, url);
        if (!RETRYABLE.has(res.status)) throw error;
        const ra = Number(res.headers.get("retry-after"));
        if (ra > 0) retryAfterMs = ra * 1000;
      } catch (e) {
        if (e instanceof HttpError && !RETRYABLE.has(e.status)) throw e;
        if (e instanceof SyntaxError) throw e;
        error = e instanceof Error ? e : new Error(String(e));
      }
      if (attempt >= this.maxRetries) throw error;
      const backoff =
        this.baseDelayMs * 2 ** attempt * (0.75 + Math.random() * 0.5);
      const delay = Math.min(this.maxDelayMs, retryAfterMs ?? backoff);
      attempt += 1;
      this.nextSlot = Math.max(this.nextSlot, this.now() + delay);
      this.log(
        `Request failed (${error.message.slice(0, 120)}); retry ${attempt}/${this.maxRetries} in ${Math.round(delay)}ms`,
      );
      await this.sleep(delay);
    }
  }

  /** Search; a 404 means no results (the API answers 404 for empty pages). */
  async search(p: SearchParams): Promise<SearchResponse> {
    try {
      const res = await this.getJson<SearchResponse & { error?: string }>(
        searchUrl(p),
      );
      // Past the last page: {"error": "Pagination out of range"}.
      return res.error ? { organizations: [] } : res;
    } catch (e) {
      if (e instanceof HttpError && e.status === 404)
        return { organizations: [] };
      throw e;
    }
  }

  /** Organization detail; null when the EIN is unknown. */
  async organization(ein: string): Promise<OrganizationResponse | null> {
    try {
      const res = await this.getJson<OrganizationResponse>(
        organizationUrl(ein),
      );
      return isUnknown(res) ? null : res;
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) return null;
      throw e;
    }
  }
}
