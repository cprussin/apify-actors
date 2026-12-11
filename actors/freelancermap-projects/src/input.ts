import { TLDS, type Tld } from "./domains.js";

/** Raw actor input, as defined in .actor/input_schema.json. */
export interface RawInput {
  domains?: string[];
  keywords?: string[];
  maxProjects?: number;
  mode?: string;
  includeDetails?: boolean;
}

export type Mode = "all" | "newSinceLastRun";

export interface NormalizedInput {
  domains: Tld[];
  keywords: string[];
  /** Per domain. */
  maxProjects: number;
  mode: Mode;
  includeDetails: boolean;
}

export const DEFAULT_INPUT = {
  domains: [...TLDS],
  keywords: [],
  maxProjects: 10,
  mode: "all",
  includeDetails: true,
} satisfies RawInput;

export const MAX_PER_DOMAIN = 5000;
export const MAX_KEYWORDS = 20;

export class InputError extends Error {}

/** "de", ".de", "freelancermap.de", "https://www.freelancermap.de/projekte" → "de". */
export function parseDomain(value: string): Tld {
  const raw = value.trim().toLowerCase();
  let host = raw.replace(/^\./, "");
  if (host.includes(".") || host.includes("/")) {
    try {
      host = new URL(/^[a-z]+:\/\//.test(host) ? host : `https://${host}`)
        .hostname;
    } catch {
      throw new InputError(`"${value}" is not a freelancermap domain.`);
    }
  }
  const tld = host.replace(/^(www\.)?freelancermap\./, "") as Tld;
  if (!TLDS.includes(tld))
    throw new InputError(
      `"${value}" is not a freelancermap domain. Use de, at, ch or com.`,
    );
  return tld;
}

export function normalizeInput(
  raw: RawInput | null | undefined,
): NormalizedInput {
  const r = { ...DEFAULT_INPUT, ...(raw ?? {}) };
  const list = Array.isArray(r.domains) ? r.domains : [];
  const domains = [
    ...new Set(list.filter((d) => typeof d === "string").map(parseDomain)),
  ];
  if (!domains.length) throw new InputError("Add at least one domain.");
  const keywords = [
    ...new Set(
      (Array.isArray(r.keywords) ? r.keywords : [])
        .filter((k): k is string => typeof k === "string")
        .map((k) => k.trim().replace(/\s+/g, " "))
        .filter(Boolean),
    ),
  ];
  if (keywords.length > MAX_KEYWORDS)
    throw new InputError(`At most ${MAX_KEYWORDS} keywords per run.`);
  if (keywords.some((k) => k.length > 100))
    throw new InputError("Keywords can be at most 100 characters.");
  const max = Number(r.maxProjects);
  if (!Number.isInteger(max) || max < 1 || max > MAX_PER_DOMAIN)
    throw new InputError(`maxProjects must be 1–${MAX_PER_DOMAIN}.`);
  if (r.mode !== "all" && r.mode !== "newSinceLastRun")
    throw new InputError(`mode must be "all" or "newSinceLastRun".`);
  return {
    domains,
    keywords,
    maxProjects: max,
    mode: r.mode,
    includeDetails: r.includeDetails !== false,
  };
}
