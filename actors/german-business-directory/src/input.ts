import {
  doCityUrl,
  gsCityUrl,
  parseStartUrl,
  SOURCES,
  type Source,
  type StartUrl,
} from "./directories.js";

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  categories?: (string | null)[] | string;
  cities?: (string | null)[] | string;
  sources?: (string | null)[] | string;
  startUrls?: (string | { url?: string } | null)[];
  maxItemsPerSearch?: number | string;
  maxItems?: number | string;
  includeDetails?: boolean;
  proxyConfiguration?: Record<string, unknown>;
}

export interface SearchPlan {
  source: Source;
  url: string;
  category: string | null;
  city: string | null;
}

export interface NormalizedInput {
  searches: SearchPlan[];
  /** Detail pages given directly as start URLs. */
  detailUrls: StartUrl[];
  maxItemsPerSearch: number;
  maxItems: number;
  includeDetails: boolean;
  warnings: string[];
}

export const MAX_ITEMS = 10_000;
export const MAX_SEARCHES = 500;

export const DEFAULT_INPUT = {
  categories: ["Friseur"],
  cities: ["Berlin"],
  maxItemsPerSearch: 10,
  maxItems: 100,
} satisfies RawInput;

export class InputError extends Error {}

const list = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\n,]/) : [])
    .map((x) => (typeof x === "string" ? x.trim() : ""))
    .filter(Boolean);

const toInt = (v: unknown, name: string, def: number): number => {
  if (v === undefined || v === null || v === "") return def;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new InputError(`${name} must be a number.`);
  return Math.floor(n);
};

const SOURCE_ALIASES: Record<string, Source> = {
  gelbeseiten: "gelbeseiten",
  "gelbe-seiten": "gelbeseiten",
  "gelbe seiten": "gelbeseiten",
  gs: "gelbeseiten",
  dasoertliche: "dasoertliche",
  "das-oertliche": "dasoertliche",
  "das örtliche": "dasoertliche",
  "das oertliche": "dasoertliche",
  dasörtliche: "dasoertliche",
  oertliche: "dasoertliche",
};

export function normalizeInput(
  raw: RawInput | null | undefined,
): NormalizedInput {
  const given = raw ?? {};
  const startUrls = list(
    (Array.isArray(given.startUrls) ? given.startUrls : []).map((u) =>
      typeof u === "string" ? u : (u?.url ?? ""),
    ),
  );
  const ownSearch =
    list(given.categories).length > 0 ||
    list(given.cities).length > 0 ||
    startUrls.length > 0;
  const r: RawInput = ownSearch
    ? { ...DEFAULT_INPUT, categories: [], cities: [], ...given }
    : { ...DEFAULT_INPUT, ...given };
  const warnings: string[] = [];

  let sources: Source[] = [...SOURCES];
  const rawSources = list(r.sources);
  if (rawSources.length) {
    sources = [];
    for (const s of rawSources) {
      const k = SOURCE_ALIASES[s.toLowerCase()];
      if (!k)
        throw new InputError(
          `Unknown source "${s}". Use: ${SOURCES.join(", ")}.`,
        );
      if (!sources.includes(k)) sources.push(k);
    }
  }

  const categories = list(r.categories);
  const cities = list(r.cities);
  if (categories.length && !cities.length)
    throw new InputError('Add at least one city, e.g. cities: ["Berlin"].');
  if (cities.length && !categories.length)
    throw new InputError(
      'Add at least one category, e.g. categories: ["Friseur"].',
    );

  const searches: SearchPlan[] = [];
  const detailUrls: StartUrl[] = [];
  const seen = new Set<string>();
  const add = (s: SearchPlan) => {
    if (seen.has(s.url)) return;
    seen.add(s.url);
    searches.push(s);
  };

  for (const u of startUrls) {
    const p = parseStartUrl(u);
    if (!p) {
      warnings.push(
        `Skipped start URL "${u}": use a Gelbe Seiten city page (gelbeseiten.de/branchen/<category>/<city>) or entry (gelbeseiten.de/gsbiz/<id>), or a Das Örtliche topic page (dasoertliche.de/Themen/<Category>/<City>.html) or entry.`,
      );
      continue;
    }
    if (p.kind === "detail") {
      if (!detailUrls.some((d) => d.url === p.url)) detailUrls.push(p);
    } else add({ source: p.source, url: p.url, category: null, city: null });
  }

  for (const category of categories)
    for (const city of cities)
      for (const source of sources)
        add({
          source,
          url:
            source === "gelbeseiten"
              ? gsCityUrl(category, city)
              : doCityUrl(category, city),
          category,
          city,
        });

  if (!searches.length && !detailUrls.length)
    throw new InputError(
      [
        ...warnings,
        'Add categories and cities (e.g. categories: ["Friseur"], cities: ["Berlin"]) or start URLs.',
      ].join(" "),
    );
  if (searches.length > MAX_SEARCHES) {
    warnings.push(
      `At most ${MAX_SEARCHES} searches per run; got ${searches.length}, using the first ${MAX_SEARCHES}.`,
    );
    searches.length = MAX_SEARCHES;
  }

  const clamp = (v: unknown, name: string, def: number) => {
    const n = toInt(v, name, def);
    if (n >= 1 && n <= MAX_ITEMS) return n;
    const c = Math.min(MAX_ITEMS, Math.max(1, n));
    warnings.push(`${name} ${n} is out of range (1-${MAX_ITEMS}); using ${c}.`);
    return c;
  };

  return {
    searches,
    detailUrls,
    maxItemsPerSearch: clamp(
      r.maxItemsPerSearch,
      "maxItemsPerSearch",
      DEFAULT_INPUT.maxItemsPerSearch,
    ),
    maxItems: clamp(r.maxItems, "maxItems", DEFAULT_INPUT.maxItems),
    includeDetails: r.includeDetails === true,
    warnings,
  };
}
