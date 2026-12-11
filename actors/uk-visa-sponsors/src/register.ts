/** GOV.UK publication page of the Home Office register. */
export const PUBLICATION_URL =
  "https://www.gov.uk/government/publications/register-of-licensed-sponsors-workers";
/** GOV.UK Content API for the same page (lists the current CSV attachment). */
export const CONTENT_API_URL =
  "https://www.gov.uk/api/content/government/publications/register-of-licensed-sponsors-workers";
/** Honest user agent naming this actor. */
export const USER_AGENT =
  "apify-actor uk-visa-sponsors (+https://github.com/cprussin/passive-income)";
/** The CSV's columns, in order. A change here means the format changed. */
export const COLUMNS = [
  "Organisation Name",
  "Town/City",
  "County",
  "Type & Rating",
  "Route",
] as const;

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

/** Plain GET client: retries with backoff on 429/5xx and network errors. */
export class GovUkClient {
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
    this.timeoutMs = opts.timeoutMs ?? 120_000;
    this.sleep =
      opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.log = opts.log ?? (() => {});
  }

  async get(url: string, accept: string): Promise<string> {
    let attempt = 0;
    for (;;) {
      this.requests += 1;
      let retryAfterMs: number | undefined;
      let error: Error;
      try {
        const res = await this.fetch(url, {
          headers: { accept, "user-agent": USER_AGENT },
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

  /** Current CSV attachment of the publication. */
  async currentCsv(): Promise<CsvLocation> {
    return csvLocation(
      JSON.parse(await this.get(CONTENT_API_URL, "application/json")),
    );
  }

  async download(loc: CsvLocation): Promise<string> {
    return this.get(loc.url, "text/csv");
  }
}

export interface CsvLocation {
  url: string;
  /** YYYY-MM-DD the register was published (from the file name). */
  registerDate: string | null;
  /** When GOV.UK last updated the page (ISO 8601). */
  publicUpdatedAt: string | null;
}

interface ContentItem {
  public_updated_at?: string | null;
  details?: {
    attachments?: {
      url?: string | null;
      content_type?: string | null;
      filename?: string | null;
      title?: string | null;
    }[];
  } | null;
}

/** Find the register CSV among the page's attachments. */
export function csvLocation(content: ContentItem): CsvLocation {
  const atts = content.details?.attachments ?? [];
  const csvs = atts.filter(
    (a) =>
      a.url &&
      (/csv/i.test(a.content_type ?? "") ||
        /\.csv$/i.test(a.filename ?? a.url)),
  );
  const att =
    csvs.find((a) => /register/i.test(`${a.title} ${a.filename}`)) ?? csvs[0];
  if (!att?.url)
    throw new Error(
      `No CSV attachment found on ${PUBLICATION_URL}; the page layout may have changed.`,
    );
  const date = /(\d{4}-\d{2}-\d{2})\.csv$/i.exec(att.filename ?? att.url);
  const updated = content.public_updated_at ?? null;
  return {
    url: att.url,
    registerDate: date?.[1] ?? updated?.slice(0, 10) ?? null,
    publicUpdatedAt: updated,
  };
}

/** RFC 4180 CSV parser (quoted fields, doubled quotes, CRLF or LF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const n = text.length;
  for (; i < n; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export interface Licence {
  /** "Worker" or "Temporary Worker". */
  licenceType: string;
  /** "A", "B", "A (Premium)", "A (SME+)", "UK Expansion Worker: Provisional"... */
  rating: string;
  route: string;
}

export interface Sponsor {
  /** Stable match key (name, town, county; case and spacing folded). */
  key: string;
  organisationName: string;
  townCity: string | null;
  county: string | null;
  licences: Licence[];
}

const clean = (s: string | undefined): string =>
  (s ?? "").replace(/\s+/g, " ").trim();

/** "Worker (A rating)" -> { Worker, A }; "Worker (A (Premium))" -> A (Premium). */
export function parseTypeRating(s: string): {
  licenceType: string;
  rating: string;
} {
  const v = clean(s);
  const m = /^(.*?)\s*\((.*)\)$/.exec(v);
  if (!m) return { licenceType: v, rating: "" };
  const rating = clean(m[2]!)
    .replace(/\s+rating$/i, "")
    .trim();
  return { licenceType: m[1]!, rating };
}

export const sponsorKey = (name: string, town: string, county: string) =>
  [name, town, county].map((s) => clean(s).toLowerCase()).join("|");

/** Parse the register CSV into one Sponsor per organisation (name, town, county). */
export function parseRegister(text: string): Map<string, Sponsor> {
  const rows = parseCsv(text);
  const header = (rows.shift() ?? []).map(clean);
  if (COLUMNS.some((c, i) => header[i] !== c))
    throw new Error(
      `Unexpected register columns ${JSON.stringify(header)}; expected ${JSON.stringify(COLUMNS)}. The CSV format changed.`,
    );
  const out = new Map<string, Sponsor>();
  for (const r of rows) {
    const name = clean(r[0]);
    if (!name) continue;
    const town = clean(r[1]);
    const county = clean(r[2]);
    const key = sponsorKey(name, town, county);
    let s = out.get(key);
    if (!s) {
      s = {
        key,
        organisationName: name,
        townCity: town || null,
        county: county || null,
        licences: [],
      };
      out.set(key, s);
    }
    const route = clean(r[4]);
    const tr = parseTypeRating(r[3] ?? "");
    if (
      !s.licences.some(
        (l) => l.route === route && l.licenceType === tr.licenceType,
      )
    )
      s.licences.push({ ...tr, route });
  }
  return out;
}

const uniq = (xs: string[]): string[] => [...new Set(xs.filter(Boolean))];

/** Ratings per licence type, e.g. { Worker: "A" }; several are joined with "/". */
export function ratingOf(s: Sponsor, licenceType: string): string | null {
  const r = uniq(
    s.licences
      .filter((l) => l.licenceType === licenceType)
      .map((l) => l.rating),
  );
  return r.length ? r.join(" / ") : null;
}

export interface SponsorRecord {
  changeType: "added" | "removed" | "ratingChanged" | "routesChanged" | null;
  organisationName: string;
  townCity: string | null;
  county: string | null;
  routes: string[];
  ratings: string[];
  workerRating: string | null;
  temporaryWorkerRating: string | null;
  licences: Licence[];
  changes: string[];
  downgraded: boolean | null;
  previousRoutes: string[] | null;
  previousRatings: string[] | null;
  previousRegisterDate: string | null;
  registerDate: string | null;
  sourceUrl: string;
  scrapedAt: string;
}

export function toRecord(
  s: Sponsor,
  opts: { registerDate: string | null; sourceUrl: string; scrapedAt: string },
): SponsorRecord {
  return {
    changeType: null,
    organisationName: s.organisationName,
    townCity: s.townCity,
    county: s.county,
    routes: uniq(s.licences.map((l) => l.route)),
    ratings: uniq(s.licences.map((l) => l.rating)),
    workerRating: ratingOf(s, "Worker"),
    temporaryWorkerRating: ratingOf(s, "Temporary Worker"),
    licences: s.licences,
    changes: [],
    downgraded: null,
    previousRoutes: null,
    previousRatings: null,
    previousRegisterDate: null,
    registerDate: opts.registerDate,
    sourceUrl: opts.sourceUrl,
    scrapedAt: opts.scrapedAt,
  };
}
