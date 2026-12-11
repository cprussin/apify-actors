/**
 * Live smoke test against www.daft.ie (no Apify proxy/platform).
 * Runs the prefilled input, a filtered rent search over 3 pages, and a
 * detail run; checks the items are complete and private sellers' contacts
 * are dropped. Honors HTTPS_PROXY (for sandboxed dev environments).
 * Usage: npm run smoke -w actors/daft-ie-property
 */
import { gotFetch } from "../src/got-fetch.js";
import { DaftClient } from "../src/http.js";
import { normalizeInput, type RawInput } from "../src/input.js";
import { runDaft, type PropertyResult } from "../src/run.js";

const problems: string[] = [];
const envProxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const http = new DaftClient({
  fetch: gotFetch(envProxy ? async () => envProxy : undefined),
  log: console.warn,
});

async function run(name: string, raw: RawInput, min: number) {
  const out: PropertyResult[] = [];
  const input = normalizeInput(raw);
  const stats = await runDaft(input, {
    get: (url) => http.get(url),
    log: (m) => problems.push(`${name}: ${m}`),
    robotsAgent: "daft-ie-property",
    onRobots: (a) => {
      http.allow = a;
    },
    emit: async (r) => (out.push(r), true),
  });
  console.log(`\n== ${name}: ${out.length} listings, ${JSON.stringify(stats)}`);
  for (const l of out.slice(0, 3))
    console.log(
      `  ${l.id} ${l.priceText} (${l.price}/${l.pricePeriod ?? "-"}) ${l.bedrooms}b/${l.bathrooms}ba ${l.propertyType} ${l.floorArea ?? "?"}${l.floorAreaUnit ?? ""} BER ${l.berRating} | ${l.address} [${l.county}] | ${l.sellerType} ${l.agency ?? ""} ${l.agentName ?? ""} | ${l.url}`,
    );
  if (out.length < min) problems.push(`${name}: only ${out.length} listings`);
  for (const l of out) {
    if (!l.id || !l.url || !l.address)
      problems.push(`${name}: incomplete ${l.id}`);
    if (/PRIVATE/.test(l.sellerType ?? "") && (l.agentPhone || l.agentName))
      problems.push(`${name}: private seller contact output ${l.id}`);
    if (input.includeDetails && !l.description)
      problems.push(`${name}: no description ${l.id}`);
  }
  return out;
}

await run("default", { areas: ["dublin"], maxItems: 20 }, 20);
const rent = await run(
  "rent filtered",
  {
    areas: ["cork"],
    searchType: "rent",
    maxPrice: 3000,
    minBeds: 2,
    maxItems: 50,
  },
  40,
);
for (const l of rent) {
  if (l.price !== null && l.price > 3000 && l.pricePeriod === "month")
    problems.push(`rent filtered: price ${l.price} above max`);
}
await run(
  "details",
  { areas: ["galway"], maxItems: 5, includeDetails: true },
  5,
);

console.log(`\n${http.requests} requests, ${http.blocks} blocks`);
if (problems.length) {
  console.error(`\nProblems:\n${problems.join("\n")}`);
  process.exit(1);
}
console.log("OK");
