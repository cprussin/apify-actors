/**
 * Live smoke test against booksy.com (no Apify proxy, no Apify platform):
 * the prefill input, a listing without services in Poland, a city-only
 * sitemap search and a business URL. Honors HTTPS_PROXY.
 * Usage: npm run smoke -w actors/booksy-businesses
 */
import { readFileSync } from "node:fs";
import { BASE_URL, isBlockPage, USER_AGENT } from "../src/booksy.js";
import { gotFetch } from "../src/got-fetch.js";
import { HttpClient } from "../src/http.js";
import { normalizeInput, type RawInput } from "../src/input.js";
import { Robots } from "../src/robots.js";
import { runBusinesses, type BusinessResult } from "../src/run.js";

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
const http = new HttpClient({
  fetch: gotFetch(envProxy ? async () => envProxy : undefined),
  headers: { "user-agent": USER_AGENT },
  isBlocked: isBlockPage,
  timeoutMs: 60_000,
  log: console.warn,
});
const robots = Robots.parse((await http.get(`${BASE_URL}/robots.txt`)).html);
const get = (url: string) => {
  const u = new URL(url);
  if (!robots.isAllowed(u.pathname + u.search))
    throw new Error(`robots.txt disallows ${url}`);
  return http.get(url);
};

async function run(name: string, raw: RawInput) {
  const out: BusinessResult[] = [];
  const started = Date.now();
  const input = normalizeInput(raw);
  const stats = await runBusinesses(input, {
    get,
    log: (m) => problems.push(`${name}: ${m}`),
    emit: async (r) => (out.push(r), true),
  });
  const seconds = (Date.now() - started) / 1000;
  console.log(
    `\n== ${name}: ${out.length} businesses, ${stats.listingPages} listing + ${stats.businessPages} business pages + ${stats.sitemaps} sitemaps in ${seconds}s (${stats.mode.join("; ")})`,
  );
  for (const b of out.slice(0, 4))
    console.log(
      `  ${b.name} | ${b.category} | ${b.address} | ${b.rating} (${b.reviewCount}) | ${b.serviceCount ?? "-"} services | ${b.staff.length} staff | ${b.url}`,
    );
  for (const b of out) {
    if (!b.businessId || !b.name || !b.url || b.latitude === null)
      problems.push(`${name}: incomplete ${b.url}`);
    if (input.includeServices && !b.services)
      problems.push(`${name}: no services field ${b.url}`);
  }
  if (!out.length) problems.push(`${name}: no results`);
  return { out, stats, seconds, input };
}

console.log("Prefill input:", JSON.stringify(prefill));
const d = await run("prefill", prefill);
if (d.out.length !== d.input.maxItems)
  problems.push(`prefill: ${d.out.length}/${d.input.maxItems}`);
if (!d.out.some((b) => (b.serviceCount ?? 0) > 3))
  problems.push("prefill: no full service lists");

const pl = await run("warszawa-listing", {
  country: "pl",
  category: "barber-shop",
  city: "warszawa",
  includeServices: false,
  maxItems: 25,
});
if (pl.stats.listingPages < 2) problems.push("warszawa: expected 2 pages");

await run("city-sitemap", { country: "ie", city: "dublin", maxItems: 3 });

await run("business-url", {
  businessUrls: [
    "https://booksy.com/en-us/1013627_cutbycam_barber-shop_14795_tucson",
  ],
});

console.log(`\n${http.requests} requests total, ${http.blocks} blocked`);
if (problems.length) {
  console.error("SMOKE FAILED", problems);
  process.exit(1);
}
console.log("SMOKE OK");
