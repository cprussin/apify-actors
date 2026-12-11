/**
 * BORME (Boletín Oficial del Registro Mercantil) Section A: the daily
 * sumario from the BOE open-data API and the per-province HTML text pages.
 *
 * GDPR: entries name administrators, sole shareholders, liquidators,
 * judges and insolvency administrators. None of those names leave this
 * module: role-based acts become counts per role, and free text is only
 * kept for acts that describe the company itself (address, object, name).
 */
import { Robots } from "./robots.js";

export const BASE = "https://www.boe.es";
export const ROBOTS_URL = `${BASE}/robots.txt`;
export const USER_AGENT = "spain-borme-acts/1.0 (Apify actor)";
export const ROBOTS_AGENT = "spain-borme-acts";

/** Paths never fetched, whatever robots.txt says. */
const FORBIDDEN_PATHS = ["/diario_borme/xml.php", "/datos/pdfs/"];

export const sumarioUrl = (date: string): string =>
  `${BASE}/datosabiertos/api/borme/sumario/${date.replaceAll("-", "")}`;
export const txtUrl = (id: string): string =>
  `${BASE}/diario_borme/txt.php?id=${encodeURIComponent(id)}`;
/** Day folder, used only to honour whole-day robots removals (never fetched). */
export const dayPath = (date: string): string =>
  `/borme/dias/${date.replaceAll("-", "/")}/`;

// ---------------------------------------------------------------- sumario

export interface SumarioDoc {
  /** e.g. BORME-A-2026-211-03 */
  id: string;
  /** Province, as titled in the sumario, e.g. ALICANTE/ALACANT. */
  province: string;
  htmlUrl: string;
  pdfUrl: string | null;
}

export interface Sumario {
  date: string;
  number: string | null;
  docs: SumarioDoc[];
}

const arr = <T>(v: T | T[] | null | undefined): T[] =>
  v === null || v === undefined ? [] : Array.isArray(v) ? v : [v];

interface RawItem {
  identificador?: string;
  titulo?: string;
  url_html?: string;
  url_pdf?: { texto?: string } | string;
}

/** Section A province documents of a sumario (the alphabetical index excluded). */
export function parseSumario(json: unknown, date: string): Sumario {
  const root = json as {
    data?: {
      sumario?: {
        diario?:
          | {
              numero?: string;
              seccion?: { codigo?: string; item?: RawItem | RawItem[] }[];
            }
          | {
              numero?: string;
              seccion?: { codigo?: string; item?: RawItem | RawItem[] }[];
            }[];
      };
    };
  };
  const diarios = arr(root?.data?.sumario?.diario);
  if (!root?.data?.sumario)
    throw new Error(`Unexpected BORME sumario for ${date}`);
  const docs: SumarioDoc[] = [];
  let number: string | null = null;
  for (const d of diarios) {
    number ??= d.numero ?? null;
    for (const s of arr(d.seccion)) {
      if (s.codigo !== "A") continue;
      for (const it of arr(s.item)) {
        const id = it.identificador ?? "";
        if (!/^BORME-A-\d{4}-\d+-\d+$/.test(id) || /-99$/.test(id)) continue;
        if (/^ÍNDICE|^INDICE/i.test(it.titulo ?? "")) continue;
        const pdf =
          typeof it.url_pdf === "string" ? it.url_pdf : it.url_pdf?.texto;
        docs.push({
          id,
          province: (it.titulo ?? "").trim(),
          htmlUrl: txtUrl(id),
          pdfUrl: pdf ?? null,
        });
      }
    }
  }
  return { date, number, docs };
}

// ---------------------------------------------------------------- text

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  aacute: "á",
  eacute: "é",
  iacute: "í",
  oacute: "ó",
  uacute: "ú",
  Aacute: "Á",
  Eacute: "É",
  Iacute: "Í",
  Oacute: "Ó",
  Uacute: "Ú",
  ntilde: "ñ",
  Ntilde: "Ñ",
  uuml: "ü",
  Uuml: "Ü",
  ccedil: "ç",
  Ccedil: "Ç",
  agrave: "à",
  egrave: "è",
  ograve: "ò",
  Agrave: "À",
  Egrave: "È",
  Ograve: "Ò",
  iuml: "ï",
  ordm: "º",
  ordf: "ª",
  middot: "·",
  euro: "€",
};

