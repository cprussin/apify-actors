import { isoDate, num, phone, pick, zip, type Row } from "../record.js";
import { soqlString } from "../socrata.js";
import {
  startsWith,
  textYearIn,
  upperEq,
  yearOf,
  type StateAdapter,
} from "./types.js";

/** Oldest year a text-date year filter is spelled out for (else client-side). */
const MAX_YEAR_SPAN = 40;

/**
 * Oregon Construction Contractors Board, "CCB Active Licenses".
 * https://data.oregon.gov/d/g77e-6bhs (public domain)
 * Active licenses only, one row per license endorsement (e.g. residential
 * and commercial), with bond and liability insurance. Dates are MM/DD/YYYY
 * text, so date filters run as a year pre-filter plus an exact client check.
 */
export const oregon: StateAdapter = {
  code: "OR",
  stateName: "Oregon",
  domain: "data.oregon.gov",
  datasetId: "g77e-6bhs",
  datasetName: "CCB Active Licenses",
  publisher: "Oregon Construction Contractors Board",
  typeFields: ["endorsement_text", "license_type"],
  cityWhere: (c) => upperEq("city", c),
  zipWhere: (z) => startsWith("zip_code", z),
  issuedAfterWhere(d, today) {
    const from = yearOf(d);
    const to = yearOf(today) + 1;
    if (from > to) return `license_number = ''`;
    return to - from > MAX_YEAR_SPAN
      ? ""
      : textYearIn("orig_regis_date", from, to);
  },
  order: ":id",
  recordWhere: (r) =>
    `license_number = ${soqlString(r.licenseNumber)}` +
    (r.licenseTypeCode
      ? ` AND license_type = ${soqlString(r.licenseTypeCode)}`
      : ""),
  toRecord(row: Row) {
    const licenseNumber = pick(row, "license_number");
    const businessName = pick(row, "full_name");
    if (!licenseNumber || !businessName) return null;
    return {
      businessName,
      licenseNumber,
      licenseType: pick(row, "endorsement_text", "license_type"),
      licenseTypeCode: pick(row, "license_type"),
      specialty: null,
      status: "ACTIVE",
      active: true,
      issueDate: isoDate(row.orig_regis_date),
      expirationDate: isoDate(row.lic_exp_date),
      address: pick(row, "address"),
      city: pick(row, "city"),
      addressState: pick(row, "state"),
      zip: zip(row.zip_code),
      county: pick(row, "county_name"),
      phone: phone(row.phone_number),
      principalName: pick(row, "rmi_name"),
      bondCompany: pick(row, "bond_company"),
      bondAmount: num(row.bond_amount),
      insuranceCompany: pick(row, "ins_company"),
      insuranceAmount: num(row.ins_amount),
    };
  },
};
