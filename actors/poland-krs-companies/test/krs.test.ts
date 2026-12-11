import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  dayRange,
  InputError,
  normalizeDate,
  normalizeInput,
  type NormalizedInput,
} from "../src/input.js";
import {
  biuletynUrl,
  isoDate,
  isPesel,
  KrsClient,
  odpisUrl,
  padKrs,
  parseAmount,
  pkdCode,
  text,
  toRecord,
  USER_AGENT,
  type CompanyRecord,
  type FetchLike,
  type Found,
  type Odpis,
  type Register,
} from "../src/krs.js";
import { NEW_SCAN_PATIENCE, runLookup, type RunDeps } from "../src/run.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const doc = (name: string) => JSON.parse(fixture(name)) as Odpis;
const pkp = doc("odpis-P-0000019193.json");
const jawna = doc("odpis-P-0001276181.json");
const spzoo = doc("odpis-P-0001276160.json");
const spzoz = doc("odpis-S-0000001927.json");
const SCRAPED = "2026-11-01T12:00:00.000Z";
const TODAY = "2026-11-01";

const rec = (d: Odpis, krs: string, register: Register = "P") =>
  toRecord(d, {
    krs,
    register,
    sourceUrl: odpisUrl(krs, register),
    scrapedAt: SCRAPED,
  });

describe("helpers", () => {
  it("pads KRS numbers", () => {
    expect(padKrs("19193")).toBe("0000019193");
    expect(padKrs(" 0000019193 ")).toBe("0000019193");
    expect(padKrs("KRS 19193")).toBe("0000019193");
    expect(padKrs(1276181)).toBe("0001276181");
    expect(padKrs("0")).toBeNull();
    expect(padKrs("12345678901")).toBeNull();
    expect(padKrs("abc")).toBeNull();
  });

  it("parses dates, amounts and PKD codes", () => {
    expect(isoDate("29.10.2026")).toBe("2026-10-29");
    expect(isoDate("01.01.2000R.")).toBeNull();
    expect(parseAmount("10150715600,00")).toBe(10150715600);
    expect(parseAmount("5 000,50")).toBe(5000.5);
    expect(parseAmount("abc")).toBeNull();
    expect(pkdCode({ kodDzial: "70", kodKlasa: "10", kodPodklasa: "Z" })).toBe(
      "70.10.Z",
    );
    expect(pkdCode({ kodDzial: "46", kodKlasa: "41" })).toBe("46.41");
    expect(pkdCode({})).toBeNull();
  });

  it("redacts PESEL numbers in free text", () => {
    expect(
      text(
        " PROKURA ŁĄCZNA Z JAN KOWALSKI (PESEL: 82072702620), KRS 0000028860 ",
      ),
    ).toBe(
      "PROKURA ŁĄCZNA Z JAN KOWALSKI (PESEL: [PESEL REDACTED]), KRS 0000028860",
    );
    expect(text("KAPITAŁ 10150715600 ZŁ")).toBe("KAPITAŁ 10150715600 ZŁ");
    expect(isPesel("82072702620")).toBe(true);
    expect(isPesel("82072702621")).toBe(false);
    expect(text("  ")).toBeNull();
  });

  it("builds URLs", () => {
    expect(odpisUrl("0000019193", "S")).toBe(
      "https://api-krs.ms.gov.pl/api/krs/OdpisAktualny/0000019193?rejestr=S&format=json",
    );
    expect(biuletynUrl("2026-10-30")).toBe(
      "https://api-krs.ms.gov.pl/api/Krs/Biuletyn/2026-10-30",
    );
    expect(biuletynUrl("2026-10-30", { from: 8, to: 12 })).toBe(
      "https://api-krs.ms.gov.pl/api/Krs/BiuletynGodzinowy/2026-10-30?godzinaOd=8&godzinaDo=12",
    );
  });
});