export function decodeHtml(s: string): string {
  return s
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const n =
          e[1] === "x" || e[1] === "X"
            ? parseInt(e.slice(2), 16)
            : parseInt(e.slice(1), 10);
        return Number.isFinite(n) ? String.fromCodePoint(n) : m;
      }
      return NAMED[e] ?? m;
    })
    .replace(/\s+/g, " ")
    .trim();
}

/** Accent folding that keeps string length (indices stay valid). */
export function fold(s: string): string {
  return s.replace(/[\u0080-￿]/g, (c) => {
    const base = c.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    return base.length === 1 ? base : c;
  });
}

/** "26.10.26", "6/03/2025" or "7.10.2026" to YYYY-MM-DD. */
export function isoDate(s: string | null | undefined): string | null {
  const m = /(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})\b/.exec(s ?? "");
  if (!m) return null;
  let y = Number(m[3]);
  if (m[3]!.length === 2) y += y > 60 ? 1900 : 2000;
  const mo = Number(m[2]);
  const d = Number(m[1]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** "3.200,00 Euros" to 3200. */
export function parseEuros(s: string | null | undefined): number | null {
  const m = /(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d+))?\s*(?:Euros?|EUR|€)/i.exec(
    s ?? "",
  );
  if (!m) return null;
  const n = Number(`${m[1]!.replaceAll(".", "")}.${m[2] ?? "0"}`);
  return Number.isFinite(n) ? n : null;
}

/** 4-digit CNAE codes mentioned in a text ("CNAE: 6499/6831", "-CNAE 64.21-", "epígrafe 6831 CNAE"). */
export function extractCnae(text: string | null | undefined): string[] {
  const out: string[] = [];
  const t = text ?? "";
  const add = (s: string) => {
    for (const m of s.matchAll(/\b(\d{2})\.?(\d{2})\b/g)) {
      const c = m[1]! + m[2]!;
      if (!out.includes(c)) out.push(c);
    }
  };
  const mentions = [...t.matchAll(/C\.?\s?N\.?\s?A\.?\s?E\.?/g)];
  for (const m of mentions) {
    const before = t.slice(Math.max(0, m.index - 30), m.index);
    const b = /(\d{2}\.?\d{2})\s*(?:del?\s+|-)?\s*$/.exec(before);
    if (b) add(b[1]!);
    const after = t.slice(m.index + m[0].length, m.index + m[0].length + 60);
    const cut = /[A-Za-zÁÉÍÓÚáéíóúñÑ]{2,}/.exec(after);
    add(cut ? after.slice(0, cut.index) : after);
  }
  // A CNAE listing ("CNAE: 47.11 Comercio ... 46.17 Actividades ..."): every dotted code.
  if (mentions.length)
    for (const m of t.matchAll(/(?<![\d.,])(\d{2})\.(\d{2})(?![\d,]|\.\d)/g)) {
      const c = m[1]! + m[2]!;
      if (!out.includes(c)) out.push(c);
    }
  return out;
}

// ---------------------------------------------------------------- acts

export interface ActDef {
  key: string;
  label: string;
  /** Regex source over accent-folded text. */
  re: string;
  /** Matches as a prefix (label followed by more words), not a whole sentence. */
  prefix?: boolean;
  /** Free text of this act describes the company only and is safe to output. */
  keepText?: boolean;
}

