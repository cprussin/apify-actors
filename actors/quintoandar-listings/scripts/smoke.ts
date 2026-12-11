/**
 * Live smoke test against www.quintoandar.com.br (no Apify proxy/platform).
 * Runs the prefilled input (rent, details), a buy search that must go past
 * the 24-listing city page into neighbourhood pages without details, and a
 * listing URL. Honors HTTPS_PROXY (for sandboxed dev environments).
 * Usage: npm run smoke -w actors/quintoandar-listings
 */
import { gotFetch } from "../src/got-fetch.js";
import { QuintoAndarClient } from "../src/http.js";
import { normalizeInput, type RawInput } from "../src/input.js";
import { runListings, type ListingResult } from "../src/run.js";

const problems: string[] = [];
const envProxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const http = new QuintoAndarClient({
  fetch: gotFetch(envProxy ? async () => envProxy : undefined),
  log: console.warn,
});

async function run(name: string, raw: RawInput, min: number) {
  const out: ListingResult[] = [];
  const input = normalizeInput(raw);
  const started = Date.now();
  const stats = await runListings(input, {
    get: (url) => http.get(url),
    log: (m) => problems.push(`${name}: ${m}`),
    robotsAgent: "quintoandar-listings",
    onRobots: (a) => {
      http.allow = a;
    },
    emit: async (r) => (out.push(r), true),
  });
  console.log(
    `\n== ${name}: ${out.length} listings in ${(Date.now() - started) / 1000}s, ${JSON.stringify(stats)}`,
  );
  for (const l of out.slice(0, 3))
    console.log(
      `  ${l.id} ${l.propertyType} rent ${l.rent} condo ${l.condoFee} iptu ${l.iptu} total ${l.totalCost} sale ${l.salePrice} | ${l.area}m² ${l.bedrooms}q | ${l.neighbourhood}, ${l.city} (${l.latitude},${l.longitude}) | ${l.url}`,
    );
  if (out.length < min) problems.push(`${name}: only ${out.length} listings`);
  // A few listings have no photos or area; flag only if it's common.
  const sparse = out.filter((l) => l.area === null || !l.imageUrl);
  if (sparse.length > out.length / 10)
    problems.push(`${name}: ${sparse.length} listings without area/photo`);
  for (const l of out) {
    if (!l.id || !l.city) problems.push(`${name}: incomplete ${l.id}`);
    if (l.businessType === "rent" && l.rent === null)
      problems.push(`${name}: no rent ${l.id}`);
    if (l.businessType === "buy" && l.salePrice === null)
      problems.push(`${name}: no sale price ${l.id}`);
    if (input.includeDetails && (l.latitude === null || l.condoFee === null))
      problems.push(`${name}: no details ${l.id}`);
  }
  return out;
}

await run("default", { locations: ["sao-paulo-sp-brasil"], maxItems: 20 }, 20);
await run(
  "buy-neighbourhoods",
  {
    locations: ["campinas-sp-brasil"],
    businessType: "buy",
    includeDetails: false,
    maxItems: 60,
  },
  60,
);
await run(
  "listing-url",
  { startUrls: ["https://www.quintoandar.com.br/imovel/892807587"] },
  1,
);

console.log(`\n${http.requests} requests, ${http.blocks} blocks`);
if (problems.length) {
  console.error(`\nProblems:\n${problems.join("\n")}`);
  process.exit(1);
}
console.log("OK");
