/**
 * Live smoke test against gelbeseiten.de and dasoertliche.de (no Apify).
 * 1. Default input (Friseur in Berlin, both directories, list rows only).
 * 2. A second category/city with detail pages.
 * Honors HTTPS_PROXY (for sandboxed dev environments).
 * Usage: npm run smoke -w actors/german-business-directory
 */
import { isBlockPage } from "../src/directories.js";
import { Client, gotFetch } from "../src/http.js";
import { normalizeInput, type RawInput } from "../src/input.js";
import { runDirectory, type BusinessResult } from "../src/run.js";

const problems: string[] = [];
const envProxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const http = new Client({
  fetch: gotFetch(envProxy ? async () => envProxy : undefined),
  isBlockPage,
  log: console.warn,
});

async function run(name: string, raw: RawInput) {
  const out: BusinessResult[] = [];
  const input = normalizeInput(raw);
  const stats = await runDirectory(input, {
    get: (url) => http.get(url),
    log: (m) => problems.push(`${name}: ${m}`),
    emit: async (r) => (out.push(r), true),
  });
  console.log(
    `\n== ${name}: ${out.length} rows, ${stats.pages} list pages, ${stats.detailPages} detail pages (${http.requests} requests, ${http.blocks} blocks)`,
  );
  for (const s of stats.searches)
    console.log(`  [${s.search}] ${s.status}: ${s.items}/${s.total ?? "?"}`);
  for (const b of out.slice(0, 6))
    console.log(
      `  ${b.source} | ${b.name} | ${b.category} | ${b.street}, ${b.postalCode} ${b.city} | ${b.phone} | ${b.website ?? "-"} | ${b.email ?? "-"} | ${b.rating ?? "-"} (${b.reviewCount ?? 0}) | ${b.latitude},${b.longitude} | ${b.openingHours?.length ?? 0}h`,
    );
  for (const b of out)
    if (!b.name || !b.url || !b.postalCode || !b.city)
      problems.push(`${name}: incomplete row ${b.url}`);
  if (!out.length) problems.push(`${name}: no results`);
  return { out, stats };
}

const d = await run("default", {
  categories: ["Friseur"],
  cities: ["Berlin"],
  maxItemsPerSearch: 10,
});
for (const src of ["gelbeseiten", "dasoertliche"])
  if (d.out.filter((b) => b.source === src).length !== 10)
    problems.push(`default: expected 10 ${src} rows`);

const z = await run("details", {
  categories: ["Zahnarzt"],
  cities: ["München"],
  maxItemsPerSearch: 3,
  includeDetails: true,
});
if (z.out.filter((b) => b.hasDetails).length < 5)
  problems.push("details: fewer than 5 detailed rows");
if (!z.out.some((b) => b.openingHours?.length))
  problems.push("details: no opening hours");
if (!z.out.some((b) => b.latitude !== null))
  problems.push("details: no coordinates");

const nf = await run("not-found", {
  categories: ["Xyzzyfoo"],
  cities: ["Berlin"],
}).catch((e) => ({ error: String(e) }));
console.log("\nnot-found:", "error" in nf ? nf.error : "ok");

const unexpected = problems.filter((p) => !p.startsWith("not-found"));
console.log(`\n${http.requests} requests total, ${http.blocks} blocked`);
if (unexpected.length) {
  console.error("SMOKE FAILED", unexpected);
  process.exit(1);
}
console.log("SMOKE OK");