export const ACTS: ActDef[] = [
  { key: "constitution", label: "Constitución", re: "Constitucion" },
  { key: "appointments", label: "Nombramientos", re: "Nombramientos" },
  {
    key: "resignations",
    label: "Ceses/Dimisiones",
    re: "Ceses\\s?/\\s?Dimisiones",
  },
  { key: "reelections", label: "Reelecciones", re: "Reelecciones" },
  { key: "revocations", label: "Revocaciones", re: "Revocaciones" },
  {
    key: "bylawAmendments",
    label: "Modificaciones estatutarias",
    re: "Modificaciones estatutarias",
    keepText: true,
  },
  {
    key: "addressChange",
    label: "Cambio de domicilio social",
    re: "Cambio de domicilio social",
    keepText: true,
  },
  {
    key: "nameChange",
    label: "Cambio de denominación social",
    re: "Cambio de denominacion social",
    keepText: true,
  },
  {
    key: "objectChange",
    label: "Cambio de objeto social",
    re: "Cambio de objeto social|Ampliacion del objeto social",
    keepText: true,
  },
  {
    key: "capitalIncrease",
    label: "Ampliación de capital",
    re: "Ampliacion de capital",
    keepText: true,
  },
  {
    key: "capitalReduction",
    label: "Reducción de capital",
    re: "Reduccion de capital",
    keepText: true,
  },
  {
    key: "dissolution",
    label: "Disolución",
    re: "Disolucion",
    keepText: true,
  },
  { key: "extinction", label: "Extinción", re: "Extincion" },
  {
    key: "soleShareholderDeclaration",
    label: "Declaración de unipersonalidad",
    re: "Declaracion de unipersonalidad",
  },
  {
    key: "soleShareholderLoss",
    label: "Pérdida del caracter de unipersonalidad",
    re: "Perdida del caracter de unipersonalidad",
  },
  {
    key: "soleShareholderChange",
    label: "Cambio de identidad del socio único",
    re: "Cambio de identidad del socio unico",
  },
  {
    key: "soleShareholderCompany",
    label: "Sociedad unipersonal",
    re: "Sociedad unipersonal",
  },
  {
    key: "insolvency",
    label: "Situación concursal",
    re: "Situacion concursal",
  },
  {
    key: "merger",
    label: "Fusión",
    re: "Fusion por (?:absorcion|union)",
    prefix: true,
    keepText: true,
  },
  {
    key: "spinOff",
    label: "Escisión",
    re: "Escision (?:parcial|total)|Segregacion",
    prefix: true,
    keepText: true,
  },
  {
    key: "transformation",
    label: "Transformación de sociedad",
    re: "Transformacion de sociedad",
    keepText: true,
  },
  {
    key: "globalTransfer",
    label: "Cesión global de activo y pasivo",
    re: "Cesion global de activo y pasivo",
    keepText: true,
  },
  {
    key: "accountsNotApproved",
    label: "Artículo 378.5 RRM (cuentas no aprobadas)",
    re: "Articulo 378\\.5 del Reglamento del Registro Mercantil",
  },
  {
    key: "registryClosure",
    label: "Cierre provisional hoja registral",
    re: "Cierre provisional",
    prefix: true,
    keepText: true,
  },
  {
    key: "registryReopening",
    label: "Reapertura hoja registral",
    re: "Reapertura hoja registral",
  },
  {
    key: "exOfficioCancellation",
    label: "Cancelaciones de oficio de nombramientos",
    re: "Cancelaciones de oficio de nombramientos",
  },
  {
    key: "website",
    label: "Página web de la sociedad",
    re: "Pagina web de la sociedad",
    keepText: true,
  },
  {
    key: "durationChange",
    label: "Modificación de duración",
    re: "Modificacion de duracion",
    keepText: true,
  },
  {
    key: "powersModification",
    label: "Modificación de poderes",
    re: "Modificacion de poderes",
  },
  {
    key: "reactivation",
    label: "Reactivación de la sociedad",
    re: "Reactivacion de la sociedad",
    prefix: true,
  },
  {
    key: "capitalPayment",
    label: "Desembolso de dividendos pasivos",
    re: "Desembolso de dividendos pasivos",
    keepText: true,
  },
  {
    key: "bondIssue",
    label: "Emisión de obligaciones",
    re: "Emision de obligaciones",
    keepText: true,
  },
  {
    key: "branch",
    label: "Sucursal",
    re: "(?:Apertura|Cierre) de sucursal",
    prefix: true,
    keepText: true,
  },
  {
    key: "adaptation",
    label: "Adaptación",
    re: "Adaptacion (?:Ley|a la Ley)|Adaptada segun",
    prefix: true,
  },
  {
    key: "firstRegistration",
    label: "Primera inscripción",
    re: "Primera inscripcion",
    prefix: true,
  },
  {
    key: "uncollectibleCredit",
    label: "Crédito incobrable",
    re: "Credito incobrable",
  },
  { key: "correction", label: "Fe de erratas", re: "Fe de erratas" },
  {
    key: "otherConcepts",
    label: "Otros conceptos",
    re: "Otros conceptos",
  },
];

