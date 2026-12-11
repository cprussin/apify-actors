import { Actor, log } from "apify";
import { InputError, normalizeInput, type RawInput } from "./input.js";
import { JobTechClient } from "./jobtech.js";
import { runSearch } from "./run.js";

export const JOB_EVENT = "job";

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
    `Platsbanken search` +
      (input.query ? ` "${input.query}"` : "") +
      (input.municipalities.length
        ? `, municipalities ${input.municipalities.join(", ")}`
        : "") +
      (input.regions.length ? `, regions ${input.regions.join(", ")}` : "") +
      (input.occupationFields.length
        ? `, occupation fields ${input.occupationFields.join(", ")}`
        : "") +
      (input.publishedAfter
        ? `, published after ${input.publishedAfter}`
        : "") +
      `, up to ${input.maxItems} ads.`,
  );
  for (const w of input.warnings) log.warning(w);

  const charging = Actor.getChargingManager();
  if (charging.getPricingInfo().isPayPerEvent) {
    const affordable =
      charging.calculateMaxEventChargeCountWithinLimit(JOB_EVENT);
    if (affordable <= 0) {
      log.warning("Max charge per run is too low for a single ad.");
      await Actor.exit();
    }
    if (affordable < input.maxItems) {
      log.info(`Budget allows ${affordable} ads.`);
      input.maxItems = affordable;
    }
  }

  const client = new JobTechClient({ log: (m) => log.warning(m) });
  const stats = await runSearch(input, {
    search: (p) => client.search(p),
    emit: async (item) => {
      const res = await Actor.pushData(item, JOB_EVENT);
      return !res.eventChargeLimitReached;
    },
  });

  log.info(`Done: ${JSON.stringify({ ...stats, requests: client.requests })}`);
  await Actor.setStatusMessage(
    `${stats.emitted} job ads` +
      (stats.total !== null ? ` (${stats.total} matching)` : "") +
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
