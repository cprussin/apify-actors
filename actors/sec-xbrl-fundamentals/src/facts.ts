import type { CompanyFacts, Fact } from "./edgar.js";
import {
  METRICS,
  OUTPUT_METRICS,
  type MetricDef,
  type TagRef,
} from "./metrics.js";

export type PeriodType = "annual" | "quarterly" | "ttm";
export const PERIOD_TYPES: PeriodType[] = ["annual", "quarterly", "ttm"];

/**
 * How a value was obtained:
 * - `reported`: one fact as filed.
 * - `ytd-difference`: year-to-date minus the previous year-to-date (e.g. Q4 =
 *   FY − 9 months, or Q2 cash flow = 6 months − Q1).
 * - `fy-minus-quarters`: FY − (Q1 + Q2 + Q3).
 * - `ttm-sum`: sum of the last four quarters.
 * - `approximate`: per-share Q4 or TTM by subtraction/summing.
 * - `computed`: arithmetic on other metrics (e.g. free cash flow).
 */
export type Method =
  | "reported"
  | "ytd-difference"
  | "fy-minus-quarters"
  | "ttm-sum"
  | "approximate"
  | "computed";

export interface Source {
  /** XBRL tag (with "dei:" prefix outside us-gaap), or the formula. */
  tag: string;
  /** Accession number of the (latest) filing the value comes from. */
  accn: string;
  form: string;
  filed: string;
  method: Method;
  /** Every filing used, for derived values. */
  accns: string[];
}

export interface PeriodRecord {
  recordType: "company-period";
  cik: string;
  ticker: string | null;
  companyName: string | null;
  periodType: PeriodType;
  fiscalYear: number;
  fiscalPeriod: string;
  periodStart: string | null;
  periodEnd: string;
  form: string;
  accessionNumber: string;
  filed: string;
  filingUrl: string;
  currency: "USD";
  [metric: string]: unknown;
  sources: Record<string, Source>;
}

const DAY = 86_400_000;
const ms = (d: string): number => Date.parse(`${d}T00:00:00Z`);
export const daysBetween = (a: string, b: string): number =>
  Math.round((ms(b) - ms(a)) / DAY);
export const addDays = (d: string, n: number): string =>
  new Date(ms(d) + n * DAY).toISOString().slice(0, 10);
/** Inclusive length of a duration fact in days. */
const span = (f: Fact): number => (f.start ? daysBetween(f.start, f.end) : 0);

const isAnnual = (days: number): boolean => days >= 340 && days <= 380;
const isQuarter = (days: number): boolean => days >= 75 && days <= 105;
/** Start dates may drift by a few days (52/53-week calendars). */
const START_TOLERANCE = 3;

const PERIODIC_FORM = /^(10-K|10-Q|10-KT|10-QT|20-F|40-F)(\/A)?$/;

export const filingUrl = (cik: string, accn: string): string =>
  `https://www.sec.gov/Archives/edgar/data/${cik}/${accn.replace(/-/g, "")}/${accn}-index.htm`;

/** A 10-K/10-Q as identified from its facts. */
export interface Report {
  accn: string;
  form: string;
  filed: string;
  fy: number;
  fp: "FY" | "Q1" | "Q2" | "Q3";
  /** Period end: the latest end of its duration facts. */
  end: string;
}

export interface Period {
  type: "annual" | "quarterly";
  fiscalYear: number;
  fiscalPeriod: "FY" | "Q1" | "Q2" | "Q3" | "Q4";
  start: string | null;
  end: string;
  /** Start of the fiscal year containing this period. */
  fyStart: string | null;
  report: Report;
}

type FactIndex = Map<string, Fact[]>;
const key = (t: TagRef, unit: string): string =>
  `${t.taxonomy}:${t.tag}:${unit}`;

/** Facts per taxonomy:tag:unit, de-duplicated. */
export function indexFacts(cf: CompanyFacts): FactIndex {
  const out: FactIndex = new Map();
  for (const [taxonomy, tags] of Object.entries(cf.facts ?? {})) {
    for (const [tag, def] of Object.entries(tags)) {
      for (const [unit, facts] of Object.entries(def.units ?? {})) {
        const seen = new Set<string>();
        const list: Fact[] = [];
        for (const f of facts) {
          if (!f?.end || typeof f.val !== "number" || !f.accn) continue;
          const id = `${f.accn}|${f.start ?? ""}|${f.end}`;
          if (seen.has(id)) continue;
          seen.add(id);
          list.push(f);
        }
        out.set(`${taxonomy}:${tag}:${unit}`, list);
      }
    }
  }
  return out;
}

