/** Form 8-K item codes and titles (Form 8-K General Instructions). */
export const ITEMS: Record<string, string> = {
  "1.01": "Entry into a Material Definitive Agreement",
  "1.02": "Termination of a Material Definitive Agreement",
  "1.03": "Bankruptcy or Receivership",
  "1.04": "Mine Safety: Reporting of Shutdowns and Patterns of Violations",
  "1.05": "Material Cybersecurity Incidents",
  "2.01": "Completion of Acquisition or Disposition of Assets",
  "2.02": "Results of Operations and Financial Condition",
  "2.03":
    "Creation of a Direct Financial Obligation or an Off-Balance Sheet Arrangement",
  "2.04":
    "Triggering Events That Accelerate or Increase a Direct Financial Obligation",
  "2.05": "Costs Associated with Exit or Disposal Activities",
  "2.06": "Material Impairments",
  "3.01": "Notice of Delisting or Failure to Satisfy a Continued Listing Rule",
  "3.02": "Unregistered Sales of Equity Securities",
  "3.03": "Material Modification to Rights of Security Holders",
  "4.01": "Changes in Registrant's Certifying Accountant",
  "4.02": "Non-Reliance on Previously Issued Financial Statements",
  "5.01": "Changes in Control of Registrant",
  "5.02":
    "Departure or Election of Directors or Officers; Compensatory Arrangements",
  "5.03":
    "Amendments to Articles of Incorporation or Bylaws; Change in Fiscal Year",
  "5.04": "Temporary Suspension of Trading Under Employee Benefit Plans",
  "5.05": "Amendments to the Code of Ethics, or Waiver of a Provision",
  "5.06": "Change in Shell Company Status",
  "5.07": "Submission of Matters to a Vote of Security Holders",
  "5.08": "Shareholder Director Nominations",
  "6.01": "ABS Informational and Computational Material",
  "6.02": "Change of Servicer or Trustee",
  "6.03": "Change in Credit Enhancement or Other External Support",
  "6.04": "Failure to Make a Required Distribution",
  "6.05": "Securities Act Updating Disclosure",
  "6.06": "Static Pool",
  "7.01": "Regulation FD Disclosure",
  "8.01": "Other Events",
  "9.01": "Financial Statements and Exhibits",
};

/** Filing identity and index metadata (from search or submissions). */
export interface FilingRef {
  accessionNumber: string;
  /** Any CIK on the filing without leading zeros (for the archive path). */
  cik: string;
  formType: string;
  filingDate: string | null;
  acceptedAt: string | null;
  reportDate: string | null;
  companyName: string | null;
  tickers: string[];
  items: string[];
  state: string | null;
  location: string | null;
  stateOfIncorporation: string | null;
  sic: string | null;
  fileNumber: string | null;
  primaryDocument: string | null;
}

export interface Exhibit {
  /** Exhibit number guessed from the file name, e.g. "99.1". */
  number: string | null;
  description: string | null;
  url: string;
}

export interface EventRecord {
  accessionNumber: string;
  formType: string;
  isAmendment: boolean;
  filingDate: string | null;
  /** EDGAR acceptance time (per-ticker queries only). */
  acceptedAt: string | null;
  /** Date of the earliest event reported. */
  eventDate: string | null;
  cik: string;
  companyName: string | null;
  tickers: string[];
  items: string[];
  itemTitles: string[];
  state: string | null;
  location: string | null;
  stateOfIncorporation: string | null;
  sic: string | null;
  fileNumber: string | null;
  /** Item text from the main document (with includeDetails). */
  text: string | null;
  exhibits: Exhibit[] | null;
  filingUrl: string;
  documentUrl: string | null;
}

export const stripCik = (cik: string): string =>
  String(Number(cik.replace(/\D/g, "")) || cik);

export const filingDir = (ref: Pick<FilingRef, "accessionNumber" | "cik">) =>
  `https://www.sec.gov/Archives/edgar/data/${ref.cik}/${ref.accessionNumber.replace(/-/g, "")}`;

/** Normalize "2.2", "Item 2.02", "202" to "2.02"; null if unknown. */
export function normalizeItem(s: string): string | null {
  const m = /^(?:item\s*)?(\d)\.?(\d{1,2})$/i.exec(s.trim());
  if (!m) return null;
  const code = `${m[1]}.${m[2]!.padStart(2, "0")}`;
  return code in ITEMS ? code : null;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  mdash: "—",
  ndash: "–",
  bull: "•",
};

