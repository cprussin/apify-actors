/**
 * Live smoke test against SEC EDGAR.
 * 1. The Store prefill input.
 * 2. A per-ticker pull (data.sec.gov submissions).
 * 3. A larger unfiltered daily-feed pull to measure throughput.
 * Usage: npm run smoke -w actors/sec-form-4-insider-trades [-- <maxResults>]
 */
import { readFileSync } from "node:fs";
import { EdgarClient } from "../src/edgar.js";
import type { Form4Record } from "../src/form4.js";
import { computeWindow, normalizeInput, type RawInput } from "../src/input.js";
import { runFeed } from "../src/run.js";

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
  const window = computeWindow(input, new Date());
  const client = new EdgarClient({
    userAgent: process.env.SEC_USER_AGENT,
    log: console.warn,
  });
  const out: Form4Record[] = [];
  const started = Date.now();
  const stats = await runFeed(input, window, {
    client,
    log: console.warn,
    emit: async (r) => (out.push(r), true),
  });
  const seconds = (Date.now() - started) / 1000;
  console.log(label, {
    input: raw,
    window,
    stats,
    requests: client.requests,
    seconds,
    secondsPerFiling: out.length ? seconds / out.length : null,
  });
  if (!out.length) problems.push(`${label}: no filings`);
  for (const r of out) {
    if (
      !r.issuerName ||
      !r.issuerCik ||
      !r.insiderName ||
      !/^\d{10}-\d{2}-\d{6}$/.test(r.accessionNumber) ||
      !r.filingDate ||
      r.filingDate < window.from ||
      r.filingDate > window.to
    )
      problems.push(`${label}: bad record ${JSON.stringify(r).slice(0, 500)}`);
    if (
      input.transactionCodes.length &&
      !r.transactions.some((t) =>
        input.transactionCodes.includes(t.transactionCode ?? ""),
      )
    )
      problems.push(`${label}: code filter leaked ${r.accessionNumber}`);
  }
  return out;
}

const pre = await run("prefill", prefill);
console.log(JSON.stringify(pre.slice(0, 2), null, 2));
const aapl = await run("ticker", {
  tickers: ["AAPL"],
  lastNDays: 120,
  maxResults: 5,
});
if (aapl.some((r) => r.issuerTicker !== "AAPL"))
  problems.push("ticker: non-AAPL issuer");
const max = Number(process.argv[2] ?? 100);
const all = await run("bulk", { lastNDays: 3, maxResults: max });
const share = (f: (r: Form4Record) => boolean) =>
  `${Math.round((100 * all.filter(f).length) / all.length)}%`;
console.log("bulk field coverage", {
  amendments: share((r) => r.isAmendment),
  ticker: share((r) => !!r.issuerTicker),
  withTransactions: share((r) => r.transactionCount > 0),
  purchases: share((r) => r.sharesPurchased > 0),
  sales: share((r) => r.sharesSold > 0),
  rule10b51: share((r) => r.rule10b51 === true),
  footnotes: share((r) => Object.keys(r.footnotes).length > 0),
});

if (problems.length) {
  console.error("SMOKE FAILED", problems.slice(0, 20));
  process.exit(1);
}
console.log("SMOKE OK");
