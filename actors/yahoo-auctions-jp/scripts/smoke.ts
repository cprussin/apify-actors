/**
 * Live smoke test against auctions.yahoo.co.jp (no Apify proxy/platform).
 * Runs the prefilled input, a category + price search over 2 pages, and a
 * detail run; checks the items are complete.
 * Honors HTTPS_PROXY (for sandboxed dev environments).
 * Usage: npm run smoke -w actors/yahoo-auctions-jp
 */
import { gotFetch } from "../src/got-fetch.js";
import { YahooClient } from "../src/http.js";
import { normalizeInput, type RawInput } from "../src/input.js";
import { runSearch, type AuctionResult } from "../src/run.js";

const problems: string[] = [];
const envProxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const http = new YahooClient({
  fetch: gotFetch(envProxy ? async () => envProxy : undefined),
  log: console.warn,
});

async function run(name: string, raw: RawInput, min: number) {
  const out: AuctionResult[] = [];
  const input = normalizeInput(raw);
  const stats = await runSearch(input, {
    get: (url) => http.get(url),
    log: (m) => problems.push(`${name}: ${m}`),
    robotsAgent: "yahoo-auctions-jp",
    emit: async (r) => (out.push(r), true),
  });
  console.log(`\n== ${name}: ${out.length} items, ${JSON.stringify(stats)}`);
  for (const a of out.slice(0, 3))
    console.log(
      `  ${a.auctionId} ¥${a.currentPrice} (buy ${a.buyNowPrice ?? "-"}) ${a.bids} bids, ends ${a.endTime} | ${a.conditionLabel} | ${a.title?.slice(0, 50)} | ${a.sellerName ?? a.sellerId}`,
    );
  if (out.length < min) problems.push(`${name}: only ${out.length} items`);
  for (const a of out) {
    if (!a.auctionId || !a.title || a.currentPrice === null || !a.endTime)
      problems.push(`${name}: incomplete ${a.auctionId}`);
    if (input.includeDetails && !a.images?.length)
      problems.push(`${name}: no images ${a.auctionId}`);
  }
  return out;
}

await run("default", { keyword: "nintendo switch", maxItems: 20 }, 20);
const ranged = await run(
  "category+price",
  { category: "2084315794", minPrice: 5000, maxPrice: 30000, maxItems: 60 },
  60,
);
for (const a of ranged)
  if (a.currentPrice! < 5000 || a.currentPrice! > 33000)
    problems.push(`category+price: price ${a.currentPrice} out of range`);
await run(
  "details",
  { keyword: "ポケモンカード", maxItems: 5, includeDetails: true },
  5,
);

console.log(`\n${http.requests} requests, ${http.blocks} blocks`);
if (problems.length) {
  console.error(`\nProblems:\n${problems.join("\n")}`);
  process.exit(1);
}
console.log("OK");
