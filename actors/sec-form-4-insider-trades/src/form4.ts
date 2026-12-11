import {
  child,
  children,
  descendants,
  parseXml,
  text,
  type XmlNode,
} from "./xml.js";

/** SEC Form 4 transaction codes (General Instruction 8). */
export const TRANSACTION_CODES: Record<string, string> = {
  P: "Open market or private purchase",
  S: "Open market or private sale",
  V: "Transaction voluntarily reported earlier than required",
  A: "Grant, award or other acquisition from the issuer",
  D: "Disposition to the issuer",
  F: "Payment of exercise price or tax by delivering securities",
  I: "Discretionary transaction",
  M: "Exercise or conversion of derivative security (exempt)",
  C: "Conversion of derivative security",
  E: "Expiration of short derivative position",
  H: "Expiration (or cancellation) of long derivative position",
  O: "Exercise of out-of-the-money derivative security",
  X: "Exercise of in-the-money or at-the-money derivative security",
  G: "Bona fide gift",
  L: "Small acquisition",
  W: "Acquisition or disposition by will or the laws of descent",
  Z: "Deposit into or withdrawal from voting trust",
  J: "Other acquisition or disposition",
  K: "Equity swap or similar instrument",
  U: "Disposition due to a tender of shares in a change of control",
};

export const ROLES = [
  "director",
  "officer",
  "tenPercentOwner",
  "other",
] as const;
export type Role = (typeof ROLES)[number];

export interface OwnerAddress {
  street: string | null;
  street2: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
}

export interface ReportingOwner {
  cik: string | null;
  name: string | null;
  roles: Role[];
  officerTitle: string | null;
  otherRelationship: string | null;
  address: OwnerAddress | null;
}

export interface Transaction {
  /** "nonDerivative" (stock) or "derivative" (options, RSUs, warrants). */
  table: "nonDerivative" | "derivative";
  securityTitle: string | null;
  transactionDate: string | null;
  deemedExecutionDate: string | null;
  transactionCode: string | null;
  transactionDescription: string | null;
  equitySwapInvolved: boolean | null;
  shares: number | null;
  pricePerShare: number | null;
  /** shares × pricePerShare, when both are reported. */
  value: number | null;
  /** "A" (acquired) or "D" (disposed). */
  acquiredDisposed: string | null;
  sharesOwnedAfter: number | null;
  /** "D" (direct) or "I" (indirect). */
  directOrIndirect: string | null;
  natureOfOwnership: string | null;
  conversionOrExercisePrice: number | null;
  exerciseDate: string | null;
  expirationDate: string | null;
  underlyingSecurityTitle: string | null;
  underlyingShares: number | null;
  footnoteIds: string[];
}

export interface Holding {
  table: "nonDerivative" | "derivative";
  securityTitle: string | null;
  sharesOwned: number | null;
  directOrIndirect: string | null;
  natureOfOwnership: string | null;
  footnoteIds: string[];
}

export interface Form4Record {
  accessionNumber: string;
  formType: string;
  isAmendment: boolean;
  filingDate: string | null;
  periodOfReport: string | null;
  dateOfOriginalSubmission: string | null;
  issuerCik: string | null;
  issuerName: string | null;
  issuerTicker: string | null;
  insiderName: string | null;
  insiderCik: string | null;
  insiderRoles: Role[];
  officerTitle: string | null;
  reportingOwners: ReportingOwner[];
  /** Rule 10b5-1 trading-plan checkbox (filings since April 2023). */
  rule10b51: boolean | null;
  /** Main transaction code: the first open-market P/S, else the first code. */
  primaryCode: string | null;
  sharesPurchased: number;
  purchaseValue: number;
  sharesSold: number;
  saleValue: number;
  /** Non-derivative shares acquired minus disposed, all codes. */
  netShares: number;
  transactionCount: number;
  transactions: Transaction[];
  holdings: Holding[];
  footnotes: Record<string, string>;
  remarks: string | null;
  signatureName: string | null;
  signatureDate: string | null;
  filingUrl: string;
  xmlUrl: string;
}

/** Filing identity from the EDGAR index (search, submissions or daily index). */
export interface FilingRef {
  accessionNumber: string;
  /** Any CIK on the filing without leading zeros (for the archive path). */
  cik: string;
  formType: string;
  filingDate: string | null;
  /** Ownership XML file name; resolved from the filing directory if unknown. */
  xmlFile: string | null;
}

