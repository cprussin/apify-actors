import { filingUrl } from "./facts.js";
import type { Frame } from "./edgar.js";
import type { MetricDef } from "./metrics.js";

export interface FrameRecord {
  recordType: "frame-row";
  cik: string;
  ticker: string | null;
  companyName: string | null;
  /** Normalized metric key, or the raw tag for a custom tag. */
  metric: string;
  value: number;
  unit: string;
  /** SEC calendar frame, e.g. CY2024, CY2024Q2 or CY2024Q4I. */
  period: string;
  periodStart: string | null;
  periodEnd: string;
  state: string | null;
  country: string | null;
  location: string | null;
  accessionNumber: string;
  filingUrl: string;
  sources: { value: { tag: string; accn: string } };
}

/**
 * "CY2024" / "cy2024q2" / "CY2024Q4I" → canonical frame period for the metric
 * kind: instants need a quarter and an "I" suffix (annual → Q4 end).
 */
export function framePeriod(
  raw: string,
  instant: boolean,
): { period: string; adjusted: boolean } | null {
  const m = /^CY(\d{4})(?:Q([1-4]))?(I)?$/.exec(raw.trim().toUpperCase());
  if (!m) return null;
  const [, year, q] = m;
  if (instant) {
    const period = `CY${year}Q${q ?? "4"}I`;
    return { period, adjusted: !q || !m[3] };
  }
  return { period: `CY${year}${q ? `Q${q}` : ""}`, adjusted: !!m[3] };
}

/** "US-CA" → state CA, country US; "JP-13" → country JP. */
export function parseLoc(loc: string | null | undefined): {
  state: string | null;
  country: string | null;
} {
  if (!loc) return { state: null, country: null };
  const [country, region] = loc.split("-");
  return {
    country: country || null,
    state: country === "US" && region ? region : null,
  };
}

export interface ScreenFilter {
  minValue: number | null;
  maxValue: number | null;
  /** Two-letter US state codes of the business address (e.g. CA, NY). */
  states: string[];
  sortBy: "valueDesc" | "valueAsc" | "name";
}

export interface ScreenMetric {
  key: string;
  unit: string;
  tags: string[];
  taxonomy: string;
}

export const screenMetric = (m: MetricDef): ScreenMetric => ({
  key: m.key,
  unit: m.unit,
  tags: m.tags.map((t) => t.tag),
  taxonomy: "us-gaap",
});

/**
 * Merge frames (one per synonym tag, in priority order): each company keeps
 * the value of its first tag. Then filter and sort.
 */
export function screenFrames(
  frames: (Frame | null)[],
  metric: ScreenMetric,
  filter: ScreenFilter,
  tickers: Map<string, string>,
): FrameRecord[] {
  const byCik = new Map<string, FrameRecord>();
  for (const frame of frames) {
    if (!frame) continue;
    for (const d of frame.data) {
      const cik = String(d.cik);
      if (byCik.has(cik)) continue;
      const { state, country } = parseLoc(d.loc);
      byCik.set(cik, {
        recordType: "frame-row",
        cik,
        ticker: tickers.get(cik) ?? null,
        companyName: d.entityName ?? null,
        metric: metric.key,
        value: d.val,
        unit: metric.unit,
        period: frame.ccp,
        periodStart: d.start ?? null,
        periodEnd: d.end,
        state,
        country,
        location: d.loc ?? null,
        accessionNumber: d.accn,
        filingUrl: filingUrl(cik, d.accn),
        sources: { value: { tag: frame.tag, accn: d.accn } },
      });
    }
  }
  const states = new Set(filter.states);
  const rows = [...byCik.values()].filter(
    (r) =>
      (filter.minValue === null || r.value >= filter.minValue) &&
      (filter.maxValue === null || r.value <= filter.maxValue) &&
      (!states.size || (r.state !== null && states.has(r.state))),
  );
  const cmp: Record<
    ScreenFilter["sortBy"],
    (a: FrameRecord, b: FrameRecord) => number
  > = {
    valueDesc: (a, b) => b.value - a.value,
    valueAsc: (a, b) => a.value - b.value,
    name: (a, b) => (a.companyName ?? "").localeCompare(b.companyName ?? ""),
  };
  return rows.sort(cmp[filter.sortBy]);
}
