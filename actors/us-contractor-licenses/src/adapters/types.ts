import type { LicenseRecord, Row } from "../record.js";
import { resourceUrl, soqlString, type SocrataClient } from "../socrata.js";

export type QueryClient = Pick<SocrataClient, "query">;

/** Filters every adapter applies (server-side where possible). */
export interface SearchFilters {
  activeOnly: boolean;
  licenseTypes: string[];
  cities: string[];
  zipCodes: string[];
  /** YYYY-MM-DD; only licenses issued on or after this date. */
  issuedAfter?: string;
}

/**
 * One state's license dataset. Field names are Socrata API field names.
 * Adding a state = one object implementing this plus a fixture test.
 */
export interface StateAdapter {
  code: string;
  stateName: string;
  domain: string;
  datasetId: string;
  datasetName: string;
  publisher: string;
  /** Always-applied condition (e.g. keep contractor license types only). */
  baseWhere?: string;
  /** Fields matched (OR, substring) by the license type filter. */
  typeFields: string[];
  cityWhere(city: string): string;
  zipWhere(zip: string): string;
  /** Server-side "active only" condition, if the dataset can express it. */
  activeWhere?(today: string): string | null;
  /**
   * Server-side "issued on or after" condition. May be a superset (exact
   * check runs client-side on `issueDate`). Null = dataset has no issue date.
   */
  issuedAfterWhere(date: string, today: string): string | null;
  /** Sort order; ends in `:id` so offset paging is stable. */
  order: string;
  /** Condition selecting exactly this record's source row. */
  recordWhere(rec: LicenseRecord): string;
  /** Map one dataset row to the shared schema; null to skip the row. */
  toRecord(
    row: Row,
    today: string,
  ): Omit<LicenseRecord, "state" | "sourceDataset" | "sourceUrl"> | null;
}

const anyOf = (parts: string[]): string =>
  parts.length === 1 ? parts[0]! : `(${parts.join(" OR ")})`;

/** `upper(field) = 'VALUE'`. */
export const upperEq = (field: string, value: string): string =>
  `upper(${field}) = ${soqlString(value.toUpperCase())}`;

/** `field like 'prefix%'`. */
export const startsWith = (field: string, prefix: string): string =>
  `${field} like ${soqlString(`${prefix.replace(/[%_]/g, "")}%`)}`;

/** `upper(field) like '%TEXT%'`. */
export const containsUpper = (field: string, text: string): string =>
  `upper(${field}) like ${soqlString(`%${text.toUpperCase().replace(/[%_]/g, "")}%`)}`;

/** `field like '%/YYYY'` for each year in [from, to] (MM/DD/YYYY text dates). */
export const textYearIn = (field: string, from: number, to: number): string =>
  anyOf(
    Array.from(
      { length: to - from + 1 },
      (_, i) => `${field} like ${soqlString(`%/${from + i}`)}`,
    ),
  );

/**
 * Build the $where clause. Returns null if a requested filter can't be
 * applied to this dataset (issuedAfter without an issue date).
 */
export function buildWhere(
  adapter: StateAdapter,
  filters: SearchFilters,
  today: string,
): string | null {
  const parts: string[] = [];
  if (adapter.baseWhere) parts.push(`(${adapter.baseWhere})`);
  if (filters.issuedAfter) {
    const w = adapter.issuedAfterWhere(filters.issuedAfter, today);
    if (w === null) return null;
    if (w) parts.push(w);
  }
  if (filters.activeOnly) {
    const w = adapter.activeWhere?.(today);
    if (w) parts.push(w);
  }
  if (filters.licenseTypes.length) {
    parts.push(
      anyOf(
        filters.licenseTypes.flatMap((t) =>
          adapter.typeFields.map((f) => containsUpper(f, t)),
        ),
      ),
    );
  }
  if (filters.cities.length) {
    parts.push(anyOf(filters.cities.map((c) => adapter.cityWhere(c))));
  }
  if (filters.zipCodes.length) {
    parts.push(anyOf(filters.zipCodes.map((z) => adapter.zipWhere(z))));
  }
  return parts.join(" AND ");
}

/** Exact client-side checks for filters the server applies loosely. */
export function matchesFilters(
  rec: Pick<LicenseRecord, "active" | "issueDate">,
  filters: SearchFilters,
): boolean {
  if (filters.activeOnly && rec.active === false) return false;
  if (
    filters.issuedAfter &&
    (!rec.issueDate || rec.issueDate < filters.issuedAfter)
  ) {
    return false;
  }
  return true;
}

export const datasetLabel = (adapter: StateAdapter): string =>
  `${adapter.domain}/${adapter.datasetId} (${adapter.datasetName})`;

/** Complete a record with the fields every state shares. */
export function finishRecord(
  adapter: StateAdapter,
  partial: Omit<LicenseRecord, "state" | "sourceDataset" | "sourceUrl">,
  row: Row,
  includeRaw: boolean,
): LicenseRecord {
  const rec: LicenseRecord = {
    state: adapter.code,
    ...partial,
    sourceDataset: datasetLabel(adapter),
    sourceUrl: "",
  };
  rec.sourceUrl = resourceUrl(adapter.domain, adapter.datasetId, {
    where: adapter.recordWhere(rec),
  });
  if (includeRaw) rec.raw = row;
  return rec;
}

export const yearOf = (isoDate: string): number => Number(isoDate.slice(0, 4));
