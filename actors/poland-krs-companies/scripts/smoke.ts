/**
 * Live smoke test against the KRS API.
 * 1. The Store prefill input (lookup).
 * 2. Newly registered companies from yesterday's Biuletyn.
 * Usage: npm run smoke -w actors/poland-krs-companies
 */
import { readFileSync } from "node:fs";
import { normalizeInput, type RawInput } from "../src/input.js";
import { KrsClient, type CompanyRecord } from "../src/krs.js";
import { runLookup } from "../src/run.js";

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
  const client = new KrsClient({ log: console.warn });
  const out: CompanyRecord[] = [];
  const started = Date.now();
  const stats = await runLookup(input, {
    company: (k, r) => client.company(k, r),
    bulletin: (d, h) => client.bulletin(d, h),
    emit: async (r) => (out.push(r), true),
    log: console.log,
  });
  console.log(label, {
    input: raw,
    stats,
    requests: client.requests,
    seconds: (Date.now() - started) / 1000,
  });
  if (!out.length) problems.push(`${label}: no records`);
  for (const r of out) {
    if (!r.krs || !r.name || !r.legalForm || !r.registrationDate)
      problems.push(`${label}: bad record ${JSON.stringify(r).slice(0, 300)}`);
    if (/pesel\W*\d|dataUrodzenia/i.test(JSON.stringify(r)))
      problems.push(`${label}: personal identifier in ${r.krs}`);
    if (
      input.newlyRegisteredOnly &&
      (r.registrationDate! < input.dates[0]! ||
        r.registrationDate! > input.dates.at(-1)!)
    )
      problems.push(`${label}: not new ${r.krs} ${r.registrationDate}`);
  }
  return out;
}

const pre = await run("prefill", prefill);
console.log(JSON.stringify(pre[0], null, 2).slice(0, 3000));
const day = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
const fresh = await run("new", {
  changedFrom: day,
  changedTo: day,
  newlyRegisteredOnly: true,
  maxItems: 5,
});
console.log(fresh.map((r) => [r.krs, r.name, r.registrationDate]));

if (problems.length) {
  console.error("SMOKE FAILED", problems.slice(0, 20));
  process.exit(1);
}
console.log("SMOKE OK");
