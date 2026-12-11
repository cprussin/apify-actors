/**
 * Live smoke test against data.sec.gov.
 * 1. Company mode: AAPL annual + quarterly + TTM, plus a CIK and a name.
 * 2. Screener mode: revenue CY2024 in California above $1B.
 * Usage: npm run smoke -w actors/sec-xbrl-fundamentals
 */
import { SecClient } from "../src/edgar.js";
import type { PeriodRecord } from "../src/facts.js";
import { normalizeInput, type RawInput } from "../src/input.js";
import { runCompanies, runScreener } from "../src/run.js";
import type { FrameRecord } from "../src/screener.js";

const problems: string[] = [];
const client = new SecClient({
  userAgent: process.env.SEC_USER_AGENT,
  log: console.warn,
});

async function run(raw: RawInput) {
  const input = normalizeInput(raw);
  const out: (PeriodRecord | FrameRecord)[] = [];
  const started = Date.now();
  const deps = {
    client,
    log: console.warn,
    emit: async (r: PeriodRecord | FrameRecord) => (out.push(r), true),
  };
  const stats =
    input.mode === "company"
      ? await runCompanies(input, deps)
      : await runScreener(input, deps);
  console.log({
    raw,
    stats,
    requests: client.requests,
    seconds: (Date.now() - started) / 1000,
  });
  if (!out.length) problems.push(`${JSON.stringify(raw)}: no records`);
  return out;
}

const company = (await run({
  companies: ["AAPL", "789019", "Coca-Cola Co"],
  periodTypes: ["annual", "quarterly", "ttm"],
  fromYear: 2024,
  maxItems: 60,
})) as PeriodRecord[];
for (const r of company) {
  if (!r.revenue || !r.netIncome || !r.totalAssets || !r.sources.revenue)
    problems.push(
      `incomplete ${r.ticker} ${r.periodType} ${r.fiscalYear} ${r.fiscalPeriod}`,
    );
}
const tickers = new Set(company.map((r) => r.ticker));
for (const t of ["AAPL", "MSFT", "KO"])
  if (!tickers.has(t)) problems.push(`no records for ${t}`);
console.log(
  JSON.stringify(
    company.find((r) => r.fiscalPeriod === "Q4"),
    null,
    2,
  ),
);

const screen = (await run({
  mode: "screener",
  metric: "revenue",
  period: "CY2024",
  minValue: "1000000000",
  states: ["CA"],
  maxItems: 500,
})) as FrameRecord[];
for (const r of screen)
  if (r.state !== "CA" || r.value < 1e9) problems.push(`filter leak ${r.cik}`);
console.log(screen.length, JSON.stringify(screen[0], null, 2));

if (problems.length) {
  console.error("SMOKE FAILED", problems.slice(0, 20));
  process.exit(1);
}
console.log("SMOKE OK");
