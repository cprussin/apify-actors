/**
 * Live smoke test against fresha.com (no Apify proxy, no Apify platform):
 * the prefill input (city filter), a whole small country and a venue URL.
 * Honors HTTPS_PROXY (for sandboxed dev environments).
 * Usage: npm run smoke -w actors/fresha-venues
 */
import { readFileSync } from "node:fs";
import { isBlockPage, USER_AGENT } from "../src/fresha.js";
import { gotFetch, gotStream } from "../src/got-fetch.js";
import { HttpClient } from "../src/http.js";
import { normalizeInput, type RawInput } from "../src/input.js";
import { runVenues, type VenueResult } from "../src/run.js";

const schema = JSON.parse(
  readFileSync(new URL("../.actor/input_schema.json", import.meta.url), "utf8"),
) as { properties: Record<string, { prefill?: unknown }> };
const prefill = Object.fromEntries(
  Object.entries(schema.properties)
    .filter(([k, p]) => p.prefill !== undefined && k !== "proxyConfiguration")
    .map(([k, p]) => [k, p.prefill]),
) as RawInput;

const problems: string[] = [];
const envProxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const headers = { "user-agent": USER_AGENT };
const http = new HttpClient({
  fetch: gotFetch(envProxy ? async () => envProxy : undefined),
  headers,
  isBlocked: isBlockPage,
  log: console.warn,
});

async function run(name: string, raw: RawInput) {
  const out: VenueResult[] = [];
  const started = Date.now();
  const input = normalizeInput(raw);
  const stats = await runVenues(input, {
    get: (u) => http.get(u),
    stream: (u) => gotStream(u, headers, envProxy),
    log: (m) => problems.push(`${name}: ${m}`),
    emit: async (r) => (out.push(r), true),
  });
  const seconds = (Date.now() - started) / 1000;
  console.log(
    `\n== ${name}: ${out.length} venues, ${stats.venuePages} pages, ${stats.sitemapUrls} sitemap URLs in ${seconds}s`,
  );
  for (const v of out.slice(0, 4))
    console.log(
      `  ${v.name} | ${v.businessTypes.join("/")} | ${v.address}, ${v.city} | ${v.phone} | ${v.rating} (${v.reviewCount}) | ${v.serviceCount} services | ${v.url}`,
    );
  for (const v of out)
    if (!v.name || !v.city || v.latitude === null)
      problems.push(`${name}: incomplete ${v.url}`);
  if (!out.length) problems.push(`${name}: no results`);
  return { out, stats, seconds, input };
}

console.log("Prefill input:", JSON.stringify(prefill));
const d = await run("prefill", prefill);
if (d.out.length !== d.input.maxItems)
  problems.push(`prefill: ${d.out.length}/${d.input.maxItems}`);
if (d.input.city && d.out.some((v) => !/london/i.test(`${v.city}`)))
  problems.push("prefill: venue outside London");
if (!d.out.some((v) => v.serviceCount > 0))
  problems.push("prefill: no services");

await run("malta", { countryCode: "mt", maxItems: 3 });
await run("venue-url", {
  venueUrls: [
    "https://www.fresha.com/a/the-floating-spa-birmingham-23-24-hall-street-sn4l8c7f",
  ],
});

console.log(`\n${http.requests} requests total, ${http.blocks} blocked`);
if (problems.length) {
  console.error("SMOKE FAILED", problems);
  process.exit(1);
}
console.log("SMOKE OK");
