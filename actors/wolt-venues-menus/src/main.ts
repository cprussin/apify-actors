import { Actor, log } from "apify";
import { Client, gotFetch } from "./http.js";
import { InputError, normalizeInput, type RawInput } from "./input.js";
import { runVenues } from "./run.js";
import { isBlockPage } from "./wolt.js";

export const VENUE_EVENT = "venue";
export const MENU_ITEM_EVENT = "menu-item";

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
    (input.city
      ? `City ${input.country}/${input.city} (${input.kinds.join(", ")}), `
      : "") +
      `${input.venueRefs.length} venue URL(s), up to ${input.maxVenues} venues, menus ${input.includeMenu ? "on" : "off"}.`,
  );
  for (const w of input.warnings) log.warning(w);

  const charging = Actor.getChargingManager();
  if (charging.getPricingInfo().isPayPerEvent) {
    const affordable =
      charging.calculateMaxEventChargeCountWithinLimit(VENUE_EVENT);
    if (affordable <= 0) {
      log.warning("Max charge per run is too low for a single venue.");
      await Actor.exit();
    }
    if (affordable < input.maxVenues) input.maxVenues = affordable;
  }

  let proxy;
  if (raw?.proxyConfiguration) {
    try {
      proxy = await Actor.createProxyConfiguration(raw.proxyConfiguration);
    } catch (e) {
      log.warning(`Proxy unavailable, continuing without: ${String(e)}`);
    }
  }
  const prefix = `wolt${Math.floor(Math.random() * 1e8)}`;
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

  const stats = await runVenues(input, {
    get: (url) => client.get(url),
    log: (m) => log.warning(m),
    emit: async (item) => {
      const res = await Actor.pushData(item, VENUE_EVENT);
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
  await Actor.setStatusMessage(
    `${stats.emitted} venues` +
      (input.includeMenu ? ` with ${stats.menuItems} menu items` : "") +
      (input.city ? ` (${stats.cityVenues} in ${input.city})` : "") +
      (stats.missingVenues
        ? `, ${stats.missingVenues} venue(s) not found`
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
