import { Actor, log } from "apify";
import { FreelancermapClient, type FetchLike } from "./http.js";
import { InputError, normalizeInput, type RawInput } from "./input.js";
import { runScrape } from "./run.js";
import { Seen, stateKey } from "./state.js";

export const CHARGE_EVENT = "project";
export const STATE_STORE = "freelancermap-projects-state";

await Actor.init();

let saveState: (() => Promise<void>) | undefined;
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
    `Up to ${input.maxProjects} projects per domain from ${input.domains.map((d) => `freelancermap.${d}`).join(", ")}` +
      (input.keywords.length ? ` matching ${input.keywords.join(", ")}` : "") +
      (input.mode === "newSinceLastRun" ? ", new since the last run" : "") +
      (input.includeDetails ? ", with project pages" : ", listing data only") +
      ".",
  );

  let seen: Seen | undefined;
  if (input.mode === "newSinceLastRun") {
    const store = await Actor.openKeyValueStore(STATE_STORE);
    const key = stateKey({
      domains: [...input.domains].sort(),
      keywords: input.keywords.map((k) => k.toLowerCase()).sort(),
    });
    const s = new Seen(await store.getValue(key));
    seen = s;
    saveState = () => store.setValue(key, s.toJSON());
    Actor.on("persistState", saveState);
    log.info(
      `State "${key}" in store "${STATE_STORE}": ${s.size} projects seen before.`,
    );
  }

  const charging = Actor.getChargingManager();
  if (charging.getPricingInfo().isPayPerEvent) {
    const affordable =
      charging.calculateMaxEventChargeCountWithinLimit(CHARGE_EVENT);
    if (affordable <= 0) {
      log.warning("Max charge per run is too low for a single project.");
      await Actor.exit();
    }
    if (affordable < input.maxProjects * input.domains.length)
      log.info(`Budget allows ${affordable} projects in total.`);
  }

  const client = new FreelancermapClient(
    globalThis.fetch as unknown as FetchLike,
    { log: (m) => log.warning(m) },
  );

  const stats = await runScrape(input, {
    client,
    seen,
    log: (m) => log.warning(m),
    emit: async (rec) => {
      const res = await Actor.pushData(rec, CHARGE_EVENT);
      return !res.eventChargeLimitReached;
    },
  });
  await saveState?.();

  log.info(`Done: ${JSON.stringify({ ...stats, requests: client.requests })}`);
  const per = Object.entries(stats.domains)
    .map(([d, s]) => `${d} ${s.status === "ok" ? s.emitted : s.status}`)
    .join(", ");
  if (Object.values(stats.domains).every((s) => s.status === "skipped"))
    await Actor.fail(
      `No domain could be scraped: ${Object.values(stats.domains)
        .map((s) => s.message)
        .join("; ")}`,
    );
  await Actor.setStatusMessage(
    `${stats.emitted} projects (${per})` +
      (stats.stopReason === "budget" ? " (stopped at max charge)" : ""),
    { isStatusMessageTerminal: true },
  );
  await Actor.exit();
} catch (e) {
  log.exception(e as Error, "Run failed");
  await saveState?.().catch(() => {});
  await Actor.fail((e as Error).message);
}
