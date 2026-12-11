import { Actor, log } from "apify";
import { InputError, normalizeInput, type RawInput } from "./input.js";
import { ProPublicaClient } from "./propublica.js";
import { runSearch } from "./run.js";

export const CHARGE_EVENT = "organization";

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
    "Nonprofits" +
      (input.query ? ` matching "${input.query}"` : "") +
      (input.eins.length ? `, ${input.eins.length} EINs` : "") +
      (input.state ? `, state ${input.state}` : "") +
      (input.nteeCategory ? `, NTEE group ${input.nteeCategory}` : "") +
      (input.subsection !== undefined ? `, 501(c)(${input.subsection})` : "") +
      (input.includeFinancials ? ", with 990 financials" : "") +
      `, max ${input.maxResults}.`,
  );

  const charging = Actor.getChargingManager();
  if (charging.getPricingInfo().isPayPerEvent) {
    const affordable =
      charging.calculateMaxEventChargeCountWithinLimit(CHARGE_EVENT);
    if (affordable <= 0) {
      log.warning("Max charge per run is too low for a single organization.");
      await Actor.exit();
    }
    if (affordable < input.maxResults) {
      log.info(`Budget allows ${affordable} organizations; limiting to that.`);
      input.maxResults = affordable;
    }
  }

  const client = new ProPublicaClient({
    log: (m) => log.warning(m),
  });

  const stats = await runSearch(input, {
    client,
    log: (m) => log.warning(m),
    emit: async (item) => {
      const res = await Actor.pushData(item, CHARGE_EVENT);
      return !res.eventChargeLimitReached;
    },
  });

  log.info(`Done: ${JSON.stringify({ ...stats, requests: client.requests })}`);
  await Actor.setStatusMessage(
    `Found ${stats.emitted} nonprofits` +
      (stats.totalResults !== null
        ? ` (${stats.totalResults} search matches)`
        : "") +
      (stats.stopReason === "budget" ? " (stopped at max charge)" : ""),
    { isStatusMessageTerminal: true },
  );
  await Actor.exit();
} catch (e) {
  log.exception(e as Error, "Run failed");
  await Actor.fail((e as Error).message);
}
