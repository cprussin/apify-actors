import { Actor, log } from "apify";
import {
  filtersHash,
  InputError,
  normalizeInput,
  type RawInput,
} from "./input.js";
import { GovUkClient } from "./register.js";
import { runRegister } from "./run.js";
import { loadSnapshot, saveSnapshot, STATE_STORE_NAME } from "./state.js";

export const RECORD_EVENT = "sponsor-record";
export const CHANGE_EVENT = "sponsor-change";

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
  const event = input.mode === "changes" ? CHANGE_EVENT : RECORD_EVENT;
  const f = input.filters;
  log.info(
    `UK visa sponsors, ${input.mode} mode` +
      (f.nameWords.length ? `, name "${f.nameWords.join(" ")}"` : "") +
      (f.towns.length ? `, towns ${f.towns.join(", ")}` : "") +
      (f.counties.length ? `, counties ${f.counties.join(", ")}` : "") +
      (f.routes.length ? `, routes ${f.routes.join(", ")}` : "") +
      (f.ratings.length ? `, ratings ${f.ratings.join(", ")}` : "") +
      (input.mode === "changes"
        ? `, change types ${input.changeTypes.join(", ")}`
        : "") +
      `, up to ${input.maxItems} records.`,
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
      log.info(`Budget allows ${affordable} records.`);
      input.maxItems = affordable;
    }
  }

  const client = new GovUkClient({ log: (m) => log.warning(m) });
  const hash = filtersHash(input.filters);
  const kv =
    input.mode === "changes"
      ? await Actor.openKeyValueStore(STATE_STORE_NAME)
      : null;
  const stats = await runRegister(input, {
    locate: () => client.currentCsv(),
    download: (loc) => client.download(loc),
    ...(kv
      ? {
          loadSnapshot: () => loadSnapshot(kv, hash),
          saveSnapshot: (s) => saveSnapshot(kv, hash, s),
        }
      : {}),
    emit: async (item) => {
      const res = await Actor.pushData(item, event);
      return !res.eventChargeLimitReached;
    },
    log: (m) => log.info(m),
  });

  log.info(`Done: ${JSON.stringify({ ...stats, requests: client.requests })}`);
  let msg: string;
  if (input.mode === "search")
    msg = `${stats.emitted} sponsors (${stats.matching} matching of ${stats.sponsors}) from the ${stats.registerDate} register`;
  else if (stats.baseline)
    msg = `Baseline saved (${stats.registerDate} register, ${stats.sponsors} sponsors). The next run outputs the changes since now.`;
  else if (stats.unchanged)
    msg = `No new register since the last run (${stats.registerDate}).`;
  else
    msg =
      `${stats.emitted} changes ${stats.previousRegisterDate} → ${stats.registerDate}` +
      (stats.changeCounts && Object.keys(stats.changeCounts).length
        ? ` (${Object.entries(stats.changeCounts)
            .map(([k, v]) => `${v} ${k}`)
            .join(", ")})`
        : "") +
      (stats.snapshotSaved === false
        ? `; snapshot kept (only ${stats.emitted} of ${stats.matching} output)`
        : "");
  if (stats.stopReason === "budget") msg += " (stopped at max charge)";
  if (input.warnings.length)
    msg += `. Input warnings: ${input.warnings.join(" ")}`;
  await Actor.setStatusMessage(msg, { isStatusMessageTerminal: true });
  await Actor.exit();
} catch (e) {
  log.exception(e as Error, "Run failed");
  await Actor.fail((e as Error).message);
}
