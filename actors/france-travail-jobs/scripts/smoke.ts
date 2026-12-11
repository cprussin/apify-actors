/**
 * Live smoke test against candidat.francetravail.fr (no Apify proxy/platform).
 * Runs the prefilled input and a title-filtered search over a department;
 * checks the items are complete. Honors HTTPS_PROXY (for sandboxed dev
 * environments).
 * Usage: npm run smoke -w actors/france-travail-jobs
 */
import { gotFetch } from "../src/got-fetch.js";
import { FtClient } from "../src/http.js";
import { normalizeInput, type RawInput } from "../src/input.js";
import { runFranceTravail, type JobResult } from "../src/run.js";

const problems: string[] = [];
const envProxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const http = new FtClient({
  fetch: gotFetch(envProxy ? async () => envProxy : undefined),
  log: console.warn,
});

async function run(name: string, raw: RawInput, min: number) {
  const out: JobResult[] = [];
  const input = normalizeInput(raw);
  const stats = await runFranceTravail(input, {
    get: (url) => http.get(url),
    log: (m) => problems.push(`${name}: ${m}`),
    robotsAgent: "france-travail-jobs",
    onRobots: (a) => {
      http.allow = a;
    },
    emit: async (r) => (out.push(r), true),
  });
  console.log(`\n== ${name}: ${out.length} offers, ${JSON.stringify(stats)}`);
  for (const o of out.slice(0, 3)) console.log(JSON.stringify(o));
  if (out.length < min) problems.push(`${name}: only ${out.length} offers`);
  for (const o of out) {
    if (!o.id || !o.url || !o.title || !o.location || !o.contractType)
      problems.push(`${name}: incomplete ${o.id}`);
    if (input.includeDetails && !o.workingHours && !o.postalCode)
      problems.push(`${name}: no detail data ${o.id}`);
  }
  if (input.includeDetails && !out.some((o) => o.salaryMin !== null))
    problems.push(`${name}: no parsed salary at all`);
  return out;
}

await run("default", { locations: ["75"], maxItems: 20 }, 20);
await run(
  "title filter",
  { locations: ["69"], titleContains: ["vendeur"], maxItems: 5 },
  1,
);

if (problems.length) {
  console.error(`\n${problems.length} problem(s):\n${problems.join("\n")}`);
  process.exit(1);
}
console.log("\nSmoke OK");
