import { Actor, log } from "apify";
import { gotFetch } from "./got-fetch.js";
import { HabitacliaClient } from "./http.js";
import { InputError, normalizeInput, type RawInput } from "./input.js";
import { RobotsError, runHabitaclia } from "./run.js";

export const LISTING_EVENT = "listing";
export const ROBOTS_AGENT = "habitaclia-listings";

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
    `${input.operation === "rent" ? "Rent" : "Buy"}: ${input.searches.length} search(es), up to ${input.maxItems} listings.`,
  );
  for (const s of input.searches) log.info(`Search: ${s.url}`);
  for (const w of input.warnings) log.warning(w);

  const charging = Actor.getChargingManager();
  if (charging.getPricingInfo().isPayPerEvent) {
    const affordable =
      charging.calculateMaxEventChargeCountWithinLimit(LISTING_EVENT);
    if (affordable <= 0) {
      log.warning("Max charge per run is too low for a single listing.");
      await Actor.exit();
    }
    if (affordable < input.maxItems) {
      log.info(`Budget allows ${affordable} listings.`);
      input.maxItems = affordable;
    }
  }

  let proxy;
  if (raw?.proxyConfiguration) {
    try {
      proxy = await Actor.createProxyConfiguration(raw.proxyConfiguration);
    } catch (e) {
      log.warning(`Proxy unavailable, continuing without: ${String(e)}`);
    }
  }
  // Same proxy session until a request fails, then a fresh one; direct
  // requests when the proxy keeps failing.
  const prefix = `hab${Math.floor(Math.random() * 1e8)}`;
  let session = 0;
  if (proxy) log.info("Using Apify Proxy.");
  const client = new HabitacliaClient({
    fetch: gotFetch(
      proxy ? () => proxy.newUrl(`${prefix}_${session}`) : undefined,
    ),
    fallbackFetch: proxy ? gotFetch() : undefined,
    rotate: () => {
      session += 1;
    },
    ...(proxy ? { rotatedDelayMs: 1000, maxRetries: 6 } : {}),
    timeoutMs: 30_000,
    maxRequestMs: 90_000,
    maxFailingMs: 180_000,
    log: (m) => log.warning(m),
  });

  let stats;
  try {
    stats = await runHabitaclia(input, {
      get: (url) => client.get(url),
      log: (m) => log.warning(m),
      robotsAgent: ROBOTS_AGENT,
      onRobots: (allowed) => {
        client.allow = allowed;
      },
      emit: async (item) => {
        const res = await Actor.pushData(item, LISTING_EVENT);
        return !res.eventChargeLimitReached;
      },
    });
  } catch (e) {
    if (e instanceof RobotsError) await Actor.fail(e.message);
    throw e;
  }

  log.info(
    `Done after ${client.requests} requests (${client.blocks} blocked, ${client.errors} errors): ${JSON.stringify(stats)}`,
  );
  const failed = stats.searches.filter((s) => s.status === "failed");
  await Actor.setStatusMessage(
    `${stats.emitted} listings from ${stats.pages} search page(s)` +
      (failed.length
        ? `, failed: ${failed.map((s) => `${s.search} (${s.error})`).join(", ")}`
        : "") +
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
