/**
 * Live smoke test: every source, next 30 days, default filters.
 * Usage: npm run smoke -w actors/economic-release-calendar
 */
import type { ChangeRow } from "../src/diff.js";
import type { ReleaseEvent } from "../src/events.js";
import { Http } from "../src/http.js";
import { normalizeInput } from "../src/input.js";
import { runCalendar } from "../src/run.js";
import { todayIn } from "../src/time.js";

const http = new Http({ log: console.warn });
const input = normalizeInput({ maxItems: 5000 }, todayIn("America/New_York"));
const out: (ReleaseEvent | ChangeRow)[] = [];
const started = Date.now();
const result = await runCalendar(input, {
  http,
  emit: async (r) => (out.push(r), true),
  log: console.log,
  warn: console.warn,
});
console.table(result.sources);
console.log({
  window: `${input.dateFrom}..${input.dateTo}`,
  releases: result.releases,
  requests: http.requests,
  seconds: (Date.now() - started) / 1000,
});
const bySource = (s: string) => out.find((r) => r.source === s);
console.log(
  JSON.stringify(
    [bySource("omb"), bySource("ons"), bySource("eurostat")],
    null,
    2,
  ),
);

const problems: string[] = [];
for (const s of result.sources)
  if (s.status !== "ok")
    problems.push(`${s.source}: ${s.status} ${s.message ?? ""}`);
if (!out.some((r) => r.agency === "BLS")) problems.push("no BLS rows");
if (!out.some((r) => r.agency === "EUROSTAT"))
  problems.push("no Eurostat rows");
if (problems.length) {
  console.error("SMOKE FAILED", problems);
  process.exit(1);
}
console.log("SMOKE OK");
