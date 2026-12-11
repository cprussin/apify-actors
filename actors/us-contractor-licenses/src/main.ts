import { Actor, log } from "apify";
import { InputError, normalizeInput, type RawInput } from "./input.js";
import { runFeed } from "./run.js";
import { SocrataClient } from "./socrata.js";

export const CHARGE_EVENT = "license-record";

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

  const today = new Date().toISOString().slice(0, 10);
  log.info(
    `Contractor licenses in ${input.states.join(", ")}` +
      (input.activeOnly ? " (active only)" : "") +
      (input.issuedAfter ? `, issued on/after ${input.issuedAfter}` : "") +
      ` (max ${input.maxItems}).`,
  );

  const charging = Actor.getChargingManager();
  if (charging.getPricingInfo().isPayPerEvent) {
    const affordable =
      charging.calculateMaxEventChargeCountWithinLimit(CHARGE_EVENT);
    if (affordable <= 0) {
      log.warning("Max charge per run is too low for a single result.");
      await Actor.exit();
    }
    if (affordable < input.maxItems) {
      log.info(`Budget allows ${affordable} results; limiting to that.`);
      input.maxItems = affordable;
    }
  }

  const client = new SocrataClient({
    appToken: process.env.SOCRATA_APP_TOKEN,
    log: (m) => log.warning(m),
  });

  const stats = await runFeed(input, {
    client,
    today,
    log: (m) => log.warning(m),
    emit: async (item) => {
      const res = await Actor.pushData(item, CHARGE_EVENT);
      return !res.eventChargeLimitReached;
    },
  });

  log.info(`Done: ${JSON.stringify(stats)}`);
  const perState = Object.entries(stats.states)
    .map(
      ([c, s]) =>
        `${c} ${s.status === "ok" || s.status === "exhausted" ? s.emitted : s.status}`,
    )
    .join(", ");
  await Actor.setStatusMessage(
    `Found ${stats.emitted} contractor licenses (${perState})` +
      (stats.stopReason === "budget" ? " (stopped at max charge)" : ""),
    { isStatusMessageTerminal: true },
  );
  await Actor.exit();
} catch (e) {
  log.exception(e as Error, "Run failed");
  await Actor.fail((e as Error).message);
}
