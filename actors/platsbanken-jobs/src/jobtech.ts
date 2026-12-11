export const API_BASE = "https://jobsearch.api.jobtechdev.se";
/** Max `limit` per search request (API rule). */
export const PAGE_SIZE = 100;
/** Max `offset` per search (API rule: 0-2000). */
export const MAX_OFFSET = 2000;
/** Honest user agent naming this actor. */
export const USER_AGENT =
  "apify-actor platsbanken-jobs (+https://github.com/cprussin/passive-income)";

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

interface Concept {
  concept_id?: string | null;
  label?: string | null;
}

/** One ad as returned by /search (hits[]) and /ad/<id>. */
export interface ApiAd {
  id: string;
  headline?: string | null;
  webpage_url?: string | null;
  application_deadline?: string | null;
  number_of_vacancies?: number | null;
  description?: { text?: string | null } | null;
  employment_type?: Concept | null;
  salary_type?: Concept | null;
  salary_description?: string | null;
  duration?: Concept | null;
  working_hours_type?: Concept | null;
  scope_of_work?: { min?: number | null; max?: number | null } | null;
  employer?: {
    name?: string | null;
    workplace?: string | null;
    organization_number?: string | null;
    url?: string | null;
  } | null;
  application_details?: { url?: string | null } | null;
  experience_required?: boolean | null;
  access_to_own_car?: boolean | null;
  driving_license_required?: boolean | null;
  driving_license?: Concept[] | null;
  occupation?: Concept | null;
  occupation_group?: Concept | null;
  occupation_field?: Concept | null;
  workplace_model?: Concept | null;
  workplace_address?: {
    municipality?: string | null;
    municipality_code?: string | null;
    region?: string | null;
    region_code?: string | null;
    country?: string | null;
    postcode?: string | null;
    city?: string | null;
    coordinates?: (number | null)[] | null;
  } | null;
  must_have?: Requirements | null;
  nice_to_have?: Requirements | null;
  publication_date?: string | null;
  last_publication_date?: string | null;
  removed?: boolean | null;
}

interface Requirements {
  skills?: Concept[] | null;
  languages?: Concept[] | null;
  work_experiences?: Concept[] | null;
}

export interface SearchResponse {
  total: { value: number };
  hits: ApiAd[];
}

export interface SearchParams {
  q?: string;
  municipalities: string[];
  regions: string[];
  occupationFields: string[];
  /** YYYY-MM-DDTHH:MM:SS (inclusive). */
  publishedAfter?: string;
  /** YYYY-MM-DDTHH:MM:SS (inclusive); cursor past the 2,000 offset cap. */
  publishedBefore?: string;
  offset: number;
  limit: number;
}

/** /search URL, newest ads first. */
export function searchUrl(p: SearchParams): string {
  const q = new URLSearchParams();
  if (p.q) q.set("q", p.q);
  for (const m of p.municipalities) q.append("municipality", m);
  for (const r of p.regions) q.append("region", r);
  for (const f of p.occupationFields) q.append("occupation-field", f);
  if (p.publishedAfter) q.set("published-after", p.publishedAfter);
  if (p.publishedBefore) q.set("published-before", p.publishedBefore);
  q.set("sort", "pubdate-desc");
  q.set("offset", String(p.offset));
  q.set("limit", String(p.limit));
  return `${API_BASE}/search?${q}`;
}

