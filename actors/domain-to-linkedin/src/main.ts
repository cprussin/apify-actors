import { Actor, log } from "apify";
import { Http } from "./http.js";
import { InputError, normalizeInput, type RawInput } from "./input.js";
import { CHARGE_EVENT, runLinkedin } from "./run.js";

await Actor.init();

try {
  let input;
  const raw = await Actor.getInput<RawInput>();
  try {
    input = normalizeInput(raw);
  } catch (e) {
    if (e instanceof InputError) {
      await Actor.fail(`Invalid input: ${e.message}`);
    }
    throw e;
  }
  log.info(
    `${input.targets.length} domain(s)` +
      (input.invalid.length ? ` (+${input.invalid.length} invalid)` : "") +
      `, up to ${input.maxPagesPerDomain} page(s) each, concurrency ${input.maxConcurrency}.`,
  );

  const charging = Actor.getChargingManager();
  if (charging.getPricingInfo().isPayPerEvent) {
    const affordable =
      charging.calculateMaxEventChargeCountWithinLimit(CHARGE_EVENT);
    if (affordable <= 0) {
      log.warning("Max charge per run is too low for a single LinkedIn match.");
      await Actor.exit();
    }
    if (affordable < input.targets.length)
      log.info(`Budget allows at most ${affordable} LinkedIn matches.`);
  }

  // Direct HTTP with the actor's own user agent; no proxy, no browser.
  const http = new Http({ log: (m) => log.debug(m) });

  const stats = await runLinkedin(input, {
    http,
    log: (m) => log.warning(m),
    // Only found rows are charged; misses, skips and errors are free.
    emit: async (item, charge) => {
      const res = charge
        ? await Actor.pushData(item, CHARGE_EVENT)
        : await Actor.pushData(item);
      return !res?.eventChargeLimitReached;
    },
  });

  log.info(`Done after ${http.requests} requests: ${JSON.stringify(stats)}`);
  await Actor.setStatusMessage(
    `${stats.found} of ${stats.domains} domain(s) with a LinkedIn company URL` +
      (stats.notFound ? `, ${stats.notFound} not found` : "") +
      (stats.skippedRobots ? `, ${stats.skippedRobots} skipped (robots)` : "") +
      (stats.errors ? `, ${stats.errors} error(s)` : "") +
      (stats.stopReason === "budget" ? " (stopped at max charge)" : ""),
    { isStatusMessageTerminal: true },
  );
  await Actor.exit();
} catch (e) {
  log.exception(e as Error, "Run failed");
  await Actor.fail((e as Error).message);
}