/** Periodic reports (10-K/10-Q…) found in the facts, earliest filing per period. */
export function findReports(cf: CompanyFacts): Report[] {
  const byAccn = new Map<string, Report>();
  for (const def of Object.values(cf.facts?.["us-gaap"] ?? {})) {
    for (const facts of Object.values(def.units ?? {})) {
      for (const f of facts) {
        if (!f.start || !f.accn || !PERIODIC_FORM.test(f.form)) continue;
        const fp = f.fp;
        if (fp !== "FY" && fp !== "Q1" && fp !== "Q2" && fp !== "Q3") continue;
        if (typeof f.fy !== "number") continue;
        if (span(f) < 75) continue;
        const r = byAccn.get(f.accn);
        if (!r)
          byAccn.set(f.accn, {
            accn: f.accn,
            form: f.form,
            filed: f.filed,
            fy: f.fy,
            fp,
            end: f.end,
          });
        else if (f.end > r.end) r.end = f.end;
      }
    }
  }
  const byPeriod = new Map<string, Report>();
  for (const r of byAccn.values()) {
    const k = `${r.fp === "FY" ? "FY" : "Q"}:${r.end}`;
    const prev = byPeriod.get(k);
    if (
      !prev ||
      r.filed < prev.filed ||
      (r.filed === prev.filed && r.accn < prev.accn)
    )
      byPeriod.set(k, r);
  }
  return [...byPeriod.values()].sort((a, b) => a.end.localeCompare(b.end));
}

/** Annual and quarterly (incl. synthesized Q4) periods, oldest first. */
export function buildPeriods(cf: CompanyFacts): Period[] {
  const reports = findReports(cf);
  // Durations per accession, for period starts.
  const durations = new Map<string, Fact[]>();
  for (const def of Object.values(cf.facts?.["us-gaap"] ?? {})) {
    for (const facts of Object.values(def.units ?? {})) {
      for (const f of facts) {
        if (!f.start) continue;
        const list = durations.get(f.accn);
        if (list) list.push(f);
        else durations.set(f.accn, [f]);
      }
    }
  }
  const startOf = (
    accn: string,
    end: string,
    ok: (days: number) => boolean,
  ): string | null => {
    let best: string | null = null;
    for (const f of durations.get(accn) ?? []) {
      if (f.end !== end || !ok(span(f))) continue;
      if (!best || f.start! < best) best = f.start!;
    }
    return best;
  };

  const periods: Period[] = [];
  const annualByFy = new Map<number, Period>();
  for (const r of reports) {
    if (r.fp !== "FY") continue;
    const start = startOf(r.accn, r.end, isAnnual);
    if (!start) continue; // transition periods and odd lengths
    const p: Period = {
      type: "annual",
      fiscalYear: r.fy,
      fiscalPeriod: "FY",
      start,
      end: r.end,
      fyStart: start,
      report: r,
    };
    periods.push(p);
    if (!annualByFy.has(r.fy)) annualByFy.set(r.fy, p);
  }

  const quarters: Period[] = [];
  for (const r of reports) {
    if (r.fp === "FY") continue;
    const annual = annualByFy.get(r.fy);
    const fyStart =
      annual?.start ?? startOf(r.accn, r.end, (d) => d >= 75 && d <= 380);
    if (annual && (r.end <= annual.start! || r.end >= annual.end)) continue;
    quarters.push({
      type: "quarterly",
      fiscalYear: r.fy,
      fiscalPeriod: r.fp,
      start: startOf(r.accn, r.end, isQuarter),
      end: r.end,
      fyStart,
      report: r,
    });
  }
  for (const a of annualByFy.values()) {
    quarters.push({
      type: "quarterly",
      fiscalYear: a.fiscalYear,
      fiscalPeriod: "Q4",
      start: startOf(a.report.accn, a.end, isQuarter),
      end: a.end,
      fyStart: a.start,
      report: a.report,
    });
  }
  quarters.sort((a, b) => a.end.localeCompare(b.end));
  // Fill quarter starts from the previous quarter's end.
  for (let i = 0; i < quarters.length; i++) {
    const q = quarters[i]!;
    if (q.fiscalPeriod === "Q1" && q.fyStart) q.start ??= q.fyStart;
    const prev = quarters[i - 1];
    if (!q.start && prev && isQuarter(daysBetween(prev.end, q.end)))
      q.start = addDays(prev.end, 1);
  }
  periods.push(...quarters);
  return periods.sort(
    (a, b) => a.end.localeCompare(b.end) || (a.type === "annual" ? -1 : 1),
  );
}

