import { Actor, log } from "apify";
import { gotFetch } from "./got-fetch.js";
import { QuintoAndarClient } from "./http.js";
import { InputError, normalizeInput, type RawInput } from "./input.js";
import { RobotsError, runListings } from "./run.js";

export const CHARGE_EVENT = "listing";
export const ROBOTS_AGENT = "quintoandar-listings";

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
    `${input.searches.length} location(s), ${input.listings.length} listing URL(s), up to ${input.maxItems} listings, details ${input.includeDetails ? "on" : "off"}, neighbourhoods ${input.includeNeighbourhoods ? "on" : "off"}.`,
  );
  for (const w of input.warnings) log.warning(w);

  const charging = Actor.getChargingManager();
  if (charging.getPricingInfo().isPayPerEvent) {
    const affordable =
      charging.calculateMaxEventChargeCountWithinLimit(CHARGE_EVENT);
    if (affordable <= 0) {
      log.warning("Max charge per run is too low for a single item.");
      await Actor.exit();
    }
    if (affordable < input.maxItems) {
      log.info(`Budget allows ${affordable} items.`);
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
  const prefix = `qa${Math.floor(Math.random() * 1e8)}`;
  let session = 0;
  if (proxy) log.info("Using Apify Proxy.");
  const client = new QuintoAndarClient({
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
    stats = await runListings(input, {
      get: (url) => client.get(url),
      log: (m) => log.warning(m),
      robotsAgent: ROBOTS_AGENT,
      onRobots: (allowed) => {
        client.allow = allowed;
      },
      emit: async (item) => {
        const res = await Actor.pushData(item, CHARGE_EVENT);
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
  await Actor.setStatusMessage(
    `${stats.emitted} listings from ${stats.pages} search page(s)` +
      (input.includeDetails ? `, ${stats.detailPages} listing page(s)` : "") +
      (stats.missingListings
        ? `, ${stats.missingListings} listing(s) no longer available`
        : "") +
      (stats.detailErrors
        ? `, ${stats.detailErrors} listing page(s) failed`
        : "") +
      (stats.searches.some((s) => s.status === "failed")
        ? `, failed: ${stats.searches
            .filter((s) => s.status === "failed")
            .map((s) => s.search)
            .join(", ")}`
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
