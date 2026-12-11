import {
  MUNICIPALITIES,
  OCCUPATION_FIELDS,
  REGIONS,
  type TaxonomyRow,
} from "./taxonomy-data.js";

export { MUNICIPALITIES, OCCUPATION_FIELDS, REGIONS };

/** JobTech taxonomy concept ID, e.g. AvNB_uwa_6n6. */
export const CONCEPT_ID = /^[\w-]{4}_[\w-]{3}_[\w-]{3}$/;

/** Lowercase, strip accents and punctuation: "Västra Götalands län" -> "vastra gotalands lan". */
export const fold = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

function resolver(
  rows: readonly TaxonomyRow[],
  extraNames?: (label: string) => string[],
) {
  const byKey = new Map<string, string>();
  for (const [code, id, label] of rows) {
    byKey.set(code.toLowerCase(), id);
    byKey.set(id.toLowerCase(), id);
    byKey.set(fold(label), id);
    for (const n of extraNames?.(label) ?? []) byKey.set(fold(n), id);
  }
  /** Concept ID for a code, concept ID or name; null when unknown. */
  return (value: string): string | null => {
    const v = value.trim();
    return byKey.get(v.toLowerCase()) ?? byKey.get(fold(v)) ?? null;
  };
}

/** Municipality code (0180), concept ID or name (Stockholm) -> concept ID. */
export const municipalityId = resolver(MUNICIPALITIES);

/** Region code (01), concept ID or name (Stockholms län, Stockholm, Skåne) -> concept ID. */
export const regionId = resolver(REGIONS, (label) => {
  const short = label.replace(/\s+län$/, "");
  // "Stockholms län" -> "Stockholm"; "Skåne län" -> "Skåne".
  return [short, short.replace(/s$/, "")];
});

/** Occupation field concept ID or Swedish name (Data/IT) -> concept ID. */
export const occupationFieldId = resolver(OCCUPATION_FIELDS);
