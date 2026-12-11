import type { ChangeType, Filters, NormalizedInput } from "./input.js";
import {
  parseRegister,
  toRecord,
  type CsvLocation,
  type Licence,
  type Sponsor,
  type SponsorRecord,
} from "./register.js";
import type { Snapshot } from "./state.js";

const fold = (s: string | null) => (s ?? "").toLowerCase();

/** True when the sponsor passes every given filter. Route and rating must hold for the same licence. */
export function matches(s: Sponsor, f: Filters): boolean {
  const name = fold(s.organisationName);
  if (!f.nameWords.every((w) => name.includes(w))) return false;
  if (f.towns.length && !f.towns.includes(fold(s.townCity))) return false;
  if (f.counties.length && !f.counties.includes(fold(s.county))) return false;
  if (!f.routes.length && !f.ratings.length) return true;
  return s.licences.some(
    (l) =>
      (!f.routes.length || f.routes.some((r) => fold(l.route).includes(r))) &&
      (!f.ratings.length || f.ratings.includes(fold(l.rating))),
  );
}

export interface Change {
  changeType: ChangeType;
  current: Sponsor | null;
  previous: Sponsor | null;
  changes: string[];
  downgraded: boolean;
}

const licenceKey = (l: Licence) => `${l.route} (${l.licenceType})`;
const isB = (rating: string) => /^b\b/i.test(rating);

/** Compare one organisation's licences between two snapshots. */
export function compareSponsor(prev: Sponsor, cur: Sponsor): Change | null {
  const before = new Map(prev.licences.map((l) => [licenceKey(l), l.rating]));
  const after = new Map(cur.licences.map((l) => [licenceKey(l), l.rating]));
  const ratingChanges: string[] = [];
  const routeChanges: string[] = [];
  let downgraded = false;
  for (const [k, r] of after) {
    const old = before.get(k);
    if (old === undefined) routeChanges.push(`Route added: ${k}, ${r}`);
    else if (old !== r) {
      ratingChanges.push(`${k}: ${old} → ${r}`);
      if (isB(r) && !isB(old)) downgraded = true;
    }
  }
  for (const [k, r] of before)
    if (!after.has(k)) routeChanges.push(`Route removed: ${k}, ${r}`);
  if (!ratingChanges.length && !routeChanges.length) return null;
  return {
    changeType: ratingChanges.length ? "ratingChanged" : "routesChanged",
    current: cur,
    previous: prev,
    changes: [...ratingChanges, ...routeChanges],
    downgraded,
  };
}

const ORDER: Record<ChangeType, number> = {
  added: 0,
  ratingChanged: 1,
  routesChanged: 2,
  removed: 3,
};

/** All changes between two registers, ordered by type then name. */
export function diffRegisters(
  prev: Map<string, Sponsor>,
  cur: Map<string, Sponsor>,
): Change[] {
  const out: Change[] = [];
  for (const [key, s] of cur) {
    const p = prev.get(key);
    if (!p)
      out.push({
        changeType: "added",
        current: s,
        previous: null,
        changes: ["Newly licensed"],
        downgraded: false,
      });
    else {
      const c = compareSponsor(p, s);
      if (c) out.push(c);
    }
  }
  for (const [key, p] of prev)
    if (!cur.has(key))
      out.push({
        changeType: "removed",
        current: null,
        previous: p,
        changes: ["Removed from the register"],
        downgraded: false,
      });
  return out.sort(
    (a, b) =>
      ORDER[a.changeType] - ORDER[b.changeType] ||
      (a.current ?? a.previous)!.organisationName.localeCompare(
        (b.current ?? b.previous)!.organisationName,
      ),
  );
}

export function changeRecord(
  c: Change,
  opts: {
    registerDate: string | null;
    previousRegisterDate: string | null;
    sourceUrl: string;
    scrapedAt: string;
  },
): SponsorRecord {
  const base = toRecord(c.current ?? c.previous!, opts);
  const prev = c.previous ? toRecord(c.previous, opts) : null;
  if (!c.current) {
    // Removed: describe the last known licences, which no longer exist.
    base.workerRating = null;
    base.temporaryWorkerRating = null;
    base.licences = [];
    base.routes = [];
    base.ratings = [];
  }
  return {
    ...base,
    changeType: c.changeType,
    changes: c.changes,
    downgraded: c.downgraded,
    previousRoutes: prev?.routes ?? null,
    previousRatings: prev?.ratings ?? null,
    previousRegisterDate: opts.previousRegisterDate,
  };
}