export const ACT_KEYS = ACTS.map((a) => a.key);
const ACT_BY_KEY = new Map(ACTS.map((a) => [a.key, a]));

const ACT_RE = new RegExp(
  `(?:^|(?<=\\.)\\s+)(?:${ACTS.map(
    (a) => `(?<${a.key}>${a.re})${a.prefix ? "\\b" : "(?=\\s*[.:])"}`,
  ).join("|")})`,
  "g",
);

export interface ActSegment {
  key: string;
  label: string;
  /** Text after the label, without the label and trailing period. */
  text: string;
}

/** Splits an entry paragraph (without "Datos registrales") into acts. */
export function splitActs(text: string): ActSegment[] {
  const folded = fold(text);
  const hits: { key: string; start: number; end: number }[] = [];
  for (const m of folded.matchAll(ACT_RE)) {
    const key = Object.entries(m.groups ?? {}).find(([, v]) => v)?.[0];
    if (!key) continue;
    const lead = m[0].length - m[0].trimStart().length;
    const start = m.index + lead;
    const def = ACT_BY_KEY.get(key)!;
    hits.push({
      key,
      start,
      // Prefix labels keep their own words (e.g. "Cierre provisional ... Art.485").
      end: def.prefix ? start : m.index + m[0].length,
    });
  }
  return hits.map((h, i) => {
    const def = ACT_BY_KEY.get(h.key)!;
    const raw = text.slice(h.end, hits[i + 1]?.start ?? text.length);
    return {
      key: h.key,
      label: def.label,
      text: raw
        .replace(/^\s*[.:]\s*/, "")
        .replace(/[\s.]+$/, "")
        .trim(),
    };
  });
}

/**
 * Role counts in an appointments-style act ("Adm. Solid.: A;B. Consejero: C.").
 * Role labels contain lowercase letters; names are upper case. Returns
 * {role: count}; names are discarded.
 */
export function countRoles(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  // Separators between label words are mandatory, so this cannot backtrack
  // exponentially on long upper-case name lists.
  const W = "A-Za-zÁÉÍÓÚáéíóúñÑ";
  const re = new RegExp(
    `(?:^|(?<=\\.)\\s+)([A-ZÁÉÍÓÚ][${W}]*(?:(?:\\.\\s?|\\s)[${W}]+){0,5}\\.?)\\s*:\\s*`,
    "g",
  );
  const labels: { index: number; end: number; role: string }[] = [];
  for (const m of text.matchAll(re)) {
    // Drop leading upper-case tokens (the tail of a name, e.g. "S.L. Consejero").
    const first = [...m[1]!.matchAll(/[^\s.]+/g)].find((w) =>
      /[a-záéíóúñ]/.test(w[0]),
    );
    if (!first) continue;
    labels.push({
      index: m.index,
      end: m.index + m[0].length,
      role: m[1]!.slice(first.index).trim(),
    });
  }
  labels.forEach((m, i) => {
    const role = m.role;
    const value = text.slice(m.end, labels[i + 1]?.index ?? text.length);
    const n = value
      .replace(/[\s.]+$/, "")
      .split(";")
      .filter((s) => s.trim()).length;
    if (n) out[role] = (out[role] ?? 0) + n;
  });
  return out;
}

const sum = (r: Record<string, number>): number =>
  Object.values(r).reduce((a, b) => a + b, 0);

// ---------------------------------------------------------------- entries

export interface Registry {
  tomo: string | null;
  folio: string | null;
  section: string | null;
  sheet: string | null;
  inscription: string | null;
  date: string | null;
}

export interface Insolvency {
  procedure: string | null;
  final: boolean | null;
  resolutionDate: string | null;
  resolution: string | null;
  court: string | null;
}

