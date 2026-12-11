import { isoDate, pick, zip, type Row } from "../record.js";
import { soqlString } from "../socrata.js";
import { startsWith, upperEq, type StateAdapter } from "./types.js";

/** Statuses counted as active (the `active` flag also covers retired/lapsed). */
const ACTIVE = [
  "ACTIVE",
  "ACTIVE IN RENEWAL",
  "ACTIVE UNDER REVIEW",
  "APPROVED",
];

/**
 * Connecticut Department of Consumer Protection, "State Licenses and
 * Credentials". https://data.ct.gov/d/ngch-56tr (public domain)
 * Restricted to contractor credentials: home improvement, new home
 * construction, major, electrical, plumbing, HVAC, sheet metal, fire
 * protection, elevator, demolition, solar and similar.
 */
export const connecticut: StateAdapter = {
  code: "CT",
  stateName: "Connecticut",
  domain: "data.ct.gov",
  datasetId: "ngch-56tr",
  datasetName: "State Licenses and Credentials",
  publisher: "Connecticut Department of Consumer Protection",
  baseWhere: `upper(credential) like '%CONTRACTOR%'`,
  typeFields: ["credential"],
  cityWhere: (c) => upperEq("city", c),
  zipWhere: (z) => startsWith("zip", z),
  activeWhere: () => `status in (${ACTIVE.map(soqlString).join(", ")})`,
  // A few rows carry future issue dates (data-entry errors); drop them here.
  issuedAfterWhere: (d, today) =>
    `issuedate >= ${soqlString(`${d}T00:00:00`)} AND issuedate <= ${soqlString(`${today}T23:59:59`)}`,
  order: "issuedate DESC NULL LAST, :id",
  recordWhere: (r) => `fullcredentialcode = ${soqlString(r.licenseNumber)}`,
  toRecord(row: Row) {
    const licenseNumber = pick(row, "fullcredentialcode", "credentialnumber");
    const name = pick(row, "name");
    const businessName = pick(row, "businessname", "dba") ?? name;
    if (!licenseNumber || !businessName) return null;
    const individual = pick(row, "type") === "INDIVIDUAL";
    return {
      businessName,
      licenseNumber,
      licenseType: pick(row, "credential"),
      licenseTypeCode: pick(row, "credentialtype"),
      specialty: pick(row, "credentialsubcategory"),
      status: pick(row, "status"),
      active: ACTIVE.includes(pick(row, "status") ?? ""),
      issueDate: isoDate(row.issuedate),
      expirationDate: isoDate(row.expirationdate),
      address: pick(row, "address"),
      city: pick(row, "city"),
      addressState: pick(row, "state"),
      zip: zip(row.zip),
      county: null,
      phone: null,
      principalName: individual ? name : null,
      bondCompany: null,
      bondAmount: null,
      insuranceCompany: null,
      insuranceAmount: null,
    };
  },
};