export const stripCik = (cik: string): string =>
  String(Number(cik.replace(/\D/g, "")) || cik);

export const filingDir = (ref: Pick<FilingRef, "accessionNumber" | "cik">) =>
  `https://www.sec.gov/Archives/edgar/data/${ref.cik}/${ref.accessionNumber.replace(/-/g, "")}`;

export function filingUrls(ref: FilingRef & { xmlFile: string }): {
  filingUrl: string;
  xmlUrl: string;
} {
  const dir = filingDir(ref);
  return {
    filingUrl: `${dir}/${ref.accessionNumber}-index.htm`,
    xmlUrl: `${dir}/${ref.xmlFile}`,
  };
}

const num = (s: string | null): number | null => {
  if (s === null) return null;
  const n = Number(s.replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? n : null;
};

const bool = (s: string | null): boolean | null => {
  if (s === null) return null;
  const v = s.toLowerCase();
  if (v === "true" || v === "1") return true;
  if (v === "false" || v === "0") return false;
  return null;
};

/** `<x><value>…</value></x>` text, or `<x>…</x>` when there is no value. */
const val = (node: XmlNode | undefined, ...path: string[]): string | null =>
  text(child(node, ...path), "value") ?? text(node, ...path);

const footnoteIds = (node: XmlNode): string[] => [
  ...new Set(
    descendants(node, "footnoteId")
      .map((f) => f.attrs.id)
      .filter((id): id is string => !!id),
  ),
];

const round = (n: number): number => Math.round(n * 100) / 100;

function parseOwner(o: XmlNode): ReportingOwner {
  const rel = child(o, "reportingOwnerRelationship");
  const roles: Role[] = [];
  if (bool(text(rel, "isDirector"))) roles.push("director");
  if (bool(text(rel, "isOfficer"))) roles.push("officer");
  if (bool(text(rel, "isTenPercentOwner"))) roles.push("tenPercentOwner");
  if (bool(text(rel, "isOther"))) roles.push("other");
  const a = child(o, "reportingOwnerAddress");
  const cik = text(o, "reportingOwnerId", "rptOwnerCik");
  return {
    cik: cik ? stripCik(cik) : null,
    name: text(o, "reportingOwnerId", "rptOwnerName"),
    roles,
    officerTitle: text(rel, "officerTitle"),
    otherRelationship: text(rel, "otherText"),
    address: a
      ? {
          street: text(a, "rptOwnerStreet1"),
          street2: text(a, "rptOwnerStreet2"),
          city: text(a, "rptOwnerCity"),
          state: text(a, "rptOwnerState"),
          zip: text(a, "rptOwnerZipCode"),
        }
      : null,
  };
}

function parseTransaction(
  t: XmlNode,
  table: Transaction["table"],
): Transaction {
  const amounts = child(t, "transactionAmounts");
  const shares = num(val(amounts, "transactionShares"));
  const price = num(val(amounts, "transactionPricePerShare"));
  const code = text(t, "transactionCoding", "transactionCode");
  return {
    table,
    securityTitle: val(t, "securityTitle"),
    transactionDate: val(t, "transactionDate"),
    deemedExecutionDate: val(t, "deemedExecutionDate"),
    transactionCode: code,
    transactionDescription: code ? (TRANSACTION_CODES[code] ?? null) : null,
    equitySwapInvolved: bool(
      text(t, "transactionCoding", "equitySwapInvolved"),
    ),
    shares,
    pricePerShare: price,
    value: shares !== null && price !== null ? round(shares * price) : null,
    acquiredDisposed: val(amounts, "transactionAcquiredDisposedCode"),
    sharesOwnedAfter: num(
      val(t, "postTransactionAmounts", "sharesOwnedFollowingTransaction"),
    ),
    directOrIndirect: val(t, "ownershipNature", "directOrIndirectOwnership"),
    natureOfOwnership: val(t, "ownershipNature", "natureOfOwnership"),
    conversionOrExercisePrice: num(val(t, "conversionOrExercisePrice")),
    exerciseDate: val(t, "exerciseDate"),
    expirationDate: val(t, "expirationDate"),
    underlyingSecurityTitle: val(
      t,
      "underlyingSecurity",
      "underlyingSecurityTitle",
    ),
    underlyingShares: num(
      val(t, "underlyingSecurity", "underlyingSecurityShares"),
    ),
    footnoteIds: footnoteIds(t),
  };
}

function parseHolding(h: XmlNode, table: Holding["table"]): Holding {
  return {
    table,
    securityTitle: val(h, "securityTitle"),
    sharesOwned: num(
      val(h, "postTransactionAmounts", "sharesOwnedFollowingTransaction"),
    ),
    directOrIndirect: val(h, "ownershipNature", "directOrIndirectOwnership"),
    natureOfOwnership: val(h, "ownershipNature", "natureOfOwnership"),
    footnoteIds: footnoteIds(h),
  };
}

/** Parse a Form 4 ownership XML document. Throws if it is not one. */
export function parseForm4(
  xml: string,
  ref: FilingRef & { xmlFile: string },
): Form4Record {
  const doc = parseXml(xml);
  if (doc.name !== "ownershipDocument")
    throw new Error(`Not a Form 4 ownership document (<${doc.name}>).`);
  const formType = text(doc, "documentType") ?? ref.formType;
  const issuerCik = text(doc, "issuer", "issuerCik");
  const owners = children(doc, "reportingOwner").map(parseOwner);
  const first = owners[0];

  const nd = child(doc, "nonDerivativeTable");
  const dt = child(doc, "derivativeTable");
  const transactions = [
    ...children(nd, "nonDerivativeTransaction").map((t) =>
      parseTransaction(t, "nonDerivative"),
    ),
    ...children(dt, "derivativeTransaction").map((t) =>
      parseTransaction(t, "derivative"),
    ),
  ];
  const holdings = [
    ...children(nd, "nonDerivativeHolding").map((h) =>
      parseHolding(h, "nonDerivative"),
    ),
    ...children(dt, "derivativeHolding").map((h) =>
      parseHolding(h, "derivative"),
    ),
  ];

  let sharesPurchased = 0;
  let purchaseValue = 0;
  let sharesSold = 0;
  let saleValue = 0;
  let netShares = 0;
  for (const t of transactions) {
    if (t.table !== "nonDerivative" || t.shares === null) continue;
    if (t.acquiredDisposed === "A") netShares += t.shares;
    if (t.acquiredDisposed === "D") netShares -= t.shares;
    if (t.transactionCode === "P") {
      sharesPurchased += t.shares;
      purchaseValue += t.value ?? 0;
    }
    if (t.transactionCode === "S") {
      sharesSold += t.shares;
      saleValue += t.value ?? 0;
    }
  }
  const codes = transactions.map((t) => t.transactionCode);
  const primaryCode =
    codes.find((c) => c === "P" || c === "S") ??
    codes.find((c) => c !== null) ??
    null;

  const footnotes: Record<string, string> = {};
  for (const f of children(child(doc, "footnotes"), "footnote")) {
    const id = f.attrs.id;
    const t = f.text.replace(/\s+/g, " ").trim();
    if (id && t) footnotes[id] = t;
  }

  return {
    accessionNumber: ref.accessionNumber,
    formType,
    isAmendment: formType.endsWith("/A"),
    filingDate: ref.filingDate,
    periodOfReport: text(doc, "periodOfReport"),
    dateOfOriginalSubmission: text(doc, "dateOfOriginalSubmission"),
    issuerCik: issuerCik ? stripCik(issuerCik) : null,
    issuerName: text(doc, "issuer", "issuerName"),
    issuerTicker:
      text(doc, "issuer", "issuerTradingSymbol")?.toUpperCase() ?? null,
    insiderName: first?.name ?? null,
    insiderCik: first?.cik ?? null,
    insiderRoles: [...new Set(owners.flatMap((o) => o.roles))],
    officerTitle: owners.find((o) => o.officerTitle)?.officerTitle ?? null,
    reportingOwners: owners,
    rule10b51: bool(text(doc, "aff10b5One")),
    primaryCode,
    sharesPurchased,
    purchaseValue: round(purchaseValue),
    sharesSold,
    saleValue: round(saleValue),
    netShares,
    transactionCount: transactions.length,
    transactions,
    holdings,
    footnotes,
    remarks: text(doc, "remarks"),
    signatureName: text(doc, "ownerSignature", "signatureName"),
    signatureDate: text(doc, "ownerSignature", "signatureDate"),
    ...filingUrls(ref),
  };
}