export interface JobRecord {
  id: string;
  headline: string | null;
  employerName: string | null;
  employerOrgNumber: string | null;
  workplaceName: string | null;
  occupation: string | null;
  occupationConceptId: string | null;
  occupationGroup: string | null;
  occupationGroupConceptId: string | null;
  occupationField: string | null;
  occupationFieldConceptId: string | null;
  municipality: string | null;
  municipalityCode: string | null;
  region: string | null;
  regionCode: string | null;
  country: string | null;
  city: string | null;
  postcode: string | null;
  latitude: number | null;
  longitude: number | null;
  workplaceModel: string | null;
  employmentType: string | null;
  duration: string | null;
  workingHours: string | null;
  scopeOfWorkMin: number | null;
  scopeOfWorkMax: number | null;
  numberOfVacancies: number | null;
  salaryType: string | null;
  salaryDescription: string | null;
  experienceRequired: boolean | null;
  drivingLicenceRequired: boolean | null;
  drivingLicences: string[];
  ownCarRequired: boolean | null;
  mustHaveSkills: string[];
  niceToHaveSkills: string[];
  mustHaveLanguages: string[];
  niceToHaveLanguages: string[];
  mustHaveExperience: string[];
  publicationDate: string | null;
  applicationDeadline: string | null;
  applicationUrl: string | null;
  webpageUrl: string | null;
  description?: string | null;
  scrapedAt: string;
}

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim() : null;
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const bool = (v: unknown): boolean | null =>
  typeof v === "boolean" ? v : null;
const labels = (v: Concept[] | null | undefined): string[] =>
  (v ?? []).map((c) => str(c?.label)).filter((l): l is string => !!l);

/** Flatten an API ad into an output record. */
export function toRecord(
  ad: ApiAd,
  opts: { includeDescription: boolean; scrapedAt: string },
): JobRecord {
  const a = ad.workplace_address ?? {};
  const [lon, lat] = a.coordinates ?? [];
  const r: JobRecord = {
    id: String(ad.id),
    headline: str(ad.headline),
    employerName: str(ad.employer?.name),
    employerOrgNumber: str(ad.employer?.organization_number),
    workplaceName: str(ad.employer?.workplace),
    occupation: str(ad.occupation?.label),
    occupationConceptId: str(ad.occupation?.concept_id),
    occupationGroup: str(ad.occupation_group?.label),
    occupationGroupConceptId: str(ad.occupation_group?.concept_id),
    occupationField: str(ad.occupation_field?.label),
    occupationFieldConceptId: str(ad.occupation_field?.concept_id),
    municipality: str(a.municipality),
    municipalityCode: str(a.municipality_code),
    region: str(a.region),
    regionCode: str(a.region_code),
    country: str(a.country),
    city: str(a.city),
    postcode: str(a.postcode),
    latitude: num(lat),
    longitude: num(lon),
    workplaceModel: str(ad.workplace_model?.label),
    employmentType: str(ad.employment_type?.label),
    duration: str(ad.duration?.label),
    workingHours: str(ad.working_hours_type?.label),
    scopeOfWorkMin: num(ad.scope_of_work?.min),
    scopeOfWorkMax: num(ad.scope_of_work?.max),
    numberOfVacancies: num(ad.number_of_vacancies),
    salaryType: str(ad.salary_type?.label),
    salaryDescription: str(ad.salary_description),
    experienceRequired: bool(ad.experience_required),
    drivingLicenceRequired: bool(ad.driving_license_required),
    drivingLicences: labels(ad.driving_license),
    ownCarRequired: bool(ad.access_to_own_car),
    mustHaveSkills: labels(ad.must_have?.skills),
    niceToHaveSkills: labels(ad.nice_to_have?.skills),
    mustHaveLanguages: labels(ad.must_have?.languages),
    niceToHaveLanguages: labels(ad.nice_to_have?.languages),
    mustHaveExperience: labels(ad.must_have?.work_experiences),
    publicationDate: str(ad.publication_date),
    applicationDeadline: str(ad.application_deadline),
    applicationUrl: str(ad.application_details?.url),
    webpageUrl: str(ad.webpage_url),
    scrapedAt: opts.scrapedAt,
  };
  if (opts.includeDescription) r.description = str(ad.description?.text);
  return r;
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

/** JobSearch API client: plain GET, retries with backoff on 429/5xx. */
export class JobTechClient {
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

  async get(url: string): Promise<string> {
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

  async search(p: SearchParams): Promise<SearchResponse> {
    const body = await this.get(searchUrl(p));
    const res = JSON.parse(body) as SearchResponse;
    if (!res || !Array.isArray(res.hits)) {
      throw new Error(`Unexpected JobSearch response: ${body.slice(0, 200)}`);
    }
    return res;
  }
}