export interface ParsedEntry {
  entryNumber: number;
  companyName: string;
  legalForm: string | null;
  inLiquidation: boolean;
  actKeys: string[];
  actTypes: string[];
  acts: { key: string; label: string; details: string | null }[];
  operationsStartDate: string | null;
  objectSocial: string | null;
  cnae: string[];
  address: string | null;
  postalCode: string | null;
  municipality: string | null;
  capitalEur: number | null;
  newAddress: string | null;
  newName: string | null;
  newObjectSocial: string | null;
  capitalIncreaseEur: number | null;
  capitalReductionEur: number | null;
  resultingCapitalEur: number | null;
  dissolutionType: string | null;
  appointments: number;
  appointmentsByRole: Record<string, number>;
  resignations: number;
  resignationsByRole: Record<string, number>;
  reelections: number;
  revocations: number;
  insolvency: Insolvency[];
  registry: Registry;
}

export interface ActRecord extends ParsedEntry {
  province: string;
  bormeDate: string;
  bormeNumber: string | null;
  bormeId: string;
  sourceUrl: string;
  pdfUrl: string | null;
  scrapedAt: string;
}

const LEGAL_FORMS: [RegExp, string][] = [
  [/\bS\.?\s?L\.?\s?U\.?$|SOCIEDAD LIMITADA UNIPERSONAL$/, "SLU"],
  [/\bS\.?\s?A\.?\s?U\.?$|SOCIEDAD ANONIMA UNIPERSONAL$/, "SAU"],
  [/\bS\.?\s?L\.?\s?P\.?$|SOCIEDAD LIMITADA PROFESIONAL$/, "SLP"],
  [/\bS\.?\s?L\.?\s?L\.?$|SOCIEDAD LIMITADA LABORAL$/, "SLL"],
  [/\bS\.?\s?L\.?\s?N\.?\s?E\.?$|NUEVA EMPRESA$/, "SLNE"],
  [/\bS\.?\s?A\.?\s?L\.?$|SOCIEDAD ANONIMA LABORAL$/, "SAL"],
  [/\bS\.?\s?C\.?\s?C\.?\s?L\.?$|COOPERATIVA|\bS\.?\s?COOP\b/, "COOP"],
  [
    /\bS\.?\s?L\.?$|SOCIEDAD LIMITADA$|SOCIEDAD DE RESPONSABILIDAD LIMITADA$/,
    "SL",
  ],
  [/\bS\.?\s?A\.?$|SOCIEDAD ANONIMA$/, "SA"],
  [/\bS\.?\s?R\.?\s?C\.?$|SOCIEDAD REGULAR COLECTIVA$/, "SRC"],
  [/\bS\.?\s?COM\.?$|COMANDITARIA/, "SCOM"],
  [/AGRUPACION DE INTERES ECONOMICO$|\bA\.?\s?I\.?\s?E\.?$/, "AIE"],
];

export function legalForm(name: string): {
  form: string | null;
  inLiquidation: boolean;
} {
  let n = fold(name)
    .toUpperCase()
    .replace(/[.,\s]+$/, "");
  const inLiquidation = /\bEN LIQUIDACION$/.test(n);
  n = n.replace(/\s*\bEN LIQUIDACION$/, "").replace(/[.,\s]+$/, "");
  for (const [re, form] of LEGAL_FORMS)
    if (re.test(n)) return { form, inLiquidation };
  return { form: null, inLiquidation };
}

