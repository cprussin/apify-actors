/** One normalized contractor license, identical across states. */
export interface LicenseRecord {
  /** Licensing state (USPS code). */
  state: string;
  businessName: string;
  licenseNumber: string;
  licenseType: string | null;
  licenseTypeCode: string | null;
  specialty: string | null;
  status: string | null;
  active: boolean | null;
  issueDate: string | null;
  expirationDate: string | null;
  address: string | null;
  city: string | null;
  /** State of the business address (may differ from `state`). */
  addressState: string | null;
  zip: string | null;
  county: string | null;
  phone: string | null;
  principalName: string | null;
  bondCompany: string | null;
  bondAmount: number | null;
  insuranceCompany: string | null;
  insuranceAmount: number | null;
  sourceDataset: string;
  sourceUrl: string;
  raw?: Row;
}

export type Row = Record<string, unknown>;

export const str = (v: unknown): string | null => {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string" && typeof v !== "number") return null;
  const s = String(v).trim().replace(/\s+/g, " ");
  return s ? s : null;
};

/** First non-empty value among the given row fields. */
export const pick = (row: Row, ...fields: string[]): string | null => {
  for (const f of fields) {
    const v = str(row[f]);
    if (v) return v;
  }
  return null;
};

/** Join non-empty parts with a separator; null when all are empty. */
export const join = (sep: string, ...parts: (string | null)[]): string | null =>
  str(parts.filter(Boolean).join(sep));

/** "2026-09-01T00:00:00.000" or "09/01/2026" -> "2026-09-01". */
export const isoDate = (v: unknown): string | null => {
  const s = str(v);
  if (!s) return null;
  let m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  if (m) return m[1]!;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) return `${m[3]}-${m[1]!.padStart(2, "0")}-${m[2]!.padStart(2, "0")}`;
  return null;
};

/** Money/number text -> number; null when not numeric. */
export const num = (v: unknown): number | null => {
  const s = str(v)?.replace(/[$,]/g, "");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

/** Digits only; null when fewer than 7 digits. */
export const phone = (v: unknown): string | null => {
  const d = str(v)?.replace(/\D/g, "") ?? "";
  return d.length >= 7 ? d : null;
};

/** ZIP+4 without a dash ("064171661") -> "06417-1661". */
export const zip = (v: unknown): string | null => {
  const s = str(v);
  if (!s) return null;
  const m = /^(\d{5})-?(\d{4})$/.exec(s);
  return m ? `${m[1]}-${m[2]}` : s;
};