const decode = (s: string): string =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code =
        e[1] === "x" || e[1] === "X"
          ? parseInt(e.slice(2), 16)
          : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });

const clean = (s: string): string =>
  decode(s.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();

export const MAX_TEXT = 20_000;

/** "ex991.htm" → "99.1", "ex10-1.htm" → "10.1", "ex99.htm" → "99". */
export function exhibitNumber(file: string): string | null {
  const m = /ex(?:hibit)?[-_ ]?(\d+)(?:[-_.](\d+))?/i.exec(file);
  if (!m) return null;
  const a = m[1]!;
  if (m[2]) return `${Number(a)}.${Number(m[2])}`;
  if (a.length >= 3) return `${Number(a.slice(0, -1))}.${a.slice(-1)}`;
  return String(Number(a));
}

/**
 * Extract the item text (from the first "Item N.NN" heading to the
 * signature block) and exhibit links from an 8-K main document.
 */
export function parseDocument(
  html: string,
  dirUrl: string,
  maxText = MAX_TEXT,
): { text: string | null; exhibits: Exhibit[] } {
  const body = html.replace(
    /<(script|style|title|ix:header)\b[^>]*>[\s\S]*?<\/\1>/gi,
    " ",
  );
  // Block-level tags become line breaks so headings stay separated.
  const lines = body
    .replace(/<\/?(p|div|br|tr|li|h\d|table)\b[^>]*>/gi, "\n")
    .split("\n")
    .map(clean)
    .filter(Boolean);
  let all = lines.join("\n");
  const start = all.search(/\bItem\s+\d\.\d{2}\b/i);
  if (start > 0) all = all.slice(start);
  const sig = all.search(/\n\s*SIGNATURES?\s*\n/i);
  if (sig > 0) all = all.slice(0, sig);
  const text = all.trim()
    ? all.length > maxText
      ? `${all.slice(0, maxText)}…`
      : all
    : null;

  const byUrl = new Map<string, string[]>();
  for (const m of body.matchAll(
    /<a\b[^>]*?href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi,
  )) {
    const href = decode(m[1]!.trim());
    if (/^(mailto|javascript):/i.test(href)) continue;
    let url: string;
    try {
      url = new URL(href, `${dirUrl}/`).toString();
    } catch {
      continue;
    }
    if (!url.startsWith(`${dirUrl}/`)) continue;
    const parts = byUrl.get(url) ?? [];
    parts.push(decode(m[2]!.replace(/<[^>]+>/g, "")));
    byUrl.set(url, parts);
  }
  const exhibits = [...byUrl].map(([url, parts]) => {
    const file = url.slice(url.lastIndexOf("/") + 1);
    const description = parts.join("").replace(/\s+/g, " ").trim();
    return {
      number: exhibitNumber(file),
      description: description || null,
      url,
    };
  });
  return { text, exhibits };
}

export function toRecord(
  ref: FilingRef,
  details?: { text: string | null; exhibits: Exhibit[] },
): EventRecord {
  const dir = filingDir(ref);
  const items = ref.items
    .map((i) => normalizeItem(i) ?? i)
    .filter((v, i, a) => a.indexOf(v) === i);
  return {
    accessionNumber: ref.accessionNumber,
    formType: ref.formType,
    isAmendment: ref.formType.endsWith("/A"),
    filingDate: ref.filingDate,
    acceptedAt: ref.acceptedAt,
    eventDate: ref.reportDate,
    cik: ref.cik,
    companyName: ref.companyName,
    tickers: ref.tickers,
    items,
    itemTitles: items.map((i) => ITEMS[i] ?? i),
    state: ref.state,
    location: ref.location,
    stateOfIncorporation: ref.stateOfIncorporation,
    sic: ref.sic,
    fileNumber: ref.fileNumber,
    text: details?.text ?? null,
    exhibits: details?.exhibits ?? null,
    filingUrl: `${dir}/${ref.accessionNumber}-index.htm`,
    documentUrl: ref.primaryDocument ? `${dir}/${ref.primaryDocument}` : null,
  };
}