export interface Resolved {
  val: number;
  tag: string;
  facts: Fact[];
  method: Method;
}

const round = (n: number): number => Math.round(n * 1e4) / 1e4;

const newer = (a: Fact, b: Fact): boolean =>
  a.filed > b.filed || (a.filed === b.filed && a.accn > b.accn);

/**
 * Amounts: the earliest filing wins ("as first reported"). Per-share values
 * and share counts: the latest filing wins, so later comparatives restated
 * for stock splits replace the original figures.
 */
const pick = (facts: Fact[], latest: boolean): Fact | undefined =>
  facts.reduce<Fact | undefined>(
    (best, f) => (!best || newer(f, best) === latest ? f : best),
    undefined,
  );

const tagName = (t: TagRef): string =>
  t.taxonomy === "us-gaap" ? t.tag : `${t.taxonomy}:${t.tag}`;

/** Single-tag lookups over one fact list. */
class TagFacts {
  constructor(
    readonly name: string,
    readonly facts: Fact[],
    private readonly latest: boolean,
  ) {}

  duration(start: string | null, end: string): Resolved | null {
    if (!start) return null;
    const f = pick(
      this.facts.filter(
        (f) =>
          f.end === end &&
          f.start !== undefined &&
          Math.abs(daysBetween(f.start, start)) <= START_TOLERANCE,
      ),
      this.latest,
    );
    return f
      ? { val: f.val, tag: this.name, facts: [f], method: "reported" }
      : null;
  }

  instant(end: string): Resolved | null {
    const f = pick(
      this.facts.filter((f) => !f.start && f.end === end),
      this.latest,
    );
    return f
      ? { val: f.val, tag: this.name, facts: [f], method: "reported" }
      : null;
  }

  /** Cover-page facts (dei) of one filing. */
  ofFiling(accn: string): Resolved | null {
    const f = this.facts
      .filter((f) => f.accn === accn)
      .sort((a, b) => b.end.localeCompare(a.end))[0];
    return f
      ? { val: f.val, tag: this.name, facts: [f], method: "reported" }
      : null;
  }
}

const combine = (
  method: Method,
  tag: string,
  parts: Resolved[],
  val: number,
): Resolved => ({
  val: round(val),
  tag,
  facts: parts.flatMap((p) => p.facts),
  method,
});

/** Resolves metric values for one company's periods. */
export class Resolver {
  private readonly index: FactIndex;
  readonly periods: Period[];
  private readonly quarters: Period[];
  private readonly annualByEnd = new Map<string, Period>();

  constructor(cf: CompanyFacts) {
    this.index = indexFacts(cf);
    this.periods = buildPeriods(cf);
    this.quarters = this.periods.filter((p) => p.type === "quarterly");
    for (const p of this.periods)
      if (p.type === "annual") this.annualByEnd.set(p.end, p);
  }

  private tagFacts(m: MetricDef): TagFacts[] {
    return m.tags.map(
      (t) =>
        new TagFacts(
          tagName(t),
          this.index.get(key(t, m.unit)) ?? [],
          m.unit !== "USD",
        ),
    );
  }

  /** The preceding quarter of the same fiscal year (Q3 for Q4, …). */
  private prevQuarter(q: Period): Period | undefined {
    const n = Number(q.fiscalPeriod.slice(1));
    return n > 1 ? this.quarterOfYear(q.fiscalYear, `Q${n - 1}`) : undefined;
  }

  private quarterOfYear(fy: number, fp: string): Period | undefined {
    return this.quarters.find(
      (q) => q.fiscalYear === fy && q.fiscalPeriod === fp,
    );
  }

