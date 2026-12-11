import { Actor, log } from "apify";
import { BASE_URL, isBlockPage, USER_AGENT } from "./glovo.js";
import { gotFetch } from "./got-fetch.js";
import { HttpClient } from "./http.js";
import { InputError, normalizeInput, type RawInput } from "./input.js";
import { Robots } from "./robots.js";
import { runStores } from "./run.js";

export const STORE_EVENT = "store";
export const MENU_ITEM_EVENT = "menu-item";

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
    `${input.categories.length} category request(s), ${input.storeUrls.length} store URL(s), up to ${input.maxStores} stores, menus ${input.includeMenu ? "on" : "off"}.`,
  );
  for (const w of input.warnings) log.warning(w);

  const charging = Actor.getChargingManager();
  if (charging.getPricingInfo().isPayPerEvent) {
    const affordable =
      charging.calculateMaxEventChargeCountWithinLimit(STORE_EVENT);
    if (affordable <= 0) {
      log.warning("Max charge per run is too low for a single store.");
      await Actor.exit();
    }
    if (affordable < input.maxStores) {
      log.info(`Budget allows ${affordable} stores.`);
      input.maxStores = affordable;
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
  const prefix = `gl${Math.floor(Math.random() * 1e8)}`;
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
      accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
      "accept-language": "en;q=0.9",
    },
    isBlocked: isBlockPage,
    maxRetries: 3,
    timeoutMs: 30_000,
    maxRequestMs: 90_000,
    maxFailingMs: 180_000,
    log: (m) => log.warning(m),
  });

  // Respect robots.txt (checked once; every page we fetch is on one host).
  let robots = Robots.allowAll();
  try {
    robots = Robots.parse(
      (await client.get(`${BASE_URL}/robots.txt`)).html,
      "glovo-stores-menus",
    );
  } catch (e) {
    throw new Error(`Couldn't read glovoapp.com/robots.txt: ${String(e)}`, {
      cause: e,
    });
  }
  const get = (url: string) => {
    const u = new URL(url);
    if (!robots.isAllowed(u.pathname + u.search))
      throw new Error(`robots.txt disallows ${url}`);
    return client.get(url);
  };

  const stats = await runStores(input, {
    get,
    log: (m) => log.warning(m),
    emit: async (item) => {
      const res = await Actor.pushData(item, STORE_EVENT);
      if (res.eventChargeLimitReached) return false;
      const n = item.menu?.length ?? 0;
      if (n > 0) {
        const r = await Actor.charge({ eventName: MENU_ITEM_EVENT, count: n });
        if (r.eventChargeLimitReached) return false;
      }
      return true;
    },
  });

  log.info(
    `Done after ${client.requests} requests (${client.blocks} blocked, ${client.errors} errors): ${JSON.stringify(stats)}`,
  );
  const notFound = stats.listings.filter((l) => l.status === "notFound");
  const failed = stats.listings.filter((l) => l.status === "failed").length;
  await Actor.setStatusMessage(
    `${stats.emitted} stores` +
      (input.includeMenu ? ` with ${stats.menuItems} menu items` : "") +
      ` from ${stats.listingPages} listing page(s) and ${stats.storePages} store page(s)` +
      (failed ? `, ${failed} listing(s) failed` : "") +
      (notFound.length
        ? `. Not found: ${notFound.map((l) => l.error ?? l.listing).join(" ")}`
        : "") +
      (stats.missingStores
        ? `, ${stats.missingStores} store page(s) not found`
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
