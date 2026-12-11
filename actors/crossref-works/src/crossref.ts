export const API_BASE = "https://api.crossref.org";
/** Honest user agent naming this actor. */
export const USER_AGENT =
  "apify-actor crossref-works (+https://github.com/cprussin/passive-income)";
/** Fastest pace ever used, whatever the API allows (3 requests per second). */
export const MIN_INTERVAL_MS = 334;
/** Max `rows` per request (API rule). */
export const MAX_ROWS = 1000;
/**
 * Fields requested with `select`. `abstract` is never requested: abstracts
 * are the publishers' copyright, unlike the rest of the metadata. Bulky
 * `reference` lists are left out too (`referencesCount` is kept).
 */
export const SELECT = [
  "DOI",
  "URL",
  "title",
  "subtitle",
  "type",
  "author",
  "container-title",
  "short-container-title",
  "ISSN",
  "issn-type",
  "ISBN",
  "publisher",
  "member",
  "prefix",
  "published",
  "published-print",
  "published-online",
  "created",
  "deposited",
  "indexed",
  "references-count",
  "is-referenced-by-count",
  "funder",
  "license",
  "link",
  "update-to",
  "updated-by",
  "volume",
  "issue",
  "page",
  "article-number",
  "subject",
  "update-policy",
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
    super(`HTTP ${status} from ${url}: ${body.slice(0, 500)}`);
  }
}

interface DateParts {
  "date-parts"?: (number | null)[][] | null;
  "date-time"?: string | null;
}

interface Affiliation {
  name?: string | null;
  id?: { id?: string | null; "id-type"?: string | null }[] | null;
}

export interface ApiAuthor {
  given?: string | null;
  family?: string | null;
  name?: string | null;
  ORCID?: string | null;
  sequence?: string | null;
  affiliation?: Affiliation[] | null;
}

interface ApiUpdate {
  DOI?: string | null;
  type?: string | null;
  label?: string | null;
  source?: string | null;
  updated?: DateParts | null;
  "record-id"?: string | null;
}

/** One work from /works (only the selected fields). */
export interface ApiWork {
  DOI: string;
  URL?: string | null;
  title?: string[] | null;
  subtitle?: string[] | null;
  type?: string | null;
  author?: ApiAuthor[] | null;
  "container-title"?: string[] | null;
  "short-container-title"?: string[] | null;
  ISSN?: string[] | null;
  "issn-type"?: { value?: string | null; type?: string | null }[] | null;
  ISBN?: string[] | null;
  publisher?: string | null;
  member?: string | null;
  prefix?: string | null;
  published?: DateParts | null;
  "published-print"?: DateParts | null;
  "published-online"?: DateParts | null;
  created?: DateParts | null;
  deposited?: DateParts | null;
  indexed?: DateParts | null;
  "references-count"?: number | null;
  "reference-count"?: number | null;
  "is-referenced-by-count"?: number | null;
  funder?:
    | {
        name?: string | null;
        DOI?: string | null;
        award?: string[] | null;
        id?: { id?: string | null; "id-type"?: string | null }[] | null;
      }[]
    | null;
  license?:
    | {
        URL?: string | null;
        start?: DateParts | null;
        "content-version"?: string | null;
        "delay-in-days"?: number | null;
      }[]
    | null;
  link?:
    | {
        URL?: string | null;
        "content-type"?: string | null;
        "content-version"?: string | null;
        "intended-application"?: string | null;
      }[]
    | null;
  "update-to"?: ApiUpdate[] | null;
  "updated-by"?: ApiUpdate[] | null;
  volume?: string | null;
  issue?: string | null;
  page?: string | null;
  "article-number"?: string | null;
  subject?: string[] | null;
  "update-policy"?: string | null;
  abstract?: string | null;
}

export interface WorksResponse {
  status: string;
  message: {
    "total-results": number;
    "next-cursor"?: string | null;
    items: ApiWork[];
  };
}

export interface WorksParams {
  query?: string;
  queryAuthor?: string;
  queryPublisher?: string;
  /** Crossref filter pairs, e.g. ["issn", "1476-4687"]. Repeated names are ORed. */
  filters: [string, string][];
  sort?: string;
  order?: "asc" | "desc";
  rows: number;
  cursor: string;
  mailto?: string;
}

export function worksUrl(p: WorksParams): string {
  const q = new URLSearchParams();
  if (p.query) q.set("query", p.query);
  if (p.queryAuthor) q.set("query.author", p.queryAuthor);
  if (p.queryPublisher) q.set("query.publisher-name", p.queryPublisher);
  if (p.filters.length)
    q.set("filter", p.filters.map(([k, v]) => `${k}:${v}`).join(","));
  if (p.sort) q.set("sort", p.sort);
  if (p.sort && p.order) q.set("order", p.order);
  q.set("rows", String(p.rows));
  q.set("cursor", p.cursor);
  q.set("select", SELECT.join(","));
  if (p.mailto) q.set("mailto", p.mailto);
  return `${API_BASE}/works?${q}`;
}

