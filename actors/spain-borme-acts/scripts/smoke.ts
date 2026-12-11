/**
 * Live smoke test against www.boe.es: the latest BORME, one province.
 * Usage: npm run smoke -w actors/spain-borme-acts
 */
import { BormeClient, type ActRecord } from "../src/borme.js";
import { madridToday, normalizeInput } from "../src/input.js";
import { runActs } from "../src/run.js";

const client = new BormeClient({ log: console.warn });
const robots = await client.loadRobots();
console.log(`robots.txt: ${robots.ruleCount} rules`);

const input = normalizeInput({ provinces: ["MADRID"], maxItems: 20 });
const out: ActRecord[] = [];
const started = Date.now();
const stats = await runActs(input, {
  sumario: (d) => client.sumario(d),
  page: (doc) => client.page(doc),
  allowed: (u) => client.allowed(u),
  emit: async (r) => (out.push(r), true),
  today: madridToday(),
  log: console.log,
});
console.log({
  stats,
  requests: client.requests,
  seconds: (Date.now() - started) / 1000,
});

const problems: string[] = [];
if (!out.length) problems.push("no records");
for (const r of out) {
  if (!r.entryNumber || !r.companyName || !r.actKeys.length)
    problems.push(`bad record ${JSON.stringify(r).slice(0, 300)}`);
  if (!r.registry.sheet) problems.push(`no registry sheet: ${r.entryNumber}`);
  if (/Socio único|Juez:|NIF\/CIF/.test(JSON.stringify(r)))
    problems.push(`personal data marker in ${r.entryNumber}`);
}
console.log(JSON.stringify(out[0], null, 2));
if (problems.length) {
  console.error("SMOKE FAILED", problems.slice(0, 20));
  process.exit(1);
}
console.log("SMOKE OK");
