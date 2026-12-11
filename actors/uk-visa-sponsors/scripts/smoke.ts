/**
 * Live smoke test against GOV.UK (two GETs: content API + CSV).
 * 1. The Store prefill input (search).
 * 2. B-rated sponsors (search).
 * 3. Changes mode: baseline, then a diff against a doctored copy of the
 *    register (one sponsor removed, one re-rated A→B), all in memory.
 * Usage: npm run smoke -w actors/uk-visa-sponsors
 */
import { readFileSync } from "node:fs";
import { normalizeInput, type RawInput } from "../src/input.js";
import {
  GovUkClient,
  parseRegister,
  type SponsorRecord,
} from "../src/register.js";
import { runRegister } from "../src/run.js";
import { loadSnapshot, saveSnapshot } from "../src/state.js";

const schema = JSON.parse(
  readFileSync(new URL("../.actor/input_schema.json", import.meta.url), "utf8"),
) as { properties: Record<string, { prefill?: unknown }> };
const prefill = Object.fromEntries(
  Object.entries(schema.properties)
    .filter(([, p]) => p.prefill !== undefined)
    .map(([k, p]) => [k, p.prefill]),
) as RawInput;

const problems: string[] = [];
const client = new GovUkClient({ log: console.warn });
const started = Date.now();
const loc = await client.currentCsv();
const csv = await client.download(loc);
console.log("register", {
  loc,
  bytes: csv.length,
  sponsors: parseRegister(csv).size,
  seconds: (Date.now() - started) / 1000,
});

async function search(label: string, raw: RawInput) {
  const out: SponsorRecord[] = [];
  const stats = await runRegister(normalizeInput(raw), {
    locate: async () => loc,
    download: async () => csv,
    emit: async (r) => (out.push(r), true),
  });
  console.log(label, { input: raw, stats });
  if (!out.length) problems.push(`${label}: no sponsors`);
  for (const r of out)
    if (!r.organisationName || !r.routes.length || !r.ratings.length)
      problems.push(`${label}: bad record ${JSON.stringify(r)}`);
  return out;
}

const pre = await search("prefill", prefill);
console.log(JSON.stringify(pre.slice(0, 2), null, 2));
const b = await search("b-rated", { ratings: ["B"], maxItems: 500 });
if (b.some((r) => !r.ratings.includes("B"))) problems.push("b-rated: not B");

// Changes mode against a doctored "previous" register.
const lines = csv.split("\n");
const header = lines[0]!;
const rest = lines.slice(1).filter(Boolean);
const victim = rest.findIndex((l) => l.includes("(A rating),Skilled Worker"));
const removed = rest[victim + 500]!;
const doctored = [
  header,
  ...rest.map((l, i) =>
    i === victim ? l.replace("(A rating)", "(B rating)") : l,
  ),
].join("\n");
// The previous register lacks one row, so it shows up as added (or a route added).
const previous = [header, ...rest.filter((l) => l !== removed)].join("\n");
const mem = new Map<string, unknown>();
const kv = {
  getValue: async <T>(k: string) => (mem.get(k) as T) ?? null,
  setValue: async (k: string, v: unknown) => void mem.set(k, v),
};
const prevLoc = { ...loc, url: "previous", registerDate: "previous" };
const curLoc = { ...loc, url: "current" };
const input = normalizeInput({ mode: "changes" });
const changes: SponsorRecord[] = [];
const deps = (l: typeof loc) => ({
  locate: async () => l,
  download: async (x: typeof loc) =>
    x.url === "previous" ? previous : doctored,
  loadSnapshot: () => loadSnapshot(kv, "smoke"),
  saveSnapshot: (s: Parameters<typeof saveSnapshot>[2]) =>
    saveSnapshot(kv, "smoke", s),
  emit: async (r: SponsorRecord) => (changes.push(r), true),
  log: console.log,
});
const base = await runRegister(input, deps(prevLoc));
const diff = await runRegister(input, deps(curLoc));
console.log("changes", {
  base,
  diff,
  storedBytes: JSON.stringify(mem.get("SNAPSHOT-smoke")).length,
});
console.log(JSON.stringify(changes, null, 2));
const types = changes.map((c) => c.changeType).sort();
if (
  changes.length !== 2 ||
  !types.includes("ratingChanged") ||
  !changes.some((c) => c.downgraded)
)
  problems.push(`changes: expected one addition + one downgrade, got ${types}`);
console.log("memory MB", Math.round(process.memoryUsage().rss / 1e6));

if (problems.length) {
  console.error("SMOKE FAILED", problems.slice(0, 20));
  process.exit(1);
}
console.log("SMOKE OK");