export interface Author {
  given: string | null;
  family: string | null;
  /** Organisation name, for group authors. */
  name: string | null;
  orcid: string | null;
  sequence: string | null;
  affiliations: { name: string | null; ror: string | null }[];
}

export interface Update {
  doi: string | null;
  type: string | null;
  label: string | null;
  source: string | null;
  date: string | null;
}

export interface WorkRecord {
  doi: string;
  url: string | null;
  title: string | null;
  subtitle: string | null;
  type: string | null;
  authors: Author[];
  authorNames: string[];
  containerTitle: string | null;
  shortContainerTitle: string | null;
  issns: string[];
  issnPrint: string | null;
  issnElectronic: string | null;
  isbns: string[];
  publisher: string | null;
  memberId: string | null;
  prefix: string | null;
  publishedDate: string | null;
  publishedPrintDate: string | null;
  publishedOnlineDate: string | null;
  createdAt: string | null;
  depositedAt: string | null;
  indexedAt: string | null;
  volume: string | null;
  issue: string | null;
  page: string | null;
  articleNumber: string | null;
  subjects: string[];
  referencesCount: number | null;
  citedByCount: number | null;
  funders: { name: string | null; id: string | null; awards: string[] }[];
  licenses: {
    url: string | null;
    start: string | null;
    contentVersion: string | null;
    delayInDays: number | null;
  }[];
  fullTextLinks: {
    url: string | null;
    contentType: string | null;
    contentVersion: string | null;
    intendedApplication: string | null;
  }[];
  updateTo: Update[];
  updatedBy: Update[];
  retractedDois: string[];
  isRetracted: boolean;
  updatePolicy: string | null;
  scrapedAt: string;
}

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.replace(/\s+/g, " ").trim() : null;
const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/** Titles carry JATS/HTML markup, often entity-escaped: decode, then drop tags. */
export function plainText(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  const decoded = s.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
    e[0] === "#"
      ? String.fromCodePoint(
          e[1] === "x" || e[1] === "X"
            ? parseInt(e.slice(2), 16)
            : Number(e.slice(1)),
        )
      : (ENTITIES[e.toLowerCase()] ?? m),
  );
  return str(decoded.replace(/<\/?[a-z][\w:.-]*(\s[^<>]*)?\/?>/gi, ""));
}
const first = (v: string[] | null | undefined) => plainText(v?.[0]);
const strs = (v: (string | null)[] | null | undefined): string[] => [
  ...new Set((v ?? []).map(str).filter((x): x is string => !!x)),
];

/** Partial date from date-parts: "2026", "2026-10" or "2026-10-29". */
export function partialDate(d: DateParts | null | undefined): string | null {
  const p = d?.["date-parts"]?.[0];
  if (!p || typeof p[0] !== "number") return null;
  const [y, m, day] = p;
  let s = String(y).padStart(4, "0");
  if (typeof m === "number") {
    s += `-${String(m).padStart(2, "0")}`;
    if (typeof day === "number") s += `-${String(day).padStart(2, "0")}`;
  }
  return s;
}

const dateTime = (d: DateParts | null | undefined): string | null =>
  str(d?.["date-time"]) ?? partialDate(d);

const ror = (ids: Affiliation["id"]): string | null =>
  str(ids?.find((i) => /ror/i.test(i["id-type"] ?? ""))?.id);

const update = (u: ApiUpdate): Update => ({
  doi: str(u.DOI)?.toLowerCase() ?? null,
  type: str(u.type),
  label: str(u.label),
  source: str(u.source),
  date: partialDate(u.updated),
});

