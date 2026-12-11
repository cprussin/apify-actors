/**
 * Live smoke test against the ProPublica Nonprofit Explorer API.
 * 1. The Store prefill input. 2. EIN lookups. 3. A fast list without financials.
 * Usage: npm run smoke -w actors/nonprofit-990-explorer
 */
import { readFileSync } from "node:fs";
import { normalizeInput, type RawInput } from "../src/input.js";
import { ProPublicaClient, type NonprofitRecord } from "../src/propublica.js";
import { runSearch } from "../src/run.js";

const schema = JSON.parse(
  readFileSync(new URL("../.actor/input_schema.json", import.meta.url), "utf8"),
) as { properties: Record<string, { prefill?: unknown }> };
const prefill = Object.fromEntries(
  Object.entries(schema.properties)
    .filter(([, p]) => p.prefill !== undefined)
    .map(([k, p]) => [k, p.prefill]),
) as RawInput;

const problems: string[] = [];

async function run(label: string, raw: RawInput) {
  const input = normalizeInput(raw);
  const client = new ProPublicaClient({ log: console.warn });
  const out: NonprofitRecord[] = [];
  const started = Date.now();
  const stats = await runSearch(input, {
    client,
    log: console.warn,
    emit: async (r) => (out.push(r), true),
  });
  console.log(label, {
    input: raw,
    stats,
    requests: client.requests,
    seconds: (Date.now() - started) / 1000,
  });
  if (!out.length) problems.push(`${label}: no results`);
  for (const r of out) {
    if (!/^\d{9}$/.test(r.ein) || !r.name || !r.state)
      problems.push(`${label}: bad record ${JSON.stringify(r).slice(0, 300)}`);
    if (input.state && r.state !== input.state)
      problems.push(`${label}: wrong state ${r.ein}`);
  }
  return out;
}

const pre = await run("prefill", prefill);
console.log(JSON.stringify(pre[0], null, 2));
const eins = await run("eins", {
  eins: ["53-0196605", "562618866", "000000001"],
});
if (!eins.every((r) => r.latestFiling?.totalRevenue))
  problems.push("eins: missing financials");
await run("list", {
  state: "VT",
  subsection: "3",
  nteeCategory: "4",
  includeFinancials: false,
  maxResults: 60,
});

if (problems.length) {
  console.error("SMOKE FAILED", problems.slice(0, 20));
  process.exit(1);
}
console.log("SMOKE OK");
