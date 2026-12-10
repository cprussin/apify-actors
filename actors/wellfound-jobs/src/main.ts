import { Actor, log } from "apify";
import {
  BLOCKED_MESSAGE,
  WellfoundClient,
  type FetchLike,
  type Route,
} from "./http.js";
import { InputError, normalizeInput, type RawInput } from "./input.js";
import { proxiedFetch } from "./proxy-fetch.js";
import { runJobs } from "./run.js";
import { Seen, stateKey } from "./state.js";
import { listingUrl } from "./wellfound.js";

export const CHARGE_EVENT = "job";
/** Named (persistent) key-value store holding onlyNew state. */
export const STATE_STORE = "wellfound-jobs-state";
const directFetch = globalThis.fetch as unknown as FetchLike;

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
  for (const w of input.warnings) log.warning(w);
  const companies = input.outputMode === "companies";
  const unit = companies ? "companies" : "jobs";
  log.info(
    `${input.searches.length} search(es), up to ${input.maxJobs} ${unit} in total, ${input.maxPages} page(s) per search` +
      (companies ? ", one item per company" : "") +
      (input.onlyNew ? ", only new" : "") +
      ".",
  );
  for (const s of input.searches)
    log.info(`Search: ${listingUrl(s, s.startPage)}`);
  const f = input.filters;
  const filters = [
    f.remoteOnly && "remote only",
    f.jobTypes.length && `job types ${f.jobTypes.join(", ")}`,
    f.minSalary !== null && `salary >= ${f.minSalary}`,
    f.keywords.length && `keywords ${f.keywords.join(", ")}`,
    f.postedWithinDays !== null && `posted within ${f.postedWithinDays} days`,
    f.companyStages.length && `company stage ${f.companyStages.join(", ")}`,
    f.companyBadges.length && `company badges ${f.companyBadges.join(", ")}`,
  ].filter(Boolean);
  if (filters.length)
    log.info(
      `Filters (non-matching jobs are not charged): ${filters.join("; ")}.`,
    );

  // onlyNew: state is keyed by the searches, so each distinct input (e.g.
  // each scheduled task) tracks its own "already returned" jobs.
  let seen: Seen | undefined;
  let saveState: (() => Promise<void>) | undefined;
  if (input.onlyNew) {
    const store = await Actor.openKeyValueStore(STATE_STORE);
    const key = stateKey({
      searches: input.searches
        .map((s) => `${s.role ?? ""}@${s.location ?? ""}`)
        .sort(),
      // Separate state per mode; jobs mode keeps its original keys.
      ...(companies ? { outputMode: "companies" } : {}),
    });
    const s = new Seen(await store.getValue(key));
    seen = s;
    saveState = () => store.setValue(key, s.toJSON());
    Actor.on("persistState", saveState);
    log.info(
      `Only new jobs: state "${key}" in store "${STATE_STORE}" (${s.size} known).`,
    );
  }

  const charging = Actor.getChargingManager();
  if (charging.getPricingInfo().isPayPerEvent) {
    const affordable =
      charging.calculateMaxEventChargeCountWithinLimit(CHARGE_EVENT);
    if (affordable <= 0) {
      log.warning(
        `Max charge per run is too low for a single ${companies ? "company" : "job"}.`,
      );
      await Actor.exit();
    }
    if (affordable < input.maxJobs)
      log.info(`Budget allows ${affordable} ${unit}.`);
  }

  let proxy;
  if (raw?.proxyConfiguration) {
    try {
      proxy = await Actor.createProxyConfiguration(raw.proxyConfiguration);
    } catch (e) {
      // e.g. local runs without an Apify token.
      log.warning(`Proxy unavailable, continuing without: ${String(e)}`);
    }
  }
  // Routes, in order: the configured proxy (one session/IP for the run),
  // then a direct connection, then once more through a new proxy session.
  // Cloudflare often blocks Apify datacenter proxy IPs, so a run with a
  // proxy still succeeds when going direct works. A route is dropped after
  // a block and never retried.
  const newSession = () => `wf${Math.floor(Math.random() * 1e8)}`;
  const viaProxy = (session: string) =>
    proxiedFetch(() => proxy!.newUrl(session));
  const routes: Route[] = proxy
    ? [
        { name: "Apify Proxy", fetch: viaProxy(newSession()) },
        { name: "a direct connection", fetch: directFetch },
        { name: "a new Apify Proxy session", fetch: viaProxy(newSession()) },
      ]
    : [{ name: "a direct connection", fetch: directFetch }];
  if (proxy) log.info("Using Apify Proxy (falls back to a direct connection).");
  const client = new WellfoundClient({
    routes,
    timeoutMs: 30_000,
    maxRequestMs: 90_000,
    maxFailingMs: 180_000,
    log: (m) => log.warning(m),
  });

  const stats = await runJobs(input, {
    get: (url) => client.get(url),
    log: (m) => log.warning(m),
    seen,
    // One "job" event per item: a job, or a company in "companies" mode.
    emit: async (item) => {
      const res = await Actor.pushData(item, CHARGE_EVENT);
      return !res.eventChargeLimitReached;
    },
    emitCompany: async (item) => {
      const res = await Actor.pushData(item, CHARGE_EVENT);
      return !res.eventChargeLimitReached;
    },
  }).finally(() => saveState?.());

  log.info(
    `Done after ${client.requests} requests via ${client.routeName} (${client.blocks} blocked, ${client.errors} errors): ${JSON.stringify(stats)}`,
  );
  const failed = stats.searches.filter(
    (s) => s.status === "failed" || s.status === "blocked",
  ).length;
  // A run that got nothing only because Wellfound refused this run's IP is
  // not a crash: the input was fine. It ends with a clear message, and since
  // no job was pushed, none was charged.
  const message =
    stats.stopReason === "blocked"
      ? `${BLOCKED_MESSAGE} on every request (tried ${routes.map((r) => r.name).join(", then ")}, with retries). 0 ${unit} returned, nothing charged for ${unit}. Blocks depend on the IP a run gets, so running again often works.`
      : (client.blockedRequests ? `${BLOCKED_MESSAGE}. ` : "") +
        (companies
          ? `${stats.emitted} companies (${stats.matchedJobs ?? 0} matching jobs)`
          : `${stats.emitted} jobs`) +
        ` from ${stats.searches.length} search(es), ${stats.pages} page(s)` +
        (failed ? `, ${failed} failed` : "") +
        (stats.skippedSeen
          ? `, skipped ${stats.skippedSeen} seen before`
          : "") +
        (stats.filtered
          ? `, skipped ${stats.filtered} not matching filters`
          : "") +
        (stats.stopReason === "budget" ? " (stopped at max charge)" : "");
  if (stats.stopReason === "blocked") log.warning(message);
  await Actor.setStatusMessage(message, { isStatusMessageTerminal: true });
  await Actor.exit();
} catch (e) {
  log.exception(e as Error, "Run failed");
  await Actor.fail((e as Error).message);
}
