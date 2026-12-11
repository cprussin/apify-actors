import { Actor, log } from "apify";
import { buildLookups, FETCHED_CODEBOOKS } from "./codebooks.js";
import { checkRobots, fetchCodebook, streamFeed } from "./http.js";
import { InputError, normalizeInput, type RawInput } from "./input.js";
import { runVacancies } from "./run.js";

export const JOB_EVENT = "job-ad";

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
    `Úřad práce vacancies` +
      (input.regions.length ? `, regions ${input.regions.join(", ")}` : "") +
      (input.iscoCodes.length
        ? `, CZ-ISCO ${input.iscoCodes.join(", ")}`
        : "") +
      (input.keywords.length ? `, keywords ${input.keywords.join(", ")}` : "") +
      (input.minSalary ? `, min ${input.minSalary} CZK/month` : "") +
      (input.changedSince ? `, changed since ${input.changedSince}` : "") +
      (input.foreignerEligibleOnly ? ", foreigner-eligible only" : "") +
      `, up to ${input.maxItems} vacancies.`,
  );
  for (const w of input.warnings) log.warning(w);

  if (!(await checkRobots())) {
    await Actor.fail("data.mpsv.cz robots.txt disallows the vacancy feed.");
  }

  const charging = Actor.getChargingManager();
  if (charging.getPricingInfo().isPayPerEvent) {
    const affordable =
      charging.calculateMaxEventChargeCountWithinLimit(JOB_EVENT);
    if (affordable <= 0) {
      log.warning("Max charge per run is too low for a single vacancy.");
      await Actor.exit();
    }
    if (affordable < input.maxItems) {
      log.info(`Budget allows ${affordable} vacancies.`);
      input.maxItems = affordable;
    }
  }

  const books = await Promise.all(
    FETCHED_CODEBOOKS.map((name) =>
      fetchCodebook(name).catch((e: Error) => {
        log.warning(`Code list ${name} unavailable (${e.message}).`);
        return null;
      }),
    ),
  );
  const lookups = buildLookups(
    Object.fromEntries(FETCHED_CODEBOOKS.map((n, i) => [n, books[i]])),
  );

  const started = Date.now();
  const download = { bytes: 0 };
  const stats = await runVacancies(input, {
    lookups,
    feed: streamFeed(download),
    emit: async (item) => {
      const res = await Actor.pushData(item, JOB_EVENT);
      return !res.eventChargeLimitReached;
    },
  });

  log.info(
    `Done: ${JSON.stringify({
      ...stats,
      jsonMB: +(download.bytes / 1e6).toFixed(1),
      seconds: (Date.now() - started) / 1000,
    })}`,
  );
  await Actor.setStatusMessage(
    `${stats.emitted} vacancies (${stats.scanned} scanned)` +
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
