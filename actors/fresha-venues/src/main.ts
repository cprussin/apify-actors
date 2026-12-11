import { Actor, log } from "apify";
import { BASE_URL, isBlockPage, USER_AGENT } from "./fresha.js";
import { gotFetch, gotStream } from "./got-fetch.js";
import { HttpClient } from "./http.js";
import { InputError, normalizeInput, type RawInput } from "./input.js";
import { Robots } from "./robots.js";
import { runVenues } from "./run.js";

export const CHARGE_EVENT = "venue";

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
    `Country ${input.countryCode ?? "-"}, city ${input.city ?? "any"}, ${input.venueSlugs.length} venue URL(s), up to ${input.maxItems} venues.`,
  );
  for (const w of input.warnings) log.warning(w);

  const charging = Actor.getChargingManager();
  if (charging.getPricingInfo().isPayPerEvent) {
    const affordable =
      charging.calculateMaxEventChargeCountWithinLimit(CHARGE_EVENT);
    if (affordable <= 0) {
      log.warning("Max charge per run is too low for a single venue.");
      await Actor.exit();
    }
    if (affordable < input.maxItems) {
      log.info(`Budget allows ${affordable} venues.`);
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
  const prefix = `fr${Math.floor(Math.random() * 1e8)}`;
  let session = 0;
  if (proxy) log.info("Using Apify Proxy (falls back to direct requests).");
  const headers = {
    "user-agent": USER_AGENT,
    accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "accept-language": "en;q=0.9",
  };
  const client = new HttpClient({
    fetch: gotFetch(
      proxy ? () => proxy.newUrl(`${prefix}_${session}`) : undefined,
    ),
    fallbackFetch: proxy ? gotFetch() : undefined,
    rotate: () => {
      session += 1;
    },
    headers,
    isBlocked: isBlockPage,
    maxRetries: 3,
    timeoutMs: 45_000,
    maxRequestMs: 120_000,
    maxFailingMs: 180_000,
    log: (m) => log.warning(m),
  });

  // Respect robots.txt of both hosts (venue pages and sitemaps).
  const robots = new Map<string, Robots>();
  for (const origin of [BASE_URL, "https://sitemaps.fresha.com"]) {
    try {
      robots.set(
        origin,
        Robots.parse(
          (await client.get(`${origin}/robots.txt`)).html,
          "fresha-venues",
        ),
      );
    } catch (e) {
      throw new Error(`Couldn't read ${origin}/robots.txt: ${String(e)}`, {
        cause: e,
      });
    }
  }
  const check = (url: string) => {
    const u = new URL(url);
    const r = robots.get(u.origin);
    if (!r || !r.isAllowed(u.pathname + u.search))
      throw new Error(`robots.txt disallows ${url}`);
  };

  const stats = await runVenues(input, {
    get: (url) => {
      check(url);
      return client.get(url);
    },
    stream: (url) => {
      check(url);
      return gotStream(url, headers);
    },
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
    `${stats.emitted} venues from ${stats.venuePages} venue page(s)` +
      (stats.sitemapUrls
        ? `, ${stats.sitemapUrls} sitemap URL(s) scanned`
        : "") +
      (stats.otherCity
        ? `, ${stats.otherCity} skipped (address not in ${input.city})`
        : "") +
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
