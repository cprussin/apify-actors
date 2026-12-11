import { join, isoDate, phone, pick, zip, type Row } from "../record.js";
import { soqlString } from "../socrata.js";
import { startsWith, upperEq, type StateAdapter } from "./types.js";

/**
 * Washington L&I, "L&I Contractor License Data - General".
 * https://data.wa.gov/d/m8qx-ubtq (ODC Public Domain Dedication and License)
 * Construction, electrical, plumbing and elevator contractors, all statuses.
 * `licenseeffectivedate` is the start of the current license term.
 */
export const washington: StateAdapter = {
  code: "WA",
  stateName: "Washington",
  domain: "data.wa.gov",
  datasetId: "m8qx-ubtq",
  datasetName: "L&I Contractor License Data - General",
  publisher: "Washington State Department of Labor & Industries",
  typeFields: [
    "contractorlicensetypecodedesc",
    "specialtycode1desc",
    "specialtycode2desc",
  ],
  cityWhere: (c) => upperEq("city", c),
  zipWhere: (z) => startsWith("zip", z),
  activeWhere: () => `statuscode = 'A'`,
  issuedAfterWhere: (d) =>
    `licenseeffectivedate >= ${soqlString(`${d}T00:00:00`)}`,
  order: "licenseeffectivedate DESC, :id",
  recordWhere: (r) =>
    `contractorlicensenumber = ${soqlString(r.licenseNumber)}`,
  toRecord(row: Row) {
    const licenseNumber = pick(row, "contractorlicensenumber");
    const businessName = pick(row, "businessname");
    if (!licenseNumber || !businessName) return null;
    return {
      businessName,
      licenseNumber,
      licenseType: pick(row, "contractorlicensetypecodedesc"),
      licenseTypeCode: pick(row, "contractorlicensetypecode"),
      specialty: join(
        "; ",
        pick(row, "specialtycode1desc"),
        pick(row, "specialtycode2desc"),
      ),
      status: pick(row, "contractorlicensestatus"),
      active: pick(row, "statuscode") === "A",
      issueDate: isoDate(row.licenseeffectivedate),
      expirationDate: isoDate(row.licenseexpirationdate),
      address: join(", ", pick(row, "address1"), pick(row, "address2")),
      city: pick(row, "city"),
      addressState: pick(row, "state"),
      zip: zip(row.zip),
      county: null,
      phone: phone(row.phonenumber),
      principalName: pick(row, "primaryprincipalname"),
      bondCompany: null,
      bondAmount: null,
      insuranceCompany: null,
      insuranceAmount: null,
    };
  },
};
