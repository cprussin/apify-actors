/**
 * Live smoke test against wolt.com (no Apify).
 * 1. Default-like input (Helsinki restaurants, 5 venues with menus).
 * 2. Stores (venue pages) in another country, and a venue URL.
 * Honors HTTPS_PROXY (for sandboxed dev environments).
 * Usage: npm run smoke -w actors/wolt-venues-menus
 */
import { Client, gotFetch } from "../src/http.js";
import { normalizeInput, type RawInput } from "../src/input.js";
import { runVenues, type VenueResult } from "../src/run.js";
import { isBlockPage } from "../src/wolt.js";

const problems: string[] = [];
const envProxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const http = new Client({
  fetch: gotFetch(envProxy ? async () => envProxy : undefined),
  isBlockPage,
  timeoutMs: 60_000,
  log: console.warn,
});

async function run(name: string, raw: RawInput) {
  const out: VenueResult[] = [];
  const started = Date.now();
  const stats = await runVenues(normalizeInput(raw), {
    get: (url) => http.get(url),
    log: (m) => problems.push(`${name}: ${m}`),
    emit: async (r) => (out.push(r), true),
  });
  console.log(
    `\n== ${name}: ${out.length} venues, ${stats.menuItems} menu items, ${stats.sitemapsRead} sitemaps, ${stats.cityVenues} city venues in ${(Date.now() - started) / 1000}s`,
  );
  for (const v of out)
    console.log(
      `  ${v.name} | ${v.productLine} | ${v.address}, ${v.postalCode} ${v.city} | ${v.latitude},${v.longitude} | ${v.rating} (${v.ratingCount}) | ${v.priceRange} | ${v.cuisines.join("/")} | min ${v.orderMinimum} ${v.currency} | ${v.menuItemCount} items${v.menuComplete ? "" : " (partial)"} | ${v.menu?.[0]?.name}: ${v.menu?.[0]?.price}`,
    );
  for (const v of out) {
    if (!v.name || !v.address || v.latitude === null || !v.currency)
      problems.push(`${name}: incomplete venue ${v.url}`);
    if (v.menu && v.menu.some((m) => !m.name || m.price === null))
      problems.push(`${name}: menu item without name/price in ${v.url}`);
  }
  if (!out.length) problems.push(`${name}: no results`);
  return { out, stats };
}

const d = await run("helsinki", {
  country: "fin",
  city: "helsinki",
  maxVenues: 5,
});
if (d.out.length !== 5) problems.push(`helsinki: ${d.out.length}/5`);
if (d.out.filter((v) => v.menuComplete && v.menuItemCount > 5).length < 3)
  problems.push("helsinki: fewer than 3 full menus");

await run("berlin-stores", {
  country: "de",
  city: "Berlin",
  venueTypes: "venue",
  maxVenues: 2,
  maxMenuItemsPerVenue: 5,
});

await run("url", {
  venueUrls: ["https://wolt.com/en/fin/helsinki/restaurant/sushinroll"],
  includeMenu: false,
});

console.log(`\n${http.requests} requests total, ${http.blocks} blocked`);
if (problems.length) {
  console.error("SMOKE FAILED", problems);
  process.exit(1);
}
console.log("SMOKE OK");
