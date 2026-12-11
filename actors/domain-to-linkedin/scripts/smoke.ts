/**
 * Live smoke test against real company websites (direct HTTP, no Apify
 * platform). Runs the input-schema prefill (what Apify's daily test runs)
 * and a few well-known company domains, and prints the hit rate. Domains can
 * be passed as arguments. Prints to stdout only; nothing is saved.
 * Sandboxes that require an HTTPS proxy: set HTTPS_PROXY (and
 * NODE_EXTRA_CA_CERTS); requests then go through undici's ProxyAgent.
 * Usage: npm run smoke -w actors/domain-to-linkedin [-- domain ...]
 */
import { readFileSync } from "node:fs";
import { ProxyAgent, fetch as undiciFetch } from "undici";
import { Http, type FetchLike } from "../src/http.js";
import { normalizeInput, type RawInput } from "../src/input.js";
import { runLinkedin, type LinkedinResult } from "../src/run.js";

const schema = JSON.parse(
  readFileSync(new URL("../.actor/input_schema.json", import.meta.url), "utf8"),
) as { properties: Record<string, { default?: unknown; prefill?: unknown }> };
const defaults = Object.fromEntries(
  Object.entries(schema.properties)
    .filter(([, p]) => p.prefill !== undefined || p.default !== undefined)
    .map(([k, p]) => [k, p.prefill ?? p.default]),
) as RawInput;

const envProxy = process.env.HTTPS_PROXY || process.env.https_proxy;
let fetchImpl: FetchLike | undefined;
if (envProxy) {
  const dispatcher = new ProxyAgent(envProxy);
  fetchImpl = (url, init) =>
    undiciFetch(url, { ...init, dispatcher }) as ReturnType<FetchLike>;
}

const problems: string[] = [];
const http = new Http({ fetch: fetchImpl, log: console.warn });
const requested: string[] = [];
const get = http.get.bind(http);
http.get = (url) => (requested.push(url), get(url));

async function run(name: string, raw: RawInput) {
  const out: LinkedinResult[] = [];
  const started = Date.now();
  const stats = await runLinkedin(normalizeInput(raw), {
    http,
    log: (m) => console.warn(`${name}: ${m}`),
    emit: async (r) => (out.push(r), true),
  });
  const seconds = (Date.now() - started) / 1000;
  console.log(
    `\n== ${name}: ${stats.found}/${stats.domains} found in ${seconds}s (${http.requests} requests so far)`,
  );
  for (const r of out) {
    const socials = Object.entries(r.otherSocials)
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}=${v}`)
      .join(" ");
    console.log(
      `  [${r.domain}] ${r.status} ${r.linkedinCompanyUrl ?? "-"} via ${r.matchMethod ?? "-"} on ${r.evidenceUrl ?? "-"} (${r.pagesFetched} pages)\n` +
        `    ${socials || "no other socials"}` +
        (r.error ? `\n    error: ${r.error.slice(0, 200)}` : ""),
    );
  }
  return { out, stats, seconds };
}

const d = await run("default", defaults);
if (!d.stats.found) problems.push("default: no LinkedIn URL found");
if (d.seconds > 60) problems.push(`default: took ${d.seconds}s`);

const domains = process.argv.slice(2).filter((a) => a !== "--");
const c = await run("companies", {
  domains: domains.length
    ? domains
    : ["stripe.com", "notion.so", "gitlab.com", "hubspot.com", "shopify.com"],
});
const answered = c.stats.domains - c.stats.skippedRobots;
if (c.stats.found < Math.ceil(answered / 2))
  problems.push(`companies: only ${c.stats.found}/${answered} found`);

if (requested.some((u) => /linkedin\.com|google\.|bing\.com/i.test(u)))
  problems.push("requested LinkedIn or a search engine");
console.log(`\n${http.requests} requests total`);
if (problems.length) {
  console.error("SMOKE FAILED", problems);
  process.exit(1);
}
console.log("SMOKE OK");
