/**
 * Live smoke test against SEC EDGAR.
 * 1. The Store prefill input.
 * 2. Per-ticker with details (submissions + main documents).
 * 3. A larger unfiltered daily-feed pull.
 * Usage: npm run smoke -w actors/sec-8k-material-events [-- <maxResults>]
 */
import { readFileSync } from "node:fs";
import { EdgarClient } from "../src/edgar.js";
import type { EventRecord } from "../src/eightk.js";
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
  const out: EventRecord[] = [];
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
  });
  if (!out.length) problems.push(`${label}: no filings`);
  for (const r of out) {
    if (
      !r.companyName ||
      !r.cik ||
      !/^\d{10}-\d{2}-\d{6}$/.test(r.accessionNumber) ||
      !r.filingDate ||
      r.filingDate < window.from ||
      r.filingDate > window.to ||
      !r.documentUrl
    )
      problems.push(`${label}: bad record ${JSON.stringify(r).slice(0, 400)}`);
    if (input.items.length && !r.items.some((i) => input.items.includes(i)))
      problems.push(`${label}: item filter leaked ${r.accessionNumber}`);
    if (input.includeDetails && !r.text)
      problems.push(`${label}: no text ${r.accessionNumber}`);
  }
  return out;
}

const pre = await run("prefill", prefill);
console.log(JSON.stringify(pre.slice(0, 2), null, 2));
const t = await run("ticker", {
  tickers: ["AAPL", "MSFT"],
  lastNDays: 365,
  includeDetails: true,
  maxResults: 4,
});
console.log(JSON.stringify(t[0], null, 2).slice(0, 3000));
const max = Number(process.argv[2] ?? 300);
const all = await run("bulk", { lastNDays: 3, maxResults: max });
const share = (f: (r: EventRecord) => boolean) =>
  `${Math.round((100 * all.filter(f).length) / all.length)}%`;
console.log("bulk field coverage", {
  ticker: share((r) => r.tickers.length > 0),
  items: share((r) => r.items.length > 0),
  earnings: share((r) => r.items.includes("2.02")),
  execChange: share((r) => r.items.includes("5.02")),
  amendments: share((r) => r.isAmendment),
  eventDate: share((r) => !!r.eventDate),
});

if (problems.length) {
  console.error("SMOKE FAILED", problems.slice(0, 20));
  process.exit(1);
}
console.log("SMOKE OK");
