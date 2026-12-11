import { Actor, log } from "apify";
import { CrossrefClient } from "./crossref.js";
import {
  InputError,
  normalizeInput,
  queryHash,
  type RawInput,
} from "./input.js";
import { computeWindow, runWorks } from "./run.js";
import { loadLastUntil, saveLastUntil, STATE_STORE_NAME } from "./state.js";

export const WORK_EVENT = "work";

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
  for (const w of input.warnings) log.warning(w);

  const charging = Actor.getChargingManager();
  if (charging.getPricingInfo().isPayPerEvent) {
    const affordable =
      charging.calculateMaxEventChargeCountWithinLimit(WORK_EVENT);
    if (affordable <= 0) {
      log.warning("Max charge per run is too low for a single work.");
      await Actor.exit();
    }
    if (affordable < input.maxItems) {
      log.info(`Budget allows ${affordable} works.`);
      input.maxItems = affordable;
    }
  }

  const hash = queryHash(input);
  const tracked = input.mode !== "search" && !input.fromDate;
  const kv = tracked ? await Actor.openKeyValueStore(STATE_STORE_NAME) : null;
  const lastUntil = kv ? await loadLastUntil(kv, hash) : null;
  const window = computeWindow(
    input,
    lastUntil,
    new Date().toISOString().slice(0, 10),
  );
  log.info(
    `Crossref ${input.mode}` +
      (input.query ? ` "${input.query}"` : "") +
      (window.from || window.until
        ? `, ${input.dateField} ${window.from ?? "…"} .. ${window.until ?? "…"}`
        : "") +
      (tracked ? ` (since last run: ${lastUntil ?? "first run"})` : "") +
      `, up to ${input.maxItems} works.`,
  );

  const client = new CrossrefClient({
    ...(input.contactEmail ? { mailto: input.contactEmail } : {}),
    log: (m) => log.warning(m),
  });
  const stats = await runWorks(input, window, {
    works: (p) => client.works(p),
    emit: async (item) => {
      const res = await Actor.pushData(item, WORK_EVENT);
      return !res.eventChargeLimitReached;
    },
  });

  let saved = false;
  if (kv && window.until && stats.stopReason === "end") {
    await saveLastUntil(kv, hash, window.until);
    saved = true;
  } else if (kv)
    log.warning(
      `Output ${stats.emitted} of ${stats.total} works; the next run starts again from ${window.from}. Raise maxItems or the max charge to get them all.`,
    );

  log.info(
    `Done: ${JSON.stringify({ ...stats, saved, requests: client.requests })}`,
  );
  await Actor.setStatusMessage(
    (stats.stopReason === "empty-window"
      ? `No new full day since the last run (${lastUntil}).`
      : `${stats.emitted} works` +
        (stats.total !== null ? ` (${stats.total} matching)` : "") +
        (window.from || window.until
          ? `, ${input.dateField} ${window.from ?? "…"} .. ${window.until ?? "…"}`
          : "")) +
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
