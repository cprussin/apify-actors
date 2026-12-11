/**
 * Live smoke test against glovoapp.com (no Apify proxy, no Apify platform):
 * the prefill input, a grocery category in another country without menus,
 * and a store URL. Honors HTTPS_PROXY (for sandboxed dev environments).
 * Usage: npm run smoke -w actors/glovo-stores-menus
 */
import { readFileSync } from "node:fs";
import { isBlockPage, USER_AGENT } from "../src/glovo.js";
import { gotFetch } from "../src/got-fetch.js";
import { HttpClient } from "../src/http.js";
import { normalizeInput, type RawInput } from "../src/input.js";
import { runStores, type StoreResult } from "../src/run.js";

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
  log: console.warn,
});

async function run(name: string, raw: RawInput) {
  const out: StoreResult[] = [];
  const started = Date.now();
  const input = normalizeInput(raw);
  const stats = await runStores(input, {
    get: (u) => http.get(u),
    log: (m) => problems.push(`${name}: ${m}`),
    emit: async (r) => (out.push(r), true),
  });
  const seconds = (Date.now() - started) / 1000;
  console.log(
    `\n== ${name}: ${out.length} stores, ${stats.menuItems} menu items, ${stats.listingPages} listing + ${stats.storePages} store pages in ${seconds}s`,
  );
  for (const s of out.slice(0, 4))
    console.log(
      `  ${s.name} | ${s.cuisine} | ${s.ratingText} (${s.ratingVotes}) | ${s.eta} | fee ${s.deliveryFee} ${s.currency} | ${s.menuItemCount ?? "-"} items | ${s.url}`,
    );
  for (const s of out) {
    if (!s.storeId || !s.name || !s.url)
      problems.push(`${name}: incomplete ${s.slug}`);
    if (input.includeMenu && !s.menu?.length)
      problems.push(`${name}: no menu for ${s.slug}`);
    for (const m of s.menu ?? [])
      if (!m.name || m.price === null || !m.currency)
        problems.push(
          `${name}: bad menu item in ${s.slug}: ${JSON.stringify(m)}`,
        );
  }
  if (!out.length) problems.push(`${name}: no results`);
  return { out, stats, seconds, input };
}

console.log("Prefill input:", JSON.stringify(prefill));
const d = await run("prefill", prefill);
if (d.out.length !== d.input.maxStores)
  problems.push(`prefill: ${d.out.length}/${d.input.maxStores} stores`);
if (d.seconds > 90) problems.push(`prefill: took ${d.seconds}s`);

const it = await run("milano-groceries", {
  city: "milano",
  countryCode: "it",
  categories: ["groceries"],
  includeMenu: false,
  maxStores: 60,
});
if (it.out.length < 51)
  problems.push(`milano-groceries: cuisine filters gave only ${it.out.length}`);
if (it.out.some((s) => "menu" in s))
  problems.push("milano-groceries: menu not omitted");

await run("store-url", {
  storeUrls: ["https://glovoapp.com/es/es/madrid/stores/casa-carola-madrid"],
  categories: [],
  city: "",
  countryCode: "",
});

console.log(`\n${http.requests} requests total, ${http.blocks} blocked`);
if (problems.length) {
  console.error("SMOKE FAILED", problems);
  process.exit(1);
}
console.log("SMOKE OK");