describe("toRecord", () => {
  it("flattens a joint-stock company", () => {
    const r = rec(pkp, "0000019193");
    expect(r).toMatchObject({
      krs: "0000019193",
      register: "P",
      name: "POLSKIE KOLEJE PAŃSTWOWE SPÓŁKA AKCYJNA",
      legalForm: "SPÓŁKA AKCYJNA",
      nip: "5250000251",
      regon: "00012680100000",
      registrationDate: "2001-06-11",
      voivodeship: "MAZOWIECKIE",
      city: "WARSZAWA",
      street: "ALEJE JEROZOLIMSKIE",
      buildingNumber: "142A",
      postalCode: "02-305",
      address: "ALEJE JEROZOLIMSKIE 142A, 02-305 WARSZAWA, POLSKA",
      www: "WWW.PKP.PL",
      email: null,
      shareCapital: 10150715600,
      shareCapitalCurrency: "PLN",
      mainPkd: "70.10.Z",
      representationBody: "ZARZĄD SPÓŁKI",
      lastEntryNumber: 216,
      lastEntryDate: "2026-10-08",
      stateAsOf: "2026-10-08",
      section6Entries: ["polaczeniePodzialPrzeksztalcenie"],
      sourceUrl:
        "https://api-krs.ms.gov.pl/api/krs/OdpisAktualny/0000019193?rejestr=P&format=json",
    });
    expect(r.otherPkd[0]).toEqual({
      code: "68.20.Z",
      description:
        "WYNAJEM I ZARZĄDZANIE NIERUCHOMOŚCIAMI WŁASNYMI LUB DZIERŻAWIONYMI",
    });
    expect(r.pkdCodes).toHaveLength(1 + r.otherPkd.length);
    expect(r.boardMembers[0]).toEqual({
      name: "A*** M***** B*****",
      function: "PREZES ZARZĄDU",
      suspended: false,
    });
    expect(r.supervisoryBoard.length).toBeGreaterThan(0);
    expect(r.supervisoryBoard[0]!.function).toBe("RADA NADZORCZA");
    expect(r.proxies[0]!.function).toBe("ŁĄCZNA");
    expect(r.filedDocuments[0]).toEqual({
      type: "annualFinancialStatement",
      consolidated: false,
      filedOn: "2001-07-31",
      period: "01.01.2000R.-31.12.2000R.",
    });
    expect(r.filedDocuments.some((f) => f.consolidated)).toBe(true);
    expect(r.filedDocuments.some((f) => f.type === "auditorReport")).toBe(true);
    expect(r.latestFinancialStatementFiledOn).toMatch(/^20\d\d-/);
  });

  it("flattens a new partnership with email and masked partners", () => {
    const r = rec(jawna, "0001276181");
    expect(r).toMatchObject({
      legalForm: "SPÓŁKA JAWNA",
      registrationDate: "2026-10-29",
      email: "IMPRESSJASPJ@IMPRESSJA.PL",
      street: null,
      address: "19, 26-704 ZAŁAZY, POLSKA",
      shareCapital: null,
      mainPkd: "47.71.Z",
      filedDocuments: [],
      latestFinancialStatementFiledOn: null,
      section6Entries: [],
    });
    expect(r.otherPkd.map((p) => p.code)).toContain("46.41");
    expect(r.boardMembers).toHaveLength(2);
    expect(r.boardMembers[0]!.name).toBe("P**** J**** J***");
  });

  it("never copies PESEL numbers or birth dates", () => {
    for (const [d, k] of [
      [pkp, "0000019193"],
      [spzoo, "0001276160"],
      [spzoz, "0000001927"],
    ] as const) {
      const json = JSON.stringify(rec(d, k));
      expect(json).not.toMatch(/pesel|dataUrodzenia|\d\*{10}/i);
    }
    expect(fixture("odpis-P-0001276160.json")).toContain("dataUrodzenia");
    expect(JSON.stringify(rec(spzoo, "0001276160"))).not.toContain(
      "01.01.1990",
    );
  });

  it("flattens a register S public health unit", () => {
    const r = rec(spzoz, "0000001927", "S");
    expect(r).toMatchObject({
      register: "S",
      legalForm: "SAMODZIELNY PUBLICZNY ZAKŁAD OPIEKI ZDROWOTNEJ",
      representationBody: "KIEROWNIK PUBLICZNEGO ZAKŁADU OPIEKI ZDROWOTNEJ",
      representationRules: null,
      mainPkd: null,
      pkdCodes: [],
      publicBenefitOrganisation: false,
    });
    expect(r.organisationPurpose).toMatch(/^CELEM OŚRODKA/);
    expect(r.boardMembers).toEqual([
      {
        name: "Z******* P*****",
        function: "KIEROWNIK PUBLICZNEGO ZAKŁADU OPIEKI ZDROWOTNEJ",
        suspended: null,
      },
    ]);
  });
});

