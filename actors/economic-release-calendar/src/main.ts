import { Actor, log } from "apify";
import type { Snapshot } from "./diff.js";
import { Http } from "./http.js";
import { InputError, normalizeInput, type RawInput } from "./input.js";
import { runCalendar } from "./run.js";
import { todayIn } from "./time.js";

export const RELEASE_EVENT = "release-event";
export const CHANGE_EVENT = "change-alert";
export const STATE_STORE_NAME = "economic-release-calendar-state";
export const ICS_KEY = "calendar.ics";

await Actor.init();

try {
  let input;
  try {
    input = normalizeInput(
      await Actor.getInput<RawInput>(),
      todayIn("America/New_York"),
    );
  } catch (e) {
    if (e instanceof InputError) {
      await Actor.fail(`Invalid input: ${e.message}`);
    }
    throw e;
  }
  log.info(
    `Releases ${input.dateFrom}..${input.dateTo}, mode ${input.mode}` +
      (input.countries.length
        ? `, countries ${input.countries.join(",")}`
        : "") +
      (input.agencies.length ? `, agencies ${input.agencies.join(",")}` : "") +
      (input.indicators.length
        ? `, indicators ${input.indicators.join(",")}`
        : "") +
      `, up to ${input.maxItems} rows.`,
  );
  for (const w of input.warnings) log.warning(w);

  const event = input.mode === "changes" ? CHANGE_EVENT : RELEASE_EVENT;
  const charging = Actor.getChargingManager();
  if (charging.getPricingInfo().isPayPerEvent) {
    const affordable = charging.calculateMaxEventChargeCountWithinLimit(event);
    if (affordable <= 0) {
      log.warning("Max charge per run is too low for a single row.");
      await Actor.exit();
    }
    if (affordable < input.maxItems) {
      log.info(`Budget allows ${affordable} rows.`);
      input.maxItems = affordable;
    }
  }

  const http = new Http({ log: (m) => log.warning(m) });
  const store =
    input.mode === "changes"
      ? await Actor.openKeyValueStore(STATE_STORE_NAME)
      : null;
  const key = `SNAPSHOT-${input.stateKey}`;

  const result = await runCalendar(input, {
    http,
    emit: async (row) => {
      const res = await Actor.pushData(
        row,
        row.type === "change" ? CHANGE_EVENT : RELEASE_EVENT,
      );
      return !res.eventChargeLimitReached;
    },
    loadSnapshot: async () => (store ? store.getValue<Snapshot>(key) : null),
    saveSnapshot: async (s) => {
      if (store) await store.setValue(key, s);
    },
    saveIcs: async (ics) => {
      await Actor.setValue(ICS_KEY, ics, { contentType: "text/calendar" });
      log.info(`ICS file saved to the key-value store as ${ICS_KEY}.`);
    },
    log: (m) => log.info(m),
    warn: (m) => log.warning(m),
  });

  log.info(`Done: ${JSON.stringify({ ...result, requests: http.requests })}`);
  const skipped = result.sources.filter(
    (s) => s.status === "skipped-robots" || s.status === "failed",
  );
  await Actor.setStatusMessage(
    (input.mode === "changes"
      ? result.baseline
        ? `Baseline saved (${result.releases} releases); changes are reported from the next run`
        : `${result.changes} changes in ${result.releases} releases`
      : `${result.emitted} releases ${input.dateFrom}..${input.dateTo}`) +
      (skipped.length
        ? `. Skipped: ${skipped.map((s) => `${s.source} (${s.status})`).join(", ")}`
        : "") +
      (result.stopReason === "budget" ? " (stopped at max charge)" : "") +
      (result.stopReason === "maxItems" ? " (stopped at maxItems)" : ""),
    { isStatusMessageTerminal: true },
  );
  await Actor.exit();
} catch (e) {
  log.exception(e as Error, "Run failed");
  await Actor.fail((e as Error).message);
}
