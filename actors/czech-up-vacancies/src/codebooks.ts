/**
 * MPSV code lists (číselníky). The small, stable ones are embedded; the
 * large ones (municipalities, districts, CZ-ISCO) are fetched per run from
 * https://data.mpsv.cz/od/soubory/ciselniky/<name>.json.
 */

export const CODEBOOK_BASE = "https://data.mpsv.cz/od/soubory/ciselniky";

/** Kraje: code → [name, NUTS 3]. */
export const REGIONS: Record<string, [string, string]> = {
  "19": ["Hlavní město Praha", "CZ010"],
  "27": ["Středočeský kraj", "CZ020"],
  "35": ["Jihočeský kraj", "CZ031"],
  "43": ["Plzeňský kraj", "CZ032"],
  "51": ["Karlovarský kraj", "CZ041"],
  "60": ["Ústecký kraj", "CZ042"],
  "78": ["Liberecký kraj", "CZ051"],
  "86": ["Královéhradecký kraj", "CZ052"],
  "94": ["Pardubický kraj", "CZ053"],
  "108": ["Kraj Vysočina", "CZ063"],
  "116": ["Jihomoravský kraj", "CZ064"],
  "124": ["Olomoucký kraj", "CZ071"],
  "132": ["Moravskoslezský kraj", "CZ080"],
  "141": ["Zlínský kraj", "CZ072"],
};

export const SHIFTS: Record<string, string> = {
  jednoSm: "Jednosměnný provoz",
  dvouSm: "Dvousměnný provoz",
  triSm: "Třísměnný provoz",
  ctyrSm: "Čtyřsměnný provoz",
  deleneSm: "Dělené směny",
  nepretrzity: "Nepřetržitý provoz",
  nocni: "Noční provoz",
  pruznaPd: "Pružná pracovní doba",
  turnus: "Turnusové služby",
  neurceno: "Neurčeno",
};

export const EDUCATION: Record<string, string> = {
  bezVzdel: "Bez vzdělání",
  neuplZakl: "Neúplné základní",
  zaklPraktSkol: "Základní + praktická škola",
  nizsiStred: "Nižší střední",
  nizsiStredOdbor: "Nižší střední odborné",
  stredOdbor: "Střední odborné bez maturity a bez vyučení",
  stredOdborVyuc: "Střední odborné (vyučen)",
  usoSMatVyuc: "ÚSO (vyučení s maturitou)",
  usv: "ÚSV s maturitou",
  usoSMat: "ÚSO s maturitou (bez vyučení)",
  konz: "Vyšší odborné vzdělání v konzervatoři",
  vyssOdbor: "Vyšší odborné",
  bakal: "VŠ Bakalářské",
  vysoka: "VŠ Magisterské",
  doktor: "VŠ Doktorské (vědecká výchova)",
  ne: "Nezadáno",
};

export const EMPLOYMENT_TYPES: Record<string, string> = {
  dpc: "Dohoda o pracovní činnosti",
  dpp: "Dohoda o provedení práce",
  plny: "Pracovní poměr - plný úvazek",
  sluzebni: "Služební poměr",
  zkraceny: "Pracovní poměr - zkrácený úvazek",
};

export const WORKPLACE_TYPES: Record<string, string> = {
  adrprov: "address",
  obec: "municipality",
  okres: "districts",
  adrvolna: "freeText",
  neurceno: "unspecified",
  celaCR: "nationwide",
};

/** "Kraj/19" → "19". */
export const codeOf = (id: string | null | undefined): string | null =>
  id ? (id.split("/").pop() ?? null) : null;

const fold = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
export { fold };

/** Region code from a code, NUTS 3 code or (partial) name; null if unknown. */
export function regionCode(v: string): string | null {
  const s = fold(v).replace(/^kraj\//, "");
  if (REGIONS[s]) return s;
  for (const [code, [name, nuts]] of Object.entries(REGIONS)) {
    const n = fold(name);
    if (s === nuts.toLowerCase() || s === n) return code;
  }
  const hits = Object.entries(REGIONS).filter(([, [name]]) =>
    fold(name).includes(s),
  );
  return hits.length === 1 ? hits[0]![0] : null;
}

interface RawCodebook {
  polozky?: {
    id?: string;
    nazev?: { cs?: string | null } | null;
    okres?: string | null;
    kraj?: string | null;
  }[];
}

/** Lookups built from the fetched code lists. */
export interface Lookups {
  /** Obec code → [name, okres code]. */
  municipalities: Map<string, [string, string | null]>;
  /** Okres code → [name, kraj code]. */
  districts: Map<string, [string, string | null]>;
  /** CZ-ISCO code → name. */
  isco: Map<string, string>;
}

export const emptyLookups = (): Lookups => ({
  municipalities: new Map(),
  districts: new Map(),
  isco: new Map(),
});

export function buildLookups(raw: {
  obce?: RawCodebook | null;
  okresy?: RawCodebook | null;
  "cz-isco"?: RawCodebook | null;
}): Lookups {
  const l = emptyLookups();
  for (const p of raw.obce?.polozky ?? []) {
    const c = codeOf(p.id);
    if (c && p.nazev?.cs)
      l.municipalities.set(c, [p.nazev.cs, codeOf(p.okres ?? null)]);
  }
  for (const p of raw.okresy?.polozky ?? []) {
    const c = codeOf(p.id);
    if (c && p.nazev?.cs)
      l.districts.set(c, [p.nazev.cs, codeOf(p.kraj ?? null)]);
  }
  for (const p of raw["cz-isco"]?.polozky ?? []) {
    const c = codeOf(p.id);
    if (c && p.nazev?.cs) l.isco.set(c, p.nazev.cs);
  }
  return l;
}

export const FETCHED_CODEBOOKS = ["obce", "okresy", "cz-isco"] as const;