  /** Discrete quarter value for one tag. */
  private quarterFlow(
    t: TagFacts,
    q: Period,
    perShare: boolean,
  ): Resolved | null {
    const direct = t.duration(q.start, q.end);
    if (direct) return direct;
    if (perShare) {
      if (q.fiscalPeriod !== "Q4") return null;
      const fy = t.duration(q.fyStart, q.end);
      const parts = ["Q1", "Q2", "Q3"].map((fp) => {
        const p = this.quarterOfYear(q.fiscalYear, fp);
        return p ? t.duration(p.start, p.end) : null;
      });
      if (!fy || parts.some((p) => !p)) return null;
      const ps = parts as Resolved[];
      return combine(
        "approximate",
        t.name,
        [fy, ...ps],
        fy.val - ps.reduce((s, p) => s + p.val, 0),
      );
    }
    const prev = this.prevQuarter(q);
    if (prev) {
      const ytd = t.duration(q.fyStart, q.end);
      const prevYtd = t.duration(q.fyStart, prev.end);
      if (ytd && prevYtd)
        return combine(
          "ytd-difference",
          t.name,
          [ytd, prevYtd],
          ytd.val - prevYtd.val,
        );
    }
    if (q.fiscalPeriod === "Q4") {
      const fy = t.duration(q.fyStart, q.end);
      if (!fy) return null;
      const parts: Resolved[] = [];
      for (const fp of ["Q1", "Q2", "Q3"]) {
        const p = this.quarterOfYear(q.fiscalYear, fp);
        const r = p ? this.quarterFlow(t, p, false) : null;
        if (!r) return null;
        parts.push(r);
      }
      return combine(
        "fy-minus-quarters",
        t.name,
        [fy, ...parts],
        fy.val - parts.reduce((s, p) => s + p.val, 0),
      );
    }
    return null;
  }

  /** Start of the twelve months ending with quarter `q`. */
  ttmStart(q: Period): string | null {
    return (
      this.annualByEnd.get(q.end)?.start ??
      this.ttmQuarters(q)?.[0]?.start ??
      null
    );
  }

  /** The four quarters ending with `q`, when contiguous. */
  ttmQuarters(q: Period): Period[] | null {
    const i = this.quarters.indexOf(q);
    if (i < 3) return null;
    const qs = this.quarters.slice(i - 3, i + 1);
    const first = qs[0]!;
    if (!first.start || !isAnnual(daysBetween(first.start, q.end))) return null;
    for (let j = 1; j < 4; j++)
      if (!isQuarter(daysBetween(qs[j - 1]!.end, qs[j]!.end))) return null;
    return qs;
  }

  /** Value of one metric for a period and period type (null when unavailable). */
  resolve(m: MetricDef, p: Period, type: PeriodType): Resolved | null {
    const tags = this.tagFacts(m);
    if (m.sumOf) {
      const parts = tags
        .map((t) => t.instant(p.end))
        .filter((r): r is Resolved => !!r);
      if (!parts.length) return null;
      if (parts.length === 1) return parts[0]!;
      return combine(
        "computed",
        parts.map((r) => r.tag).join(" + "),
        parts,
        parts.reduce((s, r) => s + r.val, 0),
      );
    }
    for (const t of tags) {
      const r = this.resolveTag(m, t, p, type);
      if (r) return r;
    }
    return null;
  }

  private resolveTag(
    m: MetricDef,
    t: TagFacts,
    p: Period,
    type: PeriodType,
  ): Resolved | null {
    if (m.kind === "instant")
      return m.coverPage ? t.ofFiling(p.report.accn) : t.instant(p.end);
    if (type === "annual") return t.duration(p.start, p.end);
    if (type === "quarterly") {
      if (m.kind === "average") return t.duration(p.start, p.end);
      return this.quarterFlow(t, p, m.kind === "perShare");
    }
    // TTM: at a fiscal year end it is the annual figure.
    const annual = this.annualByEnd.get(p.end);
    if (annual) {
      const r = t.duration(annual.start, annual.end);
      if (r || m.kind === "average") return r;
    }
    if (m.kind === "average") return null;
    const qs = this.ttmQuarters(p);
    if (!qs) return null;
    const parts: Resolved[] = [];
    for (const q of qs) {
      const r = this.quarterFlow(t, q, m.kind === "perShare");
      if (!r) return null;
      parts.push(r);
    }
    return combine(
      m.kind === "perShare" ? "approximate" : "ttm-sum",
      t.name,
      parts,
      parts.reduce((s, r) => s + r.val, 0),
    );
  }
}

export const toSource = (r: Resolved): Source => {
  const latest = r.facts.reduce((a, f) =>
    f.filed > a.filed || (f.filed === a.filed && f.accn > a.accn) ? f : a,
  );
  return {
    tag: r.tag,
    accn: latest.accn,
    form: latest.form,
    filed: latest.filed,
    method: r.method,
    accns: [...new Set(r.facts.map((f) => f.accn))].sort(),
  };
};

type Values = Map<string, Resolved | null>;

