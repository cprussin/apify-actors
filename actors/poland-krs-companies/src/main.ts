import { Actor, log } from "apify";
import { InputError, normalizeInput, type RawInput } from "./input.js";
import { KrsClient } from "./krs.js";
import { runLookup } from "./run.js";

export const RECORD_EVENT = "company-record";

await Actor.init();

try {
  let input;
  try {
    input = normalizeInput(await Actor.getInput<RawInput>());
  } catch (e) {
    if (e instanceof InputError) {
      await Actor.fail(`Invalid input: ${e.message}`);
    }
    throw e;
  }
  log.info(
    `KRS lookup` +
      (input.krsNumbers.length
        ? `: ${input.krsNumbers.length} KRS numbers`
        : "") +
      (input.dates.length
        ? `, changed ${input.dates[0]}..${input.dates.at(-1)}` +
          (input.hours ? ` hours ${input.hours.from}-${input.hours.to}` : "")
        : "") +
      (input.newlyRegisteredOnly ? ", newly registered only" : "") +
      `, register ${input.registers.join("/")}, up to ${input.maxItems} records.`,
  );
  for (const w of input.warnings) log.warning(w);

  const charging = Actor.getChargingManager();
  if (charging.getPricingInfo().isPayPerEvent) {
    const affordable =
      charging.calculateMaxEventChargeCountWithinLimit(RECORD_EVENT);
    if (affordable <= 0) {
      log.warning("Max charge per run is too low for a single record.");
      await Actor.exit();
    }
    if (affordable < input.maxItems) {
      log.info(`Budget allows ${affordable} records.`);
      input.maxItems = affordable;
    }
  }

  const client = new KrsClient({ log: (m) => log.warning(m) });
  const stats = await runLookup(input, {
    company: (k, r) => client.company(k, r),
    bulletin: (d, h) => client.bulletin(d, h),
    emit: async (item) => {
      const res = await Actor.pushData(item, RECORD_EVENT);
      return !res.eventChargeLimitReached;
    },
    log: (m) => log.info(m),
  });

  log.info(`Done: ${JSON.stringify({ ...stats, requests: client.requests })}`);
  await Actor.setStatusMessage(
    `${stats.emitted} company records` +
      (stats.changed ? ` (${stats.changed} changed in range)` : "") +
      (stats.notFound ? `, ${stats.notFound} not found` : "") +
      (stats.stopReason === "budget" ? " (stopped at max charge)" : "") +
      (input.warnings.length
        ? `. Input warnings: ${input.warnings.join(" ")}`
        : ""),
    { isStatusMessageTerminal: true },
  );
  await Actor.exit();
} catch (e) {
  log.exception(e as Error, "Run failed");
  await Actor.fail((e as Error).message);
}