export function toRecord(w: ApiWork, scrapedAt: string): WorkRecord {
  const authors: Author[] = (w.author ?? []).map((a) => ({
    given: str(a.given),
    family: str(a.family),
    name: str(a.name),
    orcid: str(a.ORCID),
    sequence: str(a.sequence),
    affiliations: (a.affiliation ?? []).map((af) => ({
      name: str(af.name),
      ror: ror(af.id),
    })),
  }));
  const issnOf = (type: string) =>
    str(w["issn-type"]?.find((i) => i.type === type)?.value);
  const updateTo = (w["update-to"] ?? []).map(update);
  const updatedBy = (w["updated-by"] ?? []).map(update);
  return {
    doi: w.DOI.toLowerCase(),
    url: str(w.URL),
    title: first(w.title),
    subtitle: first(w.subtitle),
    type: str(w.type),
    authors,
    authorNames: authors
      .map(
        (a) =>
          a.name ?? ([a.given, a.family].filter(Boolean).join(" ") || null),
      )
      .filter((x): x is string => !!x),
    containerTitle: first(w["container-title"]),
    shortContainerTitle: first(w["short-container-title"]),
    issns: strs(w.ISSN),
    issnPrint: issnOf("print"),
    issnElectronic: issnOf("electronic"),
    isbns: strs(w.ISBN),
    publisher: str(w.publisher),
    memberId: str(w.member),
    prefix: str(w.prefix),
    publishedDate: partialDate(w.published),
    publishedPrintDate: partialDate(w["published-print"]),
    publishedOnlineDate: partialDate(w["published-online"]),
    createdAt: dateTime(w.created),
    depositedAt: dateTime(w.deposited),
    indexedAt: dateTime(w.indexed),
    volume: str(w.volume),
    issue: str(w.issue),
    page: str(w.page),
    articleNumber: str(w["article-number"]),
    subjects: strs(w.subject),
    referencesCount: w["references-count"] ?? w["reference-count"] ?? null,
    citedByCount: w["is-referenced-by-count"] ?? null,
    funders: (w.funder ?? []).map((f) => ({
      name: str(f.name),
      id: str(f.DOI) ?? str(f.id?.[0]?.id),
      awards: strs(f.award),
    })),
    licenses: (w.license ?? []).map((l) => ({
      url: str(l.URL),
      start: partialDate(l.start),
      contentVersion: str(l["content-version"]),
      delayInDays: l["delay-in-days"] ?? null,
    })),
    fullTextLinks: (w.link ?? []).map((l) => ({
      url: str(l.URL),
      contentType: str(l["content-type"]),
      contentVersion: str(l["content-version"]),
      intendedApplication: str(l["intended-application"]),
    })),
    updateTo,
    updatedBy,
    retractedDois: [
      ...new Set(
        updateTo
          .filter((u) => u.type === "retraction" && u.doi)
          .map((u) => u.doi!),
      ),
    ],
    isRetracted: updatedBy.some((u) => u.type === "retraction"),
    updatePolicy: str(w["update-policy"]),
    scrapedAt,
  };
}

export interface ClientOptions {
  fetch?: FetchLike;
  mailto?: string;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  log?: (msg: string) => void;
}

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

/**
 * Crossref REST client: one request at a time, paced to the advertised
 * x-rate-limit (never faster than 3 per second), retries 429/5xx.
 */
export class CrossrefClient {
  private readonly fetch: FetchLike;
  private readonly mailto?: string;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly timeoutMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly log: (msg: string) => void;
  /** Current pace, updated from response headers. */
  intervalMs = 1000;
  private last = -Infinity;
  requests = 0;

  constructor(opts: ClientOptions = {}) {
    this.fetch = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.mailto = opts.mailto;
    this.maxRetries = opts.maxRetries ?? 6;
    this.baseDelayMs = opts.baseDelayMs ?? 2000;
    this.maxDelayMs = opts.maxDelayMs ?? 60_000;
    this.timeoutMs = opts.timeoutMs ?? 60_000;
    this.sleep =
      opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = opts.now ?? Date.now;
    this.log = opts.log ?? (() => {});
  }

  get userAgent(): string {
    return this.mailto
      ? `${USER_AGENT.slice(0, -1)}; mailto:${this.mailto})`
      : USER_AGENT;
  }

  /** Pace from x-rate-limit-limit / x-rate-limit-interval ("1s"). */
  private pace(headers: { get(name: string): string | null }): void {
    const limit = Number(headers.get("x-rate-limit-limit"));
    const m = /^(\d+(?:\.\d+)?)\s*(ms|s|m)?$/.exec(
      headers.get("x-rate-limit-interval") ?? "",
    );
    if (!(limit > 0) || !m) return;
    const unit = m[2] === "ms" ? 1 : m[2] === "m" ? 60_000 : 1000;
    this.intervalMs = Math.max(
      MIN_INTERVAL_MS,
      Math.ceil((Number(m[1]) * unit) / limit),
    );
  }

  async get(url: string): Promise<string> {
    let attempt = 0;
    for (;;) {
      const wait = this.last + this.intervalMs - this.now();
      if (wait > 0) await this.sleep(wait);
      this.last = this.now();
      this.requests += 1;
      let retryAfterMs: number | undefined;
      let error: Error;
      try {
        const res = await this.fetch(url, {
          headers: { accept: "application/json", "user-agent": this.userAgent },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        this.pace(res.headers);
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

  async works(p: Omit<WorksParams, "mailto">): Promise<WorksResponse> {
    const res = JSON.parse(
      await this.get(worksUrl({ ...p, mailto: this.mailto })),
    ) as WorksResponse;
    if (res.status !== "ok" || !Array.isArray(res.message?.items))
      throw new Error(
        `Unexpected Crossref response: ${JSON.stringify(res).slice(0, 300)}`,
      );
    return res;
  }
}
