/**
 * Live smoke test against tradeindia.com (no Apify).
 * 1. Default input (keyword "basmati rice", 20 listings).
 * 2. A keyword with several categories, plus a direct category URL and an
 *    unknown keyword.
 * Honors HTTPS_PROXY (for sandboxed dev environments).
 * Usage: npm run smoke -w actors/tradeindia-suppliers
 */
import { Client, gotFetch } from "../src/http.js";
import { normalizeInput, type RawInput } from "../src/input.js";
import { runListings, type ListingResult } from "../src/run.js";

const problems: string[] = [];
const envProxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const http = new Client({
  fetch: gotFetch(envProxy ? async () => envProxy : undefined),
  log: console.warn,
});

async function run(name: string, raw: RawInput) {
  const out: ListingResult[] = [];
  const started = Date.now();
  const stats = await runListings(normalizeInput(raw), {
    get: (url, opts) => http.get(url, opts),
    log: (m) => problems.push(`${name}: ${m}`),
    emit: async (r) => (out.push(r), true),
  });
  console.log(
    `\n== ${name}: ${out.length} listings, ${stats.sitemapsRead} sitemaps, ${stats.categories.length} categories in ${(Date.now() - started) / 1000}s (${http.requests} requests)`,
  );
  for (const c of stats.categories)
    console.log(`  [${c.url}] ${c.status}: ${c.items}/${c.totalListings}`);
  for (const l of out.slice(0, 5))
    console.log(
      `  ${l.productName} | ${l.priceText ?? "-"} (${l.price} ${l.currency}/${l.priceUnit ?? "?"}) | ${l.companyName} | ${l.city}, ${l.state} | estd ${l.establishedYear ?? "-"} | ${l.businessType} | ${l.productUrl}`,
    );
  for (const l of out)
    if (
      !l.companyName ||
      !l.city ||
      (l.recordType === "product" && (!l.productName || !l.productUrl)) ||
      (l.recordType === "supplier" && !l.companyUrl)
    )
      problems.push(
        `${name}: incomplete listing ${JSON.stringify([l.productId, l.productName, l.companyName, l.productUrl, l.city, l.categoryUrl])}`,
      );
  if (!out.length) problems.push(`${name}: no results`);
  return { out, stats };
}

const d = await run("default", { keywords: ["basmati rice"], maxItems: 20 });
if (d.out.length !== 20) problems.push(`default: ${d.out.length}/20`);
if (d.out.filter((l) => l.price !== null).length < 10)
  problems.push("default: fewer than 10 priced listings");
if (d.out.filter((l) => l.establishedYear !== null).length < 10)
  problems.push("default: fewer than 10 with established year");

const m = await run("multi", {
  keywords: ["led light", "zzqqxx nothing"],
  categoriesPerKeyword: 3,
  startUrls: ["https://www.tradeindia.com/manufacturers/tahini-paste.html"],
  maxItems: 40,
});
if (m.stats.categories.length < 3) problems.push("multi: <3 categories");
if (!m.stats.unmatchedKeywords.includes("zzqqxx nothing"))
  problems.push("multi: unknown keyword not reported");

const unexpected = problems.filter((p) => !/zzqqxx/.test(p));
console.log(`\n${http.requests} requests total, ${http.blocks} blocked`);
if (unexpected.length) {
  console.error("SMOKE FAILED", unexpected);
  process.exit(1);
}
console.log("SMOKE OK");