describe("normalizeInput", () => {
  it("requires KRS numbers or a date", () => {
    expect(() => normalizeInput(null, TODAY)).toThrow(InputError);
    expect(() => normalizeInput({ krsNumbers: ["abc"] }, TODAY)).toThrow(
      /not a KRS number/,
    );
  });

  it("normalizes lookups", () => {
    expect(
      normalizeInput(
        { krsNumbers: ["19193", "0000019193", "x", 28860], maxItems: "5" },
        TODAY,
      ),
    ).toEqual({
      krsNumbers: ["0000019193", "0000028860"],
      dates: [],
      newlyRegisteredOnly: false,
      registers: ["P", "S"],
      maxItems: 5,
      warnings: ['Skipped "x": not a KRS number.'],
    } satisfies NormalizedInput);
    expect(
      normalizeInput({ krsNumbers: "19193, 28860" }, TODAY).krsNumbers,
    ).toHaveLength(2);
    expect(
      normalizeInput({ krsNumbers: ["1"], register: "s" }, TODAY).registers,
    ).toEqual(["S"]);
  });

  it("builds date ranges and hour windows", () => {
    const i = normalizeInput(
      {
        changedFrom: "2026-10-30",
        hourFrom: 8,
        newlyRegisteredOnly: true,
        maxItems: 999_999,
      },
      TODAY,
    );
    expect(i.dates).toEqual(["2026-10-30", "2026-10-31", "2026-11-01"]);
    expect(i.hours).toEqual({ from: 8, to: 23 });
    expect(i.newlyRegisteredOnly).toBe(true);
    expect(i.maxItems).toBe(50_000);
    expect(i.warnings).toHaveLength(1);
    expect(
      normalizeInput(
        { changedFrom: "2026-10-01", changedTo: "2026-10-01", hourTo: 23 },
        TODAY,
      ),
    ).toMatchObject({ dates: ["2026-10-01"] });
    expect(
      normalizeInput({ changedFrom: "2026-10-01", hourTo: 23 }, TODAY).hours,
    ).toBeUndefined();
    expect(() =>
      normalizeInput(
        { changedFrom: "2026-10-02", changedTo: "2026-10-01" },
        TODAY,
      ),
    ).toThrow(/before/);
    expect(() => normalizeInput({ changedFrom: "2026-01-01" }, TODAY)).toThrow(
      /at most 93/,
    );
    expect(() => normalizeInput({ changedFrom: "30.10.2026" }, TODAY)).toThrow(
      /not a date/,
    );
    expect(() =>
      normalizeInput({ changedFrom: "2026-10-01", hourFrom: 24 }, TODAY),
    ).toThrow(/hourFrom/);
    expect(() => normalizeInput({ changedTo: "2026-10-01" }, TODAY)).toThrow(
      /changedFrom/,
    );
    expect(
      normalizeInput({ krsNumbers: ["1"], newlyRegisteredOnly: true }, TODAY)
        .newlyRegisteredOnly,
    ).toBe(false);
  });

  it("helpers", () => {
    expect(normalizeDate("2026-10-30T10:00:00Z")).toBe("2026-10-30");
    expect(normalizeDate("2026-02-30")).toBeNull();
    expect(dayRange("2026-10-31", "2026-11-01")).toEqual([
      "2026-10-31",
      "2026-11-01",
    ]);
  });
});

type Resp = { status: number; body: string; headers?: Record<string, string> };
function fakeFetch(route: (url: string) => Resp) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, headers: init.headers });
    const r = route(url);
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      headers: { get: (n: string) => r.headers?.[n.toLowerCase()] ?? null },
      text: async () => r.body,
    };
  };
  return { fetch, calls };
}

describe("KrsClient", () => {
  const noSleep = async () => {};

  it("falls back from register P to S and sends the user agent", async () => {
    const { fetch, calls } = fakeFetch((url) =>
      url.includes("rejestr=S")
        ? { status: 200, body: fixture("odpis-S-0000001927.json") }
        : { status: 404, body: fixture("not-found.json") },
    );
    const c = new KrsClient({ fetch, sleep: noSleep });
    const f = await c.company("0000001927", ["P", "S"]);
    expect(f?.register).toBe("S");
    expect(f?.url).toContain("rejestr=S");
    expect(calls).toHaveLength(2);
    expect(calls[0]!.headers["user-agent"]).toBe(USER_AGENT);
    expect(await c.company("0000001927", ["P"])).toBeNull();
  });

  it("retries 5xx and 429, then gives up on other errors", async () => {
    let n = 0;
    const { fetch } = fakeFetch(() =>
      ++n === 1
        ? { status: 503, body: "busy" }
        : n === 2
          ? { status: 429, body: "slow", headers: { "retry-after": "2" } }
          : { status: 200, body: fixture("biuletyn-2026-11-01.json") },
    );
    const slept: number[] = [];
    const c = new KrsClient({
      fetch,
      sleep: async (ms) => void slept.push(ms),
    });
    const list = await c.bulletin("2026-11-01");
    expect(n).toBe(3);
    expect(slept[1]).toBe(2000);
    expect(list.length).toBeLessThan(187);
    expect(new Set(list).size).toBe(list.length);
    expect(list[0]).toBe("0000086427");
    const bad = new KrsClient({
      fetch: fakeFetch(() => ({ status: 400, body: "bad" })).fetch,
      sleep: noSleep,
    });
    await expect(bad.bulletin("x")).rejects.toThrow(/HTTP 400/);
  });
});

