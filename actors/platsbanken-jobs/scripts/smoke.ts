/**
 * Live smoke test against the JobTech JobSearch API.
 * 1. The Store prefill input.
 * 2. A filtered delta pull (Stockholm, Data/IT, last 2 days).
 * Usage: npm run smoke -w actors/platsbanken-jobs
 */
import { readFileSync } from "node:fs";
import { normalizeInput, type RawInput } from "../src/input.js";
import { JobTechClient, type JobRecord } from "../src/jobtech.js";
import { runSearch } from "../src/run.js";

const schema = JSON.parse(
  readFileSync(new URL("../.actor/input_schema.json", import.meta.url), "utf8"),
) as { properties: Record<string, { prefill?: unknown }> };
const prefill = Object.fromEntries(
  Object.entries(schema.properties)
    .filter(([, p]) => p.prefill !== undefined)
    .map(([k, p]) => [k, p.prefill]),
) as RawInput;

const problems: string[] = [];

async function run(label: string, raw: RawInput) {
  const input = normalizeInput(raw);
  const client = new JobTechClient({ log: console.warn });
  const out: JobRecord[] = [];
  const started = Date.now();
  const stats = await runSearch(input, {
    search: (p) => client.search(p),
    emit: async (r) => (out.push(r), true),
  });
  console.log(label, {
    input: raw,
    stats,
    requests: client.requests,
    seconds: (Date.now() - started) / 1000,
  });
  if (!out.length) problems.push(`${label}: no ads`);
  for (const r of out) {
    if (!r.id || !r.headline || !r.publicationDate || !r.webpageUrl)
      problems.push(`${label}: bad record ${JSON.stringify(r)}`);
    if (input.publishedAfter && r.publicationDate! < input.publishedAfter)
      problems.push(`${label}: too old ${r.id} ${r.publicationDate}`);
  }
  return out;
}

const pre = await run("prefill", prefill);
console.log(JSON.stringify(pre.slice(0, 2), null, 2));
const since = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
await run("delta", {
  regions: ["01"],
  occupationFields: ["Data/IT"],
  publishedAfter: since,
  maxItems: 300,
});

if (problems.length) {
  console.error("SMOKE FAILED", problems.slice(0, 20));
  process.exit(1);
}
console.log("SMOKE OK");