export function parseRegistry(text: string): Registry {
  const f = (re: RegExp) => re.exec(text)?.[1]?.trim() || null;
  return {
    tomo: f(/\bT\s+([^,]+?)\s*,/),
    folio: f(/\bF\s+([^,]+?)\s*,/),
    section: f(/\bS\s+([^,]+?)\s*,/),
    sheet: f(/\bH\s+([^,]+?)\s*,/),
    inscription: f(/\bI\/A\s+([^\s(,]+)/),
    date: isoDate(/\(\s*([\d./-]+)\s*\)/.exec(text)?.[1]),
  };
}

/** Content of the trailing (balanced) parenthesized group: "X (CAMPELLO (EL))" -> "CAMPELLO (EL)". */
export function lastParenthesized(s: string): string | null {
  const t = s.trimEnd();
  if (!t.endsWith(")")) return null;
  let depth = 0;
  for (let i = t.length - 1; i >= 0; i--) {
    if (t[i] === ")") depth += 1;
    else if (t[i] === "(" && --depth === 0)
      return t.slice(i + 1, -1).trim() || null;
  }
  return null;
}

function splitAddress(addr: string | null): {
  postalCode: string | null;
  municipality: string | null;
} {
  if (!addr) return { postalCode: null, municipality: null };
  const pc = /\b(\d{5})\b(?!.*\b\d{5}\b)/.exec(addr)?.[1] ?? null;
  return { postalCode: pc, municipality: lastParenthesized(addr) };
}

const field = (text: string, label: string, next: string[]): string | null => {
  const f = fold(text);
  const start = f.indexOf(`${label}:`);
  if (start < 0) return null;
  const from = start + label.length + 1;
  let end = text.length;
  for (const n of next) {
    const i = f.indexOf(`. ${n}:`, from);
    if (i >= 0 && i < end) end = i;
  }
  const v = text
    .slice(from, end)
    .replace(/[\s.]+$/, "")
    .trim();
  return v || null;
};

function parseInsolvency(text: string): Insolvency {
  const f = fold(text);
  const proc = /Procedimiento concursal\s+([^\s.]+(?:\.\d+)?)/.exec(f);
  const firm = /FIRME:\s*(Si|No)/i.exec(f);
  const date = /Fecha de resolucion\s+([\d/.-]+)/.exec(f);
  let resolution: string | null = null;
  if (date) {
    const from = date.index + date[0].length;
    const j = f.indexOf("Juzgado:", from);
    resolution =
      text
        .slice(from, j >= 0 ? j : undefined)
        .replace(/^[\s.]+|[\s.]+$/g, "")
        .split(/\.\s+(?=Administrador Concursal|Juez:)/)[0]!
        .trim() || null;
  }
  let court: string | null = null;
  const c = /Juzgado:\s*(?:num\.\s*\d+\s*)?/.exec(f);
  if (c) {
    const from = c.index + c[0].length;
    const ends = [". Juez:", ". Administrador Concursal"]
      .map((s) => f.indexOf(s, from))
      .filter((i) => i >= 0);
    court =
      text
        .slice(from, ends.length ? Math.min(...ends) : undefined)
        .replace(/[\s.]+$/, "")
        .trim() || null;
  }
  return {
    procedure: proc?.[1] ?? null,
    final: firm ? firm[1]!.toLowerCase() === "si" : null,
    resolutionDate: isoDate(date?.[1]),
    resolution,
    court,
  };
}

/** Parses one entry (heading + paragraph text, entities decoded). */
export function parseEntry(heading: string, body: string): ParsedEntry | null {
  const h = /^\s*(\d+)\s*-\s*(.+?)\.?\s*$/.exec(heading);
  if (!h) return null;
  const companyName = h[2]!.trim();
  const reg = fold(body).lastIndexOf("Datos registrales");
  const actsText = reg >= 0 ? body.slice(0, reg) : body;
  const registry = parseRegistry(reg >= 0 ? body.slice(reg) : "");
  const segs = splitActs(actsText);
  const lf = legalForm(companyName);

  const e: ParsedEntry = {
    entryNumber: Number(h[1]),
    companyName,
    legalForm: lf.form,
    inLiquidation: lf.inLiquidation,
    actKeys: [],
    actTypes: [],
    acts: [],
    operationsStartDate: null,
    objectSocial: null,
    cnae: [],
    address: null,
    postalCode: null,
    municipality: null,
    capitalEur: null,
    newAddress: null,
    newName: null,
    newObjectSocial: null,
    capitalIncreaseEur: null,
    capitalReductionEur: null,
    resultingCapitalEur: null,
    dissolutionType: null,
    appointments: 0,
    appointmentsByRole: {},
    resignations: 0,
    resignationsByRole: {},
    reelections: 0,
    revocations: 0,
    insolvency: [],
    registry,
  };

  const merge = (
    into: Record<string, number>,
    from: Record<string, number>,
  ) => {
    for (const [k, v] of Object.entries(from)) into[k] = (into[k] ?? 0) + v;
  };

  for (const s of segs) {
    const def = ACT_BY_KEY.get(s.key)!;
    if (!e.actKeys.includes(s.key)) {
      e.actKeys.push(s.key);
      e.actTypes.push(s.label);
    }
    e.acts.push({
      key: s.key,
      label: s.label,
      details: def.keepText && s.text ? s.text : null,
    });
    switch (s.key) {
      case "constitution": {
        const fields = [
          "Comienzo de operaciones",
          "Objeto social",
          "Domicilio",
          "Capital",
        ];
        e.operationsStartDate = isoDate(
          field(s.text, "Comienzo de operaciones", fields),
        );
        e.objectSocial = field(s.text, "Objeto social", fields);
        e.address = field(s.text, "Domicilio", fields);
        e.capitalEur = parseEuros(field(s.text, "Capital", fields));
        break;
      }
      case "appointments":
        merge(e.appointmentsByRole, countRoles(s.text));
        break;
      case "resignations":
        merge(e.resignationsByRole, countRoles(s.text));
        break;
      case "reelections":
        e.reelections += sum(countRoles(s.text));
        break;
      case "revocations":
        e.revocations += sum(countRoles(s.text));
        break;
      case "addressChange":
        e.newAddress = s.text || null;
        break;
      case "nameChange":
        e.newName = s.text.replace(/^Nueva denominaci[oó]n:\s*/i, "") || null;
        break;
      case "objectChange":
        e.newObjectSocial = s.text || null;
        break;
      case "capitalIncrease":
      case "capitalReduction": {
        const fields = [
          "Capital",
          "Importe reduccion",
          "Resultante Suscrito",
          "Resultante Desembolsado",
        ];
        const amount = parseEuros(
          field(
            s.text,
            s.key === "capitalIncrease" ? "Capital" : "Importe reduccion",
            fields,
          ) ?? field(s.text, "Capital", fields),
        );
        if (s.key === "capitalIncrease") e.capitalIncreaseEur = amount;
        else e.capitalReductionEur = amount;
        e.resultingCapitalEur =
          parseEuros(field(s.text, "Resultante Suscrito", fields)) ??
          e.resultingCapitalEur;
        break;
      }
      case "dissolution":
        e.dissolutionType = s.text || null;
        break;
      case "insolvency":
        e.insolvency.push(parseInsolvency(s.text));
        break;
    }
  }
  e.appointments = sum(e.appointmentsByRole);
  e.resignations = sum(e.resignationsByRole);
  e.cnae = extractCnae(
    [e.objectSocial, e.newObjectSocial].filter(Boolean).join(" "),
  );
  const target = e.address ?? e.newAddress;
  Object.assign(e, splitAddress(target));
  return e;
}

/** All entries of a Section A province page (txt.php HTML). */
export function parsePage(html: string): ParsedEntry[] {
  const start = html.indexOf('<div id="textoxslt"');
  const end = html.indexOf("<!-- #textoxslt -->", start);
  const body =
    start >= 0 ? html.slice(start, end > start ? end : undefined) : html;
  const out: ParsedEntry[] = [];
  const parts = body.split(/<h5\b[^>]*>/i).slice(1);
  for (const part of parts) {
    const close = part.search(/<\/h5>/i);
    if (close < 0) continue;
    const heading = decodeHtml(part.slice(0, close));
    const paras = [...part.slice(close).matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
      .map((m) => decodeHtml(m[1]!))
      .filter(Boolean);
    const e = parseEntry(heading, paras.join(" "));
    if (e) out.push(e);
  }
  return out;
}

// ---------------------------------------------------------------- client

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
  ) {
    super(`HTTP ${status} from ${url}`);
  }
}

