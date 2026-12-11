import { Actor, log } from "apify";
import { SikayetvarClient, type FetchLike, type Route } from "./http.js";
import { InputError, normalizeInput, type RawInput } from "./input.js";
import { proxiedFetch } from "./proxy-fetch.js";
import { runScrape } from "./run.js";

export const CHARGE_EVENT = "complaint";

type ProxyConfig = NonNullable<
  Awaited<ReturnType<typeof Actor.createProxyConfiguration>>
>;

function proxyRoute(name: string, proxy: ProxyConfig): Route {
  let session = 0;
  const id = Math.random().toString(36).slice(2, 8);
  return {
    name,
    fetch: proxiedFetch(() =>
      proxy.newUrl(`sv${id}_${session}`),
    ) as unknown as FetchLike,
    reset: () => {
      session += 1;
    },
  };
}

/** Direct first; Apify datacenter proxy as fallback when direct is blocked. */
async function buildRoutes(): Promise<Route[]> {
  const routes: Route[] = [
    {
      name: "direct",
      fetch: globalThis.fetch as unknown as FetchLike,
      reset: () => {},
    },
  ];
  try {
    const dc = await Actor.createProxyConfiguration({});
    if (dc) routes.push(proxyRoute("Apify datacenter proxy", dc));
  } catch (e) {
    log.info(`No proxy fallback: ${(e as Error).message.split("\n")[0]}`);
  }
  return routes;
}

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
  log.info(
    `Up to ${input.maxComplaintsPerBrand} complaints each for ${input.brands.join(", ")}` +
      (input.since ? `, published since ${input.since.toISOString()}` : "") +
      (input.includeDetails ? ", with complaint pages" : ", listing only") +
      ".",
  );

  const charging = Actor.getChargingManager();
  if (charging.getPricingInfo().isPayPerEvent) {
    const affordable =
      charging.calculateMaxEventChargeCountWithinLimit(CHARGE_EVENT);
    if (affordable <= 0) {
      log.warning("Max charge per run is too low for a single complaint.");
      await Actor.exit();
    }
    if (affordable < input.maxComplaintsPerBrand * input.brands.length)
      log.info(`Budget allows ${affordable} complaints in total.`);
  }

  const routes = await buildRoutes();
  log.info(`Fetching via ${routes.map((r) => r.name).join(" → ")}.`);
  const client = new SikayetvarClient(routes, {
    log: (m) => log.warning(m),
  });
  const robots = await client.loadRobots();
  log.info(
    `robots.txt checked (${robots.ruleCount} rules for *, no Claude crawler group).`,
  );

  const stats = await runScrape(input, {
    client,
    log: (m) => log.warning(m),
    emit: async (rec) => {
      const res = await Actor.pushData(rec, CHARGE_EVENT);
      return !res.eventChargeLimitReached;
    },
  });

  log.info(
    `Done: ${JSON.stringify({ ...stats, requests: client.requests, blocks: client.blocks, route: client.routeName })}`,
  );
  const per = Object.entries(stats.brands)
    .map(([b, s]) => `${b} ${s.status === "ok" ? s.emitted : s.status}`)
    .join(", ");
  await Actor.setStatusMessage(
    `${stats.emitted} complaints (${per})` +
      (stats.stopReason === "budget" ? " (stopped at max charge)" : ""),
    { isStatusMessageTerminal: true },
  );
  await Actor.exit();
} catch (e) {
  log.exception(e as Error, "Run failed");
  await Actor.fail((e as Error).message);
}
