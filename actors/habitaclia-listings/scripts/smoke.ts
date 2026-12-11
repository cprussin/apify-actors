/**
 * Live smoke test against www.habitaclia.com (no Apify proxy/platform).
 * Runs the prefilled input over 2 pages and a rent search; checks items are
 * complete and carry no contact details. Honors HTTPS_PROXY (for sandboxed
 * dev environments).
 * Usage: npm run smoke -w actors/habitaclia-listings
 */
import { gotFetch } from "../src/got-fetch.js";
import { HabitacliaClient } from "../src/http.js";
import { normalizeInput, type RawInput } from "../src/input.js";
import { runHabitaclia, type ListingResult } from "../src/run.js";

const problems: string[] = [];
const envProxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const http = new HabitacliaClient({
  fetch: gotFetch(envProxy ? async () => envProxy : undefined),
  log: console.warn,
});

async function run(name: string, raw: RawInput, min: number) {
  const out: ListingResult[] = [];
  const stats = await runHabitaclia(normalizeInput(raw), {
    get: (url) => http.get(url),
    log: (m) => problems.push(`${name}: ${m}`),
    robotsAgent: "habitaclia-listings",
    onRobots: (a) => {
      http.allow = a;
    },
    emit: async (r) => (out.push(r), true),
  });
  console.log(`\n== ${name}: ${out.length} listings, ${JSON.stringify(stats)}`);
  for (const l of out.slice(0, 2)) console.log(JSON.stringify(l));
  if (out.length < min) problems.push(`${name}: only ${out.length} listings`);
  for (const l of out) {
    if (!l.id || !l.url || !l.city || l.operation === null)
      problems.push(`${name}: incomplete ${l.id}`);
    if (/phone|email|telefono/i.test(Object.keys(l).join(" ")))
      problems.push(`${name}: contact field in ${l.id}`);
  }
  if (!out.some((l) => l.price !== null && l.surfaceM2 !== null))
    problems.push(`${name}: no price/m² at all`);
  return out;
}

await run("default", { maxItems: 40 }, 40);
await run(
  "rent",
  { operation: "rent", province: "girona", city: ["girona"], maxItems: 10 },
  1,
);

if (problems.length) {
  console.error(`\n${problems.length} problem(s):\n${problems.join("\n")}`);
  process.exit(1);
}
console.log("\nSmoke OK");
