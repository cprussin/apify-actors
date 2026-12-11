/**
 * Live smoke test against sikayetvar.com (no Apify proxy, no Apify platform).
 * 1. Default input (turkcell, 20 complaints with complaint pages).
 * 2. newSince (last 24 h) for trendyol from listings only, plus an unknown brand.
 * Honors HTTPS_PROXY (for sandboxed dev environments).
 * Usage: npm run smoke -w actors/sikayetvar-complaints
 */
import { SikayetvarClient, type FetchLike } from "../src/http.js";
import { normalizeInput, type RawInput } from "../src/input.js";
import { proxiedFetch } from "../src/proxy-fetch.js";
import type { ComplaintRecord } from "../src/record.js";
import { runScrape } from "../src/run.js";

const envProxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const fetch: FetchLike = envProxy
  ? proxiedFetch(async () => envProxy)
  : (globalThis.fetch as unknown as FetchLike);
const client = new SikayetvarClient(
  [{ name: envProxy ? "env proxy" : "direct", fetch, reset: () => {} }],
  { log: console.warn },
);
const problems: string[] = [];

await client.loadRobots();

async function run(raw: RawInput) {
  const input = normalizeInput(raw);
  const out: ComplaintRecord[] = [];
  const started = Date.now();
  const stats = await runScrape(input, {
    client,
    log: console.warn,
    emit: async (r) => (out.push(r), true),
  });
  const seconds = (Date.now() - started) / 1000;
  console.log(JSON.stringify({ raw, stats, seconds }));
  return { input, out, stats, seconds };
}

const check = (r: ComplaintRecord, label: string) => {
  if (
    !r.complaintUrl.startsWith("https://www.sikayetvar.com/") ||
    !r.title ||
    !r.text ||
    !r.date ||
    r.views === null
  )
    problems.push(`${label}: bad record ${JSON.stringify(r).slice(0, 300)}`);
  if (/\/uye\/|"author/.test(JSON.stringify(r)))
    problems.push(`${label}: personal identifier in ${r.complaintUrl}`);
};

// 1. Default input (what Apify's daily health check runs).
const d = await run({});
console.log(JSON.stringify(d.out.slice(0, 2), null, 2));
if (d.out.length !== 20) problems.push(`default: ${d.out.length}/20`);
d.out.forEach((r) => check(r, "default"));
if (!d.out.every((r) => r.textComplete)) problems.push("default: snippet text");
if (!d.out.some((r) => r.brandReply)) problems.push("default: no brand reply");
if (d.out[0]?.brandRating === null) problems.push("default: no brand rating");

// 2. newSince, listing only, plus an unknown brand.
const n = await run({
  brands: ["trendyol", "no-such-brand-xyz-4821"],
  mode: "newSince",
  includeDetails: false,
  maxComplaintsPerBrand: 500,
});
n.out.forEach((r) => check(r, "newSince"));
if (!n.out.length) problems.push("newSince: no complaints in 24 h");
if (n.out.some((r) => Date.parse(r.date!) < n.input.since!.getTime()))
  problems.push("newSince: older complaint");
if (n.stats.brands["no-such-brand-xyz-4821"]?.status !== "notFound")
  problems.push("unknown brand not reported as notFound");

console.log({
  turkcell: d.out.length,
  trendyolLast24h: n.out.length,
  resolved: d.out.filter((r) => r.resolved).length,
  withReply: d.out.filter((r) => r.brandReply).length,
  requests: client.requests,
  blocks: client.blocks,
});
if (problems.length) {
  console.error("SMOKE FAILED", problems);
  process.exit(1);
}
console.log("SMOKE OK");
