import { Actor, log } from "apify";
import { BASE_URL, isBlockPage, USER_AGENT } from "./booksy.js";
import { gotFetch } from "./got-fetch.js";
import { HttpClient } from "./http.js";
import { InputError, normalizeInput, type RawInput } from "./input.js";
import { Robots } from "./robots.js";
import { runBusinesses } from "./run.js";

export const CHARGE_EVENT = "business";

await Actor.init();

try {
  let input;
  const raw = await Actor.getInput<RawInput>();
  try {
    input = normalizeInput(raw);
  } catch (e) {
    if (e instanceof InputError)
      await Actor.fail(`Invalid input: ${e.message}`);
    throw e;
  }
  log.info(
    `Country ${input.country}, category ${input.category ?? "any"}, city ${input.city ?? "any"}, ${input.businessUrls.length + input.listingUrls.length} URL(s), up to ${input.maxItems} businesses, services ${input.includeServices ? "on" : "off"}.`,
  );
  for (const w of input.warnings) log.warning(w);

  const charging = Actor.getChargingManager();
  if (charging.getPricingInfo().isPayPerEvent) {
    const affordable =
      charging.calculateMaxEventChargeCountWithinLimit(CHARGE_EVENT);
    if (affordable <= 0) {
      log.warning("Max charge per run is too low for a single business.");
      await Actor.exit();
    }
    if (affordable < input.maxItems) {
      log.info(`Budget allows ${affordable} businesses.`);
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
  const prefix = `bk${Math.floor(Math.random() * 1e8)}`;
  let session = 0;
  if (proxy) log.info("Using Apify Proxy (falls back to direct requests).");
  const client = new HttpClient({
    fetch: gotFetch(
      proxy ? () => proxy.newUrl(`${prefix}_${session}`) : undefined,
    ),
    fallbackFetch: proxy ? gotFetch() : undefined,
    rotate: () => {
      session += 1;
    },
    headers: {
      "user-agent": USER_AGENT,
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "accept-language": "en;q=0.9",
    },
    isBlocked: isBlockPage,
    maxRetries: 3,
    timeoutMs: 60_000,
    maxRequestMs: 180_000,
    maxFailingMs: 180_000,
    log: (m) => log.warning(m),
  });

  // Respect robots.txt (every page we fetch is on booksy.com).
  let robots: Robots;
  try {
    robots = Robots.parse(
      (await client.get(`${BASE_URL}/robots.txt`)).html,
      "booksy-businesses",
    );
  } catch (e) {
    throw new Error(`Couldn't read booksy.com/robots.txt: ${String(e)}`, {
      cause: e,
    });
  }
  const get = (url: string) => {
    const u = new URL(url);
    if (!robots.isAllowed(u.pathname + u.search))
      throw new Error(`robots.txt disallows ${url}`);
    return client.get(url);
  };

  const stats = await runBusinesses(input, {
    get,
    log: (m) => log.warning(m),
    emit: async (item) => {
      const res = await Actor.pushData(item, CHARGE_EVENT);
      return !res.eventChargeLimitReached;
    },
  });

  log.info(
    `Done after ${client.requests} requests (${client.blocks} blocked, ${client.errors} errors): ${JSON.stringify(stats)}`,
  );
  await Actor.setStatusMessage(
    `${stats.emitted} businesses from ${stats.listingPages} listing page(s), ${stats.businessPages} business page(s) and ${stats.sitemaps} sitemap(s)` +
      (stats.missing ? `, ${stats.missing} not found` : "") +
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