export class RobotsDisallowedError extends Error {
  constructor(readonly url: string) {
    super(`Disallowed by robots.txt: ${url}`);
  }
}

export type FetchLike = (
  url: string,
  init: { headers: Record<string, string>; signal?: AbortSignal },
) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export interface ClientOptions {
  fetch?: FetchLike;
  maxRetries?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
  /** Pause after every request (politeness). */
  delayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  log?: (msg: string) => void;
}

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

/** Sequential, robots-aware BOE client. */
export class BormeClient {
  private readonly fetch: FetchLike;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly timeoutMs: number;
  private readonly delayMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly log: (msg: string) => void;
  robots: Robots | null = null;
  requests = 0;

  constructor(opts: ClientOptions = {}) {
    this.fetch = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.maxRetries = opts.maxRetries ?? 4;
    this.baseDelayMs = opts.baseDelayMs ?? 1500;
    this.timeoutMs = opts.timeoutMs ?? 60_000;
    this.delayMs = opts.delayMs ?? 500;
    this.sleep =
      opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.log = opts.log ?? (() => {});
  }

  /** Whether a URL (or bare path) may be fetched under the loaded robots.txt. */
  allowed(urlOrPath: string): boolean {
    const u = new URL(urlOrPath, BASE);
    const path = u.pathname + u.search;
    if (FORBIDDEN_PATHS.some((p) => u.pathname.startsWith(p))) return false;
    if (!this.robots) return false;
    return this.robots.isAllowed(path);
  }

