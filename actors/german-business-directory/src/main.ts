import { Actor, log } from "apify";
import { isBlockPage } from "./directories.js";
import { Client, gotFetch } from "./http.js";
import { InputError, normalizeInput, type RawInput } from "./input.js";
import { runDirectory } from "./run.js";

await Actor.init();

try {
  const raw = await Actor.getInput<RawInput>();
  let input;
  try {
    input = normalizeInput(raw);
  } catch (e) {
    if (e instanceof InputError)
      await Actor.fail(`Invalid input: ${e.message}`);
    throw e;
  }
  log.info(
    `${input.searches.length} search(es), ${input.detailUrls.length} entry URL(s), up to ${input.maxItemsPerSearch} per search and ${input.maxItems} in total, details ${input.includeDetails ? "on" : "off"}.`,
  );
  for (const w of input.warnings) log.warning(w);

  const charging = Actor.getChargingManager();
  if (charging.getPricingInfo().isPayPerEvent) {
    const affordable = charging.calculateMaxEventChargeCountWithinLimit(
      input.includeDetails ? "listing-with-details" : "listing",
    );
    if (affordable <= 0) {
      log.warning("Max charge per run is too low for a single row.");
      await Actor.exit();
    }
    if (affordable < input.maxItems) input.maxItems = affordable;
  }

  let proxy;
  if (raw?.proxyConfiguration) {
    try {
      proxy = await Actor.createProxyConfiguration(raw.proxyConfiguration);
    } catch (e) {
      log.warning(`Proxy unavailable, continuing without: ${String(e)}`);
    }
  }
  const prefix = `gbd${Math.floor(Math.random() * 1e8)}`;
  let session = 0;
  const client = new Client({
    fetch: gotFetch(
      proxy ? () => proxy.newUrl(`${prefix}_${session}`) : undefined,
    ),
    fallbackFetch: proxy ? gotFetch() : undefined,
    rotate: () => {
      session += 1;
    },
    isBlockPage,
    log: (m) => log.warning(m),
  });

  const stats = await runDirectory(input, {
    get: (url) => client.get(url),
    log: (m) => log.warning(m),
    emit: async (item, event) => {
      const res = await Actor.pushData(item, event);
      return !res.eventChargeLimitReached;
    },
  });
  log.info(
    `Done after ${client.requests} requests (${client.blocks} blocked, ${client.errors} errors): ${JSON.stringify(stats)}`,
  );
  const notFound = stats.searches.filter((s) => s.status === "notFound");
  const failed = stats.searches.filter((s) => s.status === "failed");
  await Actor.setStatusMessage(
    `${stats.emitted} businesses (${stats.detailed} with details) from ${stats.searches.length} search(es), ${stats.pages} list page(s)` +
      (notFound.length
        ? `; not found: ${notFound.map((s) => s.search).join(", ")}`
        : "") +
      (failed.length ? `; ${failed.length} failed` : "") +
      (stats.stopReason === "budget" ? " (stopped at max charge)" : ""),
    { isStatusMessageTerminal: true },
  );
  await Actor.exit();
} catch (e) {
  log.exception(e as Error, "Run failed");
  await Actor.fail((e as Error).message);
}
