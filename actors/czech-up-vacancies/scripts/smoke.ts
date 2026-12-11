/**
 * Live smoke test against the real MPSV feed (no Apify platform).
 * 1. The Store prefill input (early stop after a few items).
 * 2. A filtered delta pull (Praha, last 3 days, min salary).
 * 3. A full scan with an impossible filter: time and peak memory of
 *    streaming the whole file.
 * Usage: NODE_USE_ENV_PROXY=1 npm run smoke -w actors/czech-up-vacancies
 */
import { readFileSync } from "node:fs";
import { buildLookups, FETCHED_CODEBOOKS } from "../src/codebooks.js";
import { checkRobots, fetchCodebook, streamFeed } from "../src/http.js";
import { normalizeInput, type RawInput } from "../src/input.js";
import type { VacancyRecord } from "../src/mpsv.js";
import { monthlySalary, runVacancies } from "../src/run.js";

const schema = JSON.parse(
  readFileSync(new URL("../.actor/input_schema.json", import.meta.url), "utf8"),
) as { properties: Record<string, { prefill?: unknown }> };
const prefill = Object.fromEntries(
  Object.entries(schema.properties)
    .filter(([, p]) => p.prefill !== undefined)
    .map(([k, p]) => [k, p.prefill]),
) as RawInput;

const problems: string[] = [];
if (!(await checkRobots())) throw new Error("robots.txt disallows the feed");

const books = await Promise.all(FETCHED_CODEBOOKS.map(fetchCodebook));
const lookups = buildLookups(
  Object.fromEntries(FETCHED_CODEBOOKS.map((n, i) => [n, books[i]])) as never,
);
console.log("code lists", {
  municipalities: lookups.municipalities.size,
  districts: lookups.districts.size,
  isco: lookups.isco.size,
});

let peakRss = 0;
const timer = setInterval(() => {
  peakRss = Math.max(peakRss, process.memoryUsage().rss);
}, 50);

async function run(label: string, raw: RawInput) {
  const input = normalizeInput(raw);
  const out: VacancyRecord[] = [];
  const started = Date.now();
  const download = { bytes: 0 };
  peakRss = process.memoryUsage().rss;
  const stats = await runVacancies(input, {
    lookups,
    feed: streamFeed(download),
    emit: async (r) => (out.push(r), true),
  });
  console.log(label, {
    input: raw,
    stats,
    jsonMB: +(download.bytes / 1e6).toFixed(1),
    seconds: (Date.now() - started) / 1000,
    peakRssMB: Math.round(peakRss / 1e6),
  });
  for (const r of out) {
    if (!r.id || !r.referenceNumber || !r.title || !r.changedAt)
      problems.push(`${label}: bad record ${JSON.stringify(r)}`);
    if (input.changedSince && r.changedAt! < input.changedSince)
      problems.push(`${label}: too old ${r.id} ${r.changedAt}`);
    if (input.regions.length && !input.regions.includes(r.regionCode ?? ""))
      problems.push(`${label}: wrong region ${r.id} ${r.regionCode}`);
    if (input.minSalary && (monthlySalary(r) ?? 0) < input.minSalary)
      problems.push(`${label}: salary ${r.id}`);
  }
  return { out, stats };
}

const pre = await run("prefill", prefill);
if (!pre.out.length) problems.push("prefill: no vacancies");
console.log(JSON.stringify(pre.out.slice(0, 2), null, 2));
const named = pre.out.filter((r) => r.iscoName && r.municipality).length;
if (named < pre.out.length / 2)
  problems.push(`prefill: only ${named} records with ISCO/municipality names`);

const delta = await run("delta", {
  regions: ["19"],
  changedSince: "3 days",
  minSalary: 30000,
  maxItems: 300,
});
if (!delta.out.length) problems.push("delta: no vacancies");

const full = await run("full scan", { keywords: ["zzzz-no-match"] });
if (full.stats.scanned < 10_000)
  problems.push(`full scan: only ${full.stats.scanned} vacancies`);
clearInterval(timer);

if (problems.length) {
  console.error("SMOKE FAILED", problems.slice(0, 20));
  process.exit(1);
}
console.log("SMOKE OK");