  /**
   * Loads robots.txt: 2xx = parse, 4xx = allow all. 5xx or unreachable =
   * disallow all and throw, so a run never proceeds without it.
   */
  async loadRobots(): Promise<Robots> {
    this.robots = Robots.disallowAll();
    let res: { status: number; body: string };
    try {
      res = await this.request(ROBOTS_URL, "text/plain");
    } catch (e) {
      throw new Error(
        `robots.txt unreachable (${(e as Error).message}); nothing fetched.`,
        { cause: e },
      );
    }
    if (res.status >= 200 && res.status < 300)
      this.robots = Robots.parse(res.body, ROBOTS_AGENT);
    else if (res.status >= 400 && res.status < 500)
      this.robots = Robots.allowAll();
    else
      throw new Error(
        `robots.txt returned HTTP ${res.status}; nothing fetched.`,
      );
    return this.robots;
  }

  private async request(
    url: string,
    accept: string,
  ): Promise<{ status: number; body: string }> {
    let attempt = 0;
    for (;;) {
      this.requests += 1;
      let error: Error;
      let retryAfterMs: number | undefined;
      try {
        const res = await this.fetch(url, {
          headers: { accept, "user-agent": USER_AGENT },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        const body = await res.text();
        await this.sleep(this.delayMs);
        if (res.ok || !RETRYABLE.has(res.status))
          return { status: res.status, body };
        error = new HttpError(res.status, url);
        const ra = Number(res.headers.get("retry-after"));
        if (ra > 0) retryAfterMs = Math.min(120_000, ra * 1000);
      } catch (e) {
        error = e instanceof Error ? e : new Error(String(e));
      }
      if (attempt >= this.maxRetries) throw error;
      const delay =
        retryAfterMs ??
        this.baseDelayMs * 2 ** attempt * (0.75 + Math.random() * 0.5);
      attempt += 1;
      this.log(
        `Request failed (${error.message.slice(0, 120)}); retry ${attempt}/${this.maxRetries} in ${Math.round(delay)}ms`,
      );
      await this.sleep(delay);
    }
  }

  /** GET a robots-allowed URL; null on 404. */
  async get(url: string, accept: string): Promise<string | null> {
    if (!this.allowed(url)) throw new RobotsDisallowedError(url);
    const { status, body } = await this.request(url, accept);
    if (status === 404) return null;
    if (status < 200 || status >= 300) throw new HttpError(status, url);
    return body;
  }

  /** The day's sumario, or null when no BORME was published (404). */
  async sumario(date: string): Promise<Sumario | null> {
    const body = await this.get(sumarioUrl(date), "application/json");
    if (body === null) return null;
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      // A non-JSON body (XML error document) means no sumario.
      if (/<code>404<\/code>/.test(body)) return null;
      throw new Error(
        `Unexpected sumario body for ${date}: ${body.slice(0, 200)}`,
      );
    }
    return parseSumario(json, date);
  }

  async page(doc: SumarioDoc): Promise<ParsedEntry[] | null> {
    const html = await this.get(doc.htmlUrl, "text/html");
    return html === null ? null : parsePage(html);
  }
}
