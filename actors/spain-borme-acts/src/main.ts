import { Actor, log } from "apify";
import { BormeClient } from "./borme.js";
import {
  InputError,
  madridToday,
  normalizeInput,
  type RawInput,
} from "./input.js";
import { runActs, type Cursor } from "./run.js";

export const ACT_EVENT = "company-act";
export const STATE_STORE_NAME = "spain-borme-acts-state";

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
    `BORME ${input.mode}` +
      (input.dates
        ? ` ${input.dates[0]}..${input.dates.at(-1)}`
        : input.mode === "sinceLastRun"
          ? ` (state "${input.stateKey}")`
          : " (latest BORME)") +
      (input.companyNames.length
        ? `, companies: ${input.companyNames.join(" | ")}`
        : "") +
      (input.actTypes.length ? `, acts: ${input.actTypes.join(",")}` : "") +
      (input.cnaePrefixes.length
        ? `, CNAE: ${input.cnaePrefixes.join(",")}`
        : "") +
      (input.provinces.length
        ? `, provinces: ${input.provinces.join(",")}`
        : "") +
      (input.minCapital !== null ? `, capital ≥ €${input.minCapital}` : "") +
      `, up to ${input.maxItems} records.`,
  );
  for (const w of input.warnings) log.warning(w);

  const charging = Actor.getChargingManager();
  if (charging.getPricingInfo().isPayPerEvent) {
    const affordable =
      charging.calculateMaxEventChargeCountWithinLimit(ACT_EVENT);
    if (affordable <= 0) {
      log.warning("Max charge per run is too low for a single record.");
      await Actor.exit();
    }
    if (affordable < input.maxItems) {
      log.info(`Budget allows ${affordable} records.`);
      input.maxItems = affordable;
    }
  }

  const client = new BormeClient({ log: (m) => log.warning(m) });
  const robots = await client.loadRobots();
  log.info(`robots.txt loaded: ${robots.ruleCount} rules.`);

  const store =
    input.mode === "sinceLastRun"
      ? await Actor.openKeyValueStore(STATE_STORE_NAME)
      : null;
  const key = `CURSOR-${input.stateKey}`;

  const stats = await runActs(input, {
    sumario: (d) => client.sumario(d),
    page: (doc) => client.page(doc),
    allowed: (u) => client.allowed(u),
    emit: async (item) => {
      const res = await Actor.pushData(item, ACT_EVENT);
      return !res.eventChargeLimitReached;
    },
    loadCursor: async () => (store ? store.getValue<Cursor>(key) : null),
    saveCursor: async (c) => {
      if (store) await store.setValue(key, c);
    },
    today: madridToday(),
    log: (m) => log.info(m),
  });

  log.info(`Done: ${JSON.stringify({ ...stats, requests: client.requests })}`);
  await Actor.setStatusMessage(
    `${stats.emitted} company acts from ${stats.bormeDays} BORME day(s)` +
      (stats.docsSkippedByRobots
        ? `, ${stats.docsSkippedByRobots} documents skipped (robots.txt)`
        : "") +
      (stats.stopReason === "budget" ? " (stopped at max charge)" : "") +
      (stats.stopReason === "maxItems" ? " (stopped at maxItems)" : "") +
      (!stats.bormeDays ? ". No BORME published for the requested days" : "") +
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