export interface RunDeps {
  locate: () => Promise<CsvLocation>;
  download: (loc: CsvLocation) => Promise<string>;
  /** Changes mode only. */
  loadSnapshot?: () => Promise<Snapshot | null>;
  saveSnapshot?: (s: Snapshot) => Promise<void>;
  /** Push one record; false = charge limit reached, stop. */
  emit: (r: SponsorRecord) => Promise<boolean>;
  now?: () => Date;
  log?: (msg: string) => void;
}

export interface RunStats {
  registerDate: string | null;
  sponsors: number;
  matching: number;
  emitted: number;
  stopReason: "maxItems" | "budget" | "end";
  /** Changes mode. */
  previousRegisterDate?: string | null;
  baseline?: boolean;
  unchanged?: boolean;
  snapshotSaved?: boolean;
  changeCounts?: Record<string, number>;
}

export async function runRegister(
  input: NormalizedInput,
  deps: RunDeps,
): Promise<RunStats> {
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? (() => {});
  const loc = await deps.locate();
  const stats: RunStats = {
    registerDate: loc.registerDate,
    sponsors: 0,
    matching: 0,
    emitted: 0,
    stopReason: "end",
  };
  const scrapedAt = now().toISOString();

  const pushAll = async (records: Iterable<SponsorRecord>) => {
    for (const r of records) {
      if (stats.emitted >= input.maxItems) {
        stats.stopReason = "maxItems";
        return;
      }
      if (!(await deps.emit(r))) {
        stats.stopReason = "budget";
        return;
      }
      stats.emitted += 1;
    }
  };

  if (input.mode === "search") {
    const csv = await deps.download(loc);
    const reg = parseRegister(csv);
    stats.sponsors = reg.size;
    const hits = [...reg.values()].filter((s) => matches(s, input.filters));
    stats.matching = hits.length;
    await pushAll(
      hits.map((s) =>
        toRecord(s, {
          registerDate: loc.registerDate,
          sourceUrl: loc.url,
          scrapedAt,
        }),
      ),
    );
    return stats;
  }

  if (!deps.loadSnapshot || !deps.saveSnapshot)
    throw new Error("Changes mode needs a snapshot store.");
  const prevSnap = await deps.loadSnapshot();
  stats.previousRegisterDate = prevSnap?.registerDate ?? null;
  if (prevSnap && prevSnap.sourceUrl === loc.url) {
    log(
      `The register has not changed since the last run (${loc.registerDate}); no changes.`,
    );
    stats.unchanged = true;
    return stats;
  }
  const csv = await deps.download(loc);
  const cur = parseRegister(csv);
  stats.sponsors = cur.size;
  const snapshot: Snapshot = {
    sourceUrl: loc.url,
    registerDate: loc.registerDate,
    savedAt: scrapedAt,
    csv,
  };
  if (!prevSnap) {
    await deps.saveSnapshot(snapshot);
    stats.baseline = true;
    stats.snapshotSaved = true;
    log(
      `First run for these filters: saved the ${loc.registerDate} register as the baseline. Later runs output the changes since the last run.`,
    );
    return stats;
  }
  const prev = parseRegister(prevSnap.csv);
  const changes = diffRegisters(prev, cur).filter(
    (c) =>
      input.changeTypes.includes(c.changeType) &&
      ((c.current && matches(c.current, input.filters)) ||
        (c.previous && matches(c.previous, input.filters))),
  );
  stats.matching = changes.length;
  stats.changeCounts = {};
  for (const c of changes)
    stats.changeCounts[c.changeType] =
      (stats.changeCounts[c.changeType] ?? 0) + 1;
  await pushAll(
    changes.map((c) =>
      changeRecord(c, {
        registerDate: loc.registerDate,
        previousRegisterDate: prevSnap.registerDate,
        sourceUrl: loc.url,
        scrapedAt,
      }),
    ),
  );
  if (stats.emitted === stats.matching) {
    await deps.saveSnapshot(snapshot);
    stats.snapshotSaved = true;
  } else {
    stats.snapshotSaved = false;
    log(
      `Output ${stats.emitted} of ${stats.matching} changes; the snapshot was kept, so the next run starts from the same ${prevSnap.registerDate} register. Raise maxItems or the max charge to get all changes.`,
    );
  }
  return stats;
}
