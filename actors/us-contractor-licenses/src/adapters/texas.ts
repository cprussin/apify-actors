import { join, isoDate, phone, pick, str, zip, type Row } from "../record.js";
import { soqlString } from "../socrata.js";
import { textYearIn, yearOf, type StateAdapter } from "./types.js";

const EXP = "license_expiration_date_mmddccyy";

/** "AUSTIN TX 78757-1234" -> city, state, zip. */
export function parseCityStateZip(v: unknown): {
  city: string | null;
  state: string | null;
  zip: string | null;
} {
  const s = str(v);
  if (!s) return { city: null, state: null, zip: null };
  const m = /^(.*?)\s+([A-Z]{2})\s+(\d{5}(?:-?\d{4})?)$/.exec(s);
  if (!m) return { city: s, state: null, zip: null };
  return { city: str(m[1]), state: m[2]!, zip: zip(m[3]) };
}

/**
 * Texas Department of Licensing and Regulation, "TDLR - All Licenses".
 * https://data.texas.gov/d/7358-krk7
 * Restricted to contractor license types (A/C, electrical, electrical sign,
 * elevator, appliance installation). No issue date or status column:
 * status is derived from the expiration date (MM/DD/YYYY text).
 */
export const texas: StateAdapter = {
  code: "TX",
  stateName: "Texas",
  domain: "data.texas.gov",
  datasetId: "7358-krk7",
  datasetName: "TDLR - All Licenses",
  publisher: "Texas Department of Licensing and Regulation",
  baseWhere: `license_type like '%Contractor%'`,
  typeFields: ["license_type", "license_subtype"],
  cityWhere: (c) =>
    `upper(business_city_state_zip) like ${soqlString(`${c.toUpperCase().replace(/[%_]/g, "")} TX %`)}`,
  zipWhere: (z) =>
    `business_city_state_zip like ${soqlString(`% ${z.replace(/[%_]/g, "")}%`)}`,
  activeWhere: (today) => textYearIn(EXP, yearOf(today), yearOf(today) + 10),
  issuedAfterWhere: () => null,
  order: ":id",
  recordWhere: (r) =>
    `license_number = ${soqlString(r.licenseNumber)}` +
    (r.licenseType ? ` AND license_type = ${soqlString(r.licenseType)}` : ""),
  toRecord(row: Row, today: string) {
    const licenseNumber = pick(row, "license_number");
    const businessName = pick(row, "business_name", "owner_name");
    if (!licenseNumber || !businessName) return null;
    const hasBusinessAddress = !!pick(row, "business_address_line1");
    const loc = parseCityStateZip(
      hasBusinessAddress
        ? row.business_city_state_zip
        : row.mailing_address_city_state_zip,
    );
    const expirationDate = isoDate(row[EXP]);
    const active = expirationDate ? expirationDate >= today : null;
    return {
      businessName,
      licenseNumber,
      licenseType: pick(row, "license_type"),
      licenseTypeCode: pick(row, "license_subtype"),
      specialty: null,
      status: active === null ? null : active ? "ACTIVE" : "EXPIRED",
      active,
      issueDate: null,
      expirationDate,
      address: hasBusinessAddress
        ? join(
            ", ",
            pick(row, "business_address_line1"),
            pick(row, "business_address_line2"),
          )
        : join(
            ", ",
            pick(row, "mailing_address_line1"),
            pick(row, "mailing_address_line2"),
          ),
      city: loc.city,
      addressState: loc.state,
      zip: loc.zip,
      county: pick(row, "business_county", "mailing_address_county"),
      phone: phone(pick(row, "business_telephone", "owner_telephone")),
      principalName: pick(row, "owner_name"),
      bondCompany: null,
      bondAmount: null,
      insuranceCompany: null,
      insuranceAmount: null,
    };
  },
};