/** Fallbacks computed from other metrics when no tag is reported. */
export function applyComputed(v: Values): void {
  const get = (k: string) => v.get(k) ?? null;
  const calc = (
    k: string,
    a: Resolved | null,
    b: Resolved | null,
    op: "+" | "-",
    allowPartial = false,
  ) => {
    if (get(k)) return;
    if (!a && !b) return;
    if ((!a || !b) && !allowPartial) return;
    const parts = [a, b].filter((r): r is Resolved => !!r);
    if (parts.length === 1) {
      v.set(k, { ...parts[0]!, method: "computed" });
      return;
    }
    v.set(
      k,
      combine(
        "computed",
        `${a!.tag} ${op} ${b!.tag}`,
        parts,
        op === "+" ? a!.val + b!.val : a!.val - b!.val,
      ),
    );
  };
  calc("grossProfit", get("revenue"), get("costOfRevenue"), "-");
  calc(
    "totalLiabilities",
    get("liabilitiesAndEquity"),
    get("totalEquity"),
    "-",
  );
  if (!get("shortTermDebt") && get("currentDebtParts"))
    v.set("shortTermDebt", get("currentDebtParts"));
  calc("totalDebt", get("shortTermDebt"), get("longTermDebt"), "+", true);
  calc(
    "freeCashFlow",
    get("operatingCashFlow"),
    get("capitalExpenditures"),
    "-",
  );
  if (!get("sharesOutstanding") && get("coverShares"))
    v.set("sharesOutstanding", get("coverShares"));
}

export interface CompanyInfo {
  cik: string;
  ticker: string | null;
  companyName: string | null;
}

/** Fewer non-null metrics than this and a row is skipped (not billed). */
export const MIN_METRICS = 3;

const FISCAL_LABEL: Record<PeriodType, (p: Period) => string> = {
  annual: () => "FY",
  quarterly: (p) => p.fiscalPeriod,
  ttm: () => "TTM",
};

/** One normalized record for a period. */
export function buildRecord(
  resolver: Resolver,
  company: CompanyInfo,
  p: Period,
  type: PeriodType,
): PeriodRecord | null {
  const values: Values = new Map();
  for (const m of METRICS) values.set(m.key, resolver.resolve(m, p, type));
  applyComputed(values);

  const start = type === "ttm" ? resolver.ttmStart(p) : p.start;
  // No four contiguous quarters: no TTM row.
  if (type === "ttm" && !start) return null;
  const rec: PeriodRecord = {
    recordType: "company-period",
    cik: company.cik,
    ticker: company.ticker,
    companyName: company.companyName,
    periodType: type,
    fiscalYear: p.fiscalYear,
    fiscalPeriod: FISCAL_LABEL[type](p),
    periodStart: start,
    periodEnd: p.end,
    form: p.report.form,
    accessionNumber: p.report.accn,
    filed: p.report.filed,
    filingUrl: filingUrl(company.cik, p.report.accn),
    currency: "USD",
    sources: {},
  };
  let count = 0;
  for (const k of OUTPUT_METRICS) {
    const r = values.get(k) ?? null;
    rec[k] = r ? r.val : null;
    if (r) {
      rec.sources[k] = toSource(r);
      count += 1;
    }
  }
  // Re-insert sources last for readability.
  const { sources, ...rest } = rec;
  if (count < MIN_METRICS) return null;
  return { ...rest, sources } as PeriodRecord;
}

export interface PeriodFilter {
  periodTypes: PeriodType[];
  fromYear: number | null;
  toYear: number | null;
}

/** Every record for a company matching the filter, newest period first. */
export function companyRecords(
  cf: CompanyFacts,
  company: CompanyInfo,
  filter: PeriodFilter,
): PeriodRecord[] {
  const resolver = new Resolver(cf);
  const out: PeriodRecord[] = [];
  const periods = [...resolver.periods].reverse();
  for (const p of periods) {
    if (filter.fromYear !== null && p.fiscalYear < filter.fromYear) continue;
    if (filter.toYear !== null && p.fiscalYear > filter.toYear) continue;
    const types: PeriodType[] =
      p.type === "annual" ? ["annual"] : ["quarterly", "ttm"];
    for (const t of types) {
      if (!filter.periodTypes.includes(t)) continue;
      const r = buildRecord(resolver, company, p, t);
      if (r) out.push(r);
    }
  }
  const order = (t: PeriodType) => PERIOD_TYPES.indexOf(t);
  return out.sort(
    (a, b) =>
      b.periodEnd.localeCompare(a.periodEnd) ||
      order(a.periodType) - order(b.periodType),
  );
}
