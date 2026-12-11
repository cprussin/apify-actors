import { Actor, log } from "apify";
import { Client, gotFetch } from "./http.js";
import { InputError, normalizeInput, type RawInput } from "./input.js";
import { runListings } from "./run.js";

export const CHARGE_EVENT = "listing";

const isBlockPage = (html: string) =>
  /captcha|cf-challenge|Attention Required!/i.test(html.slice(0, 20_000)) &&
  !html.includes("__NEXT_DATA__") &&
  !html.includes("<urlset") &&
  !html.includes("<sitemapindex");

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
    `${input.keywords.length} keyword(s) (up to ${input.categoriesPerKeyword} categories each), ${input.categoryUrls.length} category URL(s), up to ${input.maxItems} listings.`,
  );
  for (const w of input.warnings) log.warning(w);

  const charging = Actor.getChargingManager();
  if (charging.getPricingInfo().isPayPerEvent) {
    const affordable =
      charging.calculateMaxEventChargeCountWithinLimit(CHARGE_EVENT);
    if (affordable <= 0) {
      log.warning("Max charge per run is too low for a single listing.");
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
  const prefix = `ti${Math.floor(Math.random() * 1e8)}`;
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
    timeoutMs: 45_000,
    log: (m) => log.warning(m),
  });

  const stats = await runListings(input, {
    get: (url, opts) => client.get(url, opts),
    log: (m) => log.warning(m),
    emit: async (item) => {
      const res = await Actor.pushData(item, CHARGE_EVENT);
      return !res.eventChargeLimitReached;
    },
  });
  log.info(
    `Done after ${client.requests} requests (${client.blocks} blocked, ${client.errors} errors): ${JSON.stringify({ ...stats, categories: stats.categories.length })}`,
  );
  const notFound = stats.categories.filter((c) => c.status === "notFound");
  await Actor.setStatusMessage(
    `${stats.emitted} listings from ${stats.categories.filter((c) => c.items).length} categor${stats.categories.length === 1 ? "y" : "ies"}` +
      (stats.unmatchedKeywords.length
        ? `; no category for: ${stats.unmatchedKeywords.join(", ")}`
        : "") +
      (notFound.length
        ? `; ${notFound.length} category URL(s) not found`
        : "") +
      (stats.stopReason === "budget" ? " (stopped at max charge)" : ""),
    { isStatusMessageTerminal: true },
  );
  await Actor.exit();
} catch (e) {
  log.exception(e as Error, "Run failed");
  await Actor.fail((e as Error).message);
}