function deps(
  docs: Record<string, Found | null>,
  bulletins: Record<string, string[]> = {},
  limit = Infinity,
) {
  const out: CompanyRecord[] = [];
  const asked: string[] = [];
  const d: RunDeps = {
    company: async (k) => (asked.push(k), docs[k] ?? null),
    bulletin: async (date) => bulletins[date] ?? [],
    emit: async (r) => {
      if (out.length >= limit) return false;
      out.push(r);
      return true;
    },
    now: () => new Date(SCRAPED),
    sleep: async () => {},
  };
  return { d, out, asked };
}

const found = (krs: string, d: Odpis, register: Register = "P"): Found => ({
  krs,
  register,
  url: odpisUrl(krs, register),
  doc: d,
});

/** A copy of `d` registered on `date` (DD.MM.YYYY). */
const registered = (d: Odpis, date: string): Odpis => ({
  odpis: {
    ...d.odpis,
    naglowekA: { ...d.odpis.naglowekA, dataRejestracjiWKRS: date },
  },
});

describe("runLookup", () => {
  const base = normalizeInput({ krsNumbers: ["1"] }, TODAY);

  it("looks up KRS numbers then the delta, newest first", async () => {
    const { d, out, asked } = deps(
      {
        "0000019193": found("0000019193", pkp),
        "0001276181": found("0001276181", jawna),
        "0000001927": found("0000001927", spzoz, "S"),
      },
      {
        "2026-10-29": ["0000001927", "0001276181"],
        "2026-10-30": ["0001276181"],
      },
    );
    const input: NormalizedInput = {
      ...base,
      krsNumbers: ["0000019193", "0000000404"],
      dates: ["2026-10-29", "2026-10-30"],
    };
    const s = await runLookup(input, d);
    expect(asked).toEqual([
      "0000019193",
      "0000000404",
      "0001276181",
      "0000001927",
    ]);
    expect(out.map((r) => r.krs)).toEqual([
      "0000019193",
      "0001276181",
      "0000001927",
    ]);
    expect(out[1]!.bulletinDates).toEqual(["2026-10-29", "2026-10-30"]);
    expect(out[0]!.bulletinDates).toEqual([]);
    expect(s).toMatchObject({
      bulletinDays: 2,
      changed: 2,
      fetched: 4,
      notFound: 1,
      emitted: 3,
      stopReason: "end",
    });
  });

  it("stops at maxItems and at the charge limit", async () => {
    const docs = {
      "0000019193": found("0000019193", pkp),
      "0000001927": found("0000001927", spzoz),
    };
    const input = { ...base, krsNumbers: Object.keys(docs) };
    const a = deps(docs);
    expect((await runLookup({ ...input, maxItems: 1 }, a.d)).stopReason).toBe(
      "maxItems",
    );
    expect(a.out).toHaveLength(1);
    const b = deps(docs, {}, 1);
    const s = await runLookup(input, b.d);
    expect(s.stopReason).toBe("budget");
    expect(s.emitted).toBe(1);
  });

  it("keeps only new registrations and stops after older ones", async () => {
    const docs: Record<string, Found> = {
      "0001276181": found("0001276181", jawna),
      "0001276180": found("0001276180", registered(jawna, "05.11.2026")),
    };
    const list = ["0001276181", "0001276180"];
    for (let i = 0; i < NEW_SCAN_PATIENCE + 5; i++) {
      const k = String(1_000_000 - i).padStart(10, "0");
      docs[k] = found(k, pkp);
      list.push(k);
    }
    const { d, out, asked } = deps(docs, { "2026-10-29": list });
    const s = await runLookup(
      {
        ...base,
        krsNumbers: [],
        dates: ["2026-10-29"],
        newlyRegisteredOnly: true,
      },
      { ...d, concurrency: 1 },
    );
    expect(out.map((r) => r.krs)).toEqual(["0001276181"]);
    expect(asked).toHaveLength(2 + NEW_SCAN_PATIENCE);
    expect(s.skippedNotNew).toBe(1 + NEW_SCAN_PATIENCE);
  });
});
