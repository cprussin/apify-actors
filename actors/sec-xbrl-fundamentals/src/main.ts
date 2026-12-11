import { Actor, log } from "apify";
import { SecClient } from "./edgar.js";
import { InputError, normalizeInput, type RawInput } from "./input.js";
import {
  COMPANY_EVENT,
  FRAME_EVENT,
  runCompanies,
  runScreener,
} from "./run.js";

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
  const event = input.mode === "company" ? COMPANY_EVENT : FRAME_EVENT;
  log.info(
    input.mode === "company"
      ? `Company mode: ${input.companies.join(", ")}; ${input.periodTypes.join("/")}` +
          (input.fromYear !== null ? `, from FY${input.fromYear}` : "") +
          (input.toYear !== null ? `, to FY${input.toYear}` : "") +
          `, up to ${input.maxItems} records.`
      : `Screener: ${input.metric.key} (${input.metric.tags.join(" / ")}, ${input.metric.unit}) for ${input.period}` +
          (input.minValue !== null ? `, ≥ ${input.minValue}` : "") +
          (input.maxValue !== null ? `, ≤ ${input.maxValue}` : "") +
          (input.states.length ? `, states ${input.states.join(",")}` : "") +
          `, sorted ${input.sortBy}, up to ${input.maxItems} rows.`,
  );
  for (const w of input.warnings) log.warning(w);

  const charging = Actor.getChargingManager();
  if (charging.getPricingInfo().isPayPerEvent) {
    const affordable = charging.calculateMaxEventChargeCountWithinLimit(event);
    if (affordable <= 0) {
      log.warning("Max charge per run is too low for a single record.");
      await Actor.exit();
    }
    if (affordable < input.maxItems) {
      log.info(`Budget allows ${affordable} records; limiting to that.`);
      input.maxItems = affordable;
    }
  }

  const client = new SecClient({
    userAgent: process.env.SEC_USER_AGENT,
    log: (m) => log.warning(m),
  });
  const deps = {
    client,
    log: (m: string) => log.warning(m),
    emit: async (item: object) => {
      const res = await Actor.pushData(item, event);
      return !res.eventChargeLimitReached;
    },
  };
  const stats =
    input.mode === "company"
      ? await runCompanies(input, deps)
      : await runScreener(input, deps);

  log.info(`Done: ${JSON.stringify({ ...stats, requests: client.requests })}`);
  await Actor.setStatusMessage(
    (input.mode === "company"
      ? `${stats.emitted} company periods from ${stats.companies} companies`
      : `${stats.emitted} of ${stats.matched} filers for ${input.metric.key} ${input.period}`) +
      (stats.failed ? `, ${stats.failed} companies without XBRL data` : "") +
      (stats.stopReason === "budget" ? " (stopped at max charge)" : "") +
      (input.warnings.length ? `. ${input.warnings.join(" ")}` : ""),
    { isStatusMessageTerminal: true },
  );
  await Actor.exit();
} catch (e) {
  log.exception(e as Error, "Run failed");
  await Actor.fail((e as Error).message);
}
