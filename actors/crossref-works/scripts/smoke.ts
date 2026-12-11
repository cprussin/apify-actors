/**
 * Live smoke test against api.crossref.org (public pool, small limits).
 * 1. The Store prefill input.
 * 2. Retractions, tracked window (yesterday on a first run).
 * 3. New works in Nature (ISSN) since 7 days ago, with cursor paging.
 * Usage: npm run smoke -w actors/crossref-works
 */
import { readFileSync } from "node:fs";
import { CrossrefClient, type WorkRecord } from "../src/crossref.js";
import { normalizeInput, type RawInput } from "../src/input.js";
import { addDays, computeWindow, runWorks } from "../src/run.js";

const schema = JSON.parse(
  readFileSync(new URL("../.actor/input_schema.json", import.meta.url), "utf8"),
) as { properties: Record<string, { prefill?: unknown }> };
const prefill = Object.fromEntries(
  Object.entries(schema.properties)
    .filter(([, p]) => p.prefill !== undefined)
    .map(([k, p]) => [k, p.prefill]),
) as RawInput;

const problems: string[] = [];
const client = new CrossrefClient({ log: console.warn });
const today = new Date().toISOString().slice(0, 10);

async function run(label: string, raw: RawInput, rows?: number) {
  const input = normalizeInput(raw);
  const window = computeWindow(input, null, today);
  const out: WorkRecord[] = [];
  const started = Date.now();
  const before = client.requests;
  const stats = await runWorks(input, window, {
    works: (p) => client.works(p),
    ...(rows ? { pageSize: rows } : {}),
    emit: async (r) => (out.push(r), true),
  });
  console.log(label, {
    input: raw,
    window,
    stats,
    requests: client.requests - before,
    intervalMs: client.intervalMs,
    seconds: (Date.now() - started) / 1000,
  });
  if (!out.length) problems.push(`${label}: no works`);
  for (const r of out) {
    if (!r.doi || !r.type) problems.push(`${label}: bad record ${r.doi}`);
    if ("abstract" in r) problems.push(`${label}: abstract in ${r.doi}`);
  }
  return out;
}

const pre = await run("prefill", prefill);
console.log(JSON.stringify(pre.slice(0, 1), null, 2));
for (const r of pre)
  if (r.publishedDate && r.publishedDate < "2026-10")
    problems.push(`prefill: too old ${r.doi} ${r.publishedDate}`);

const retr = await run("retractions", { mode: "retractions", maxItems: 15 });
console.log(JSON.stringify(retr.slice(0, 1), null, 2));
if (!retr.some((r) => r.retractedDois.length))
  problems.push("retractions: no retractedDois");

const nature = await run(
  "nature-new",
  {
    mode: "newSince",
    issns: ["1476-4687"],
    fromDate: addDays(today, -7),
    maxItems: 12,
  },
  5,
);
if (nature.some((r) => !r.issns.includes("1476-4687")))
  problems.push("nature-new: wrong ISSN");

if (problems.length) {
  console.error("SMOKE FAILED", problems.slice(0, 20));
  process.exit(1);
}
console.log("SMOKE OK");
