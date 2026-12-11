import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BormeClient,
  countRoles,
  decodeHtml,
  extractCnae,
  isoDate,
  lastParenthesized,
  legalForm,
  parseEntry,
  parseEuros,
  parsePage,
  parseRegistry,
  parseSumario,
  RobotsDisallowedError,
  splitActs,
  sumarioUrl,
  USER_AGENT,
  type ActRecord,
  type FetchLike,
  type ParsedEntry,
  type Sumario,
  type SumarioDoc,
} from "../src/borme.js";
import {
  coreName,
  InputError,
  normalizeInput,
  type RawInput,
} from "../src/input.js";
import { Robots } from "../src/robots.js";
import { runActs, type Cursor, type RunDeps } from "../src/run.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const SUMARIO_JSON = JSON.parse(fixture("sumario-20261103.json")) as unknown;
const PAGE_HTML = fixture("BORME-A-2026-211-03.html");
const DATE = "2026-11-03";
const sumario = parseSumario(SUMARIO_JSON, DATE);
const entries = parsePage(PAGE_HTML);
const byNo = (n: number): ParsedEntry =>
  entries.find((e) => e.entryNumber === n)!;

describe("helpers", () => {
  it("parses dates, euros and HTML", () => {
    expect(isoDate("26.10.26")).toBe("2026-10-26");
    expect(isoDate("6/03/2025")).toBe("2025-03-06");
    expect(isoDate("7.10.1998")).toBe("1998-10-07");
    expect(isoDate("x")).toBeNull();
    expect(parseEuros("4.047.000,00 Euros")).toBe(4047000);
    expect(parseEuros("3.200,00 Euros")).toBe(3200);
    expect(parseEuros("3000 Euros")).toBe(3000);
    expect(parseEuros("nada")).toBeNull();
    expect(decodeHtml("A &amp; B <b>S&aacute;</b>&#241;")).toBe("A & B Sá ñ");
  });

  it("extracts CNAE codes", () => {
    expect(extractCnae("Actividad principal: x. CNAE: 6499/6831.")).toEqual([
      "6499",
      "6831",
    ]);
    expect(extractCnae("-CNAE 64.21-: Actividades de las holding")).toEqual([
      "6421",
    ]);
    expect(extractCnae("dentro del epígrafe 6831 CNAE -Servicios-")).toEqual([
      "6831",
    ]);
    expect(
      extractCnae("códigos de la CNAE: 47.11 Comercio. 46.17 Actividades"),
    ).toEqual(["4711", "4617"]);
    expect(extractCnae("Capital 3.000,00 euros, 12.50 m2")).toEqual([]);
  });

  it("detects legal forms", () => {
    expect(legalForm("SHIBA CAPITAL PARTNERS SOCIEDAD LIMITADA")).toEqual({
      form: "SL",
      inLiquidation: false,
    });
    expect(legalForm("EMPOLI FOOTWEAR SL EN LIQUIDACION")).toEqual({
      form: "SL",
      inLiquidation: true,
    });
    expect(legalForm("QUISAN C.V. SLP").form).toBe("SLP");
    expect(legalForm("ACME S.A.U.").form).toBe("SAU");
    expect(legalForm("CAUCE PROYECTOS Y OBRAS SA").form).toBe("SA");
    expect(legalForm("FUNDACION X").form).toBeNull();
  });

  it("parses registry data in both layouts", () => {
    expect(
      parseRegistry("Datos registrales. S 8 , H AB 32580, I/A 1 (25.10.26)."),
    ).toEqual({
      tomo: null,
      folio: null,
      section: "8",
      sheet: "AB 32580",
      inscription: "1",
      date: "2026-10-25",
    });
    expect(
      parseRegistry(
        "Datos registrales. T 4521 , F 12, S 8, H M 123456, I/A 5 (3.11.26).",
      ),
    ).toEqual({
      tomo: "4521",
      folio: "12",
      section: "8",
      sheet: "M 123456",
      inscription: "5",
      date: "2026-11-03",
    });
  });

  it("counts roles without keeping names", () => {
    expect(
      countRoles(
        "Adm. Solid.: RAMIREZ MONREAL JUAN JOSE;FERNANDEZ GARRIDO JUSTO. Consejero: X SL",
      ),
    ).toEqual({ "Adm. Solid.": 2, Consejero: 1 });
    expect(countRoles("Apo.Man.Soli: OLIVARES PEDROS LUIS")).toEqual({
      "Apo.Man.Soli": 1,
    });
    expect(countRoles("Adm. Unico: ACME S.L. Consejero: B;C")).toEqual({
      "Adm. Unico": 1,
      Consejero: 2,
    });
  });

  it("stays linear on long name lists (no catastrophic backtracking)", () => {
    const names = Array.from(
      { length: 300 },
      (_, i) => `APELLIDO${i} NOMBRE ALGO`,
    ).join(";");
    const t0 = performance.now();
    expect(countRoles(`Apoderado: ${names}.`)).toEqual({ Apoderado: 300 });
    splitActs(`Nombramientos. Apoderado: ${names}. ${"PALABRA ".repeat(500)}`);
    expect(performance.now() - t0).toBeLessThan(500);
  });

  it("finds the trailing municipality", () => {
    expect(lastParenthesized("C/ X 4 (CAMPELLO (EL))")).toBe("CAMPELLO (EL)");
    expect(lastParenthesized("C/ X 02006 (ALBACETE)")).toBe("ALBACETE");
    expect(lastParenthesized("C/ X")).toBeNull();
  });

  it("splits acts at sentence starts only", () => {
    expect(
      splitActs(
        "Ceses/Dimisiones. Adm. Unico: A. Nombramientos. Liquidador: A. Disolución. Voluntaria. Extinción.",
      ).map((s) => [s.key, s.text]),
    ).toEqual([
      ["resignations", "Adm. Unico: A"],
      ["appointments", "Liquidador: A"],
      ["dissolution", "Voluntaria"],
      ["extinction", ""],
    ]);
  });
});

describe("sumario", () => {
  it("lists Section A province documents, without the index", () => {
    expect(sumario.number).toBe("211");
    expect(sumario.docs).toHaveLength(29);
    expect(sumario.docs[0]).toEqual({
      id: "BORME-A-2026-211-02",
      province: "ALBACETE",
      htmlUrl: "https://www.boe.es/diario_borme/txt.php?id=BORME-A-2026-211-02",
      pdfUrl:
        "https://www.boe.es/borme/dias/2026/11/03/pdfs/BORME-A-2026-211-02.pdf",
    });
    expect(sumario.docs.some((d) => /ÍNDICE/.test(d.province))).toBe(false);
    expect(sumario.docs.every((d) => !d.htmlUrl.includes("xml.php"))).toBe(
      true,
    );
  });

  it("accepts single-object sections and items", () => {
    const s = parseSumario(
      {
        data: {
          sumario: {
            diario: {
              numero: "5",
              seccion: {
                codigo: "A",
                item: { identificador: "BORME-A-2026-5-28", titulo: "MADRID" },
              },
            },
          },
        },
      },
      "2026-01-09",
    );
    expect(s.docs.map((d) => d.id)).toEqual(["BORME-A-2026-5-28"]);
    expect(() => parseSumario({ data: {} }, "2026-01-09")).toThrow();
  });
});

describe("page parser (Alicante, BORME-A-2026-211-03)", () => {
  it("parses every entry", () => {
    expect(entries).toHaveLength(76);
    expect(entries[0]!.entryNumber).toBe(488735);
    expect(entries.at(-1)!.entryNumber).toBe(488810);
    for (const e of entries) {
      expect(e.companyName).toBeTruthy();
      expect(e.actKeys.length).toBeGreaterThan(0);
      expect(e.registry.sheet).toMatch(/^A \d+$/);
      expect(e.registry.date).toBe("2026-10-26");
    }
  });

  it("parses an incorporation", () => {
    const e = byNo(488738);
    expect(e).toMatchObject({
      companyName: "ARBELIAMA SL",
      legalForm: "SL",
      actKeys: ["constitution", "soleShareholderDeclaration", "appointments"],
      actTypes: [
        "Constitución",
        "Declaración de unipersonalidad",
        "Nombramientos",
      ],
      operationsStartDate: "2026-10-06",
      objectSocial: "-CNAE 64.21-: Actividades de las sociedades holding",
      cnae: ["6421"],
      address: "AVDA DE ALICANTE 132 (ELCHE)",
      municipality: "ELCHE",
      capitalEur: 4047000,
      appointments: 1,
      appointmentsByRole: { "Adm. Unico": 1 },
      registry: { section: "8", sheet: "A 208884", inscription: "1" },
    });
  });

  it("parses board changes, address, name and capital changes", () => {
    expect(byNo(488739).appointmentsByRole).toEqual({
      Consejero: 6,
      Presidente: 1,
      Secretario: 1,
      "Cons.Del.Sol": 1,
    });
    expect(byNo(488739).appointments).toBe(9);
    expect(byNo(488740).newName).toBe("HUMMEL SPORT & FASHION SL");
    expect(byNo(488742)).toMatchObject({
      capitalReductionEur: 95000,
      resultingCapitalEur: 55000,
    });
    expect(byNo(488775)).toMatchObject({
      capitalIncreaseEur: 359000,
      resultingCapitalEur: 632492,
    });
    expect(byNo(488743)).toMatchObject({
      resignations: 1,
      appointments: 1,
      newAddress: "C/ EL MARTILLO 4 - NAVE (SAN VICENTE DEL RASPEIG)",
      municipality: "SAN VICENTE DEL RASPEIG",
    });
    expect(byNo(488744).reelections).toBe(2);
    expect(byNo(488752).revocations).toBe(1);
    expect(byNo(488772)).toMatchObject({
      actKeys: ["resignations", "appointments", "dissolution", "extinction"],
      dissolutionType: "Voluntaria",
      resignations: 3,
    });
    expect(byNo(488746).inLiquidation).toBe(true);
    expect(byNo(488792).municipality).toBe("CAMPELLO (EL)");
    expect(byNo(488792).cnae).toEqual(["4711", "4617"]);
  });

  it("parses insolvency without judges or administrators", () => {
    const e = byNo(488794);
    expect(e.insolvency).toHaveLength(3);
    expect(e.insolvency[0]).toEqual({
      procedure: "560/2026",
      final: false,
      resolutionDate: "2026-07-24",
      resolution: "Auto de declaración de concurso. Voluntario",
      court:
        "SECCION DE LO MERCANTIL DEL TRIBUNAL DE INSTANCIA DE ALACANT/ALICANTE. PLAZA Nº 2",
    });
    expect(e.registry.inscription).toBe("A");
  });

  it("never outputs personal names (GDPR)", () => {
    const json = JSON.stringify(entries);
    for (const name of [
      "BELDA MARCO JOSE",
      "LOPEZ NUÑEZ RAQUEL",
      "PIZARRO CANTO IVAN",
      "GARCIA ROMEU CRISTINA",
      "MARTINEZ DIAZ JOSE",
      "GUSTAVO ANDRES MARTIN MARTIN",
      "CRISTINA MUÑOZ PEREZ",
      "HERRERO CANO MANUEL LEONARDO",
      "21977165K",
      "OLIVARES PEDROS LUIS",
      "LSM SMART CONSULTING",
    ])
      expect(json).not.toContain(name);
    expect(json).not.toMatch(/Socio único|Juez|NIF/);
  });

  it("skips headings it cannot read", () => {
    expect(parseEntry("no number", "Constitución.")).toBeNull();
  });
});

describe("robots", () => {
  const txt = [
    "User-agent: *",
    "# comment",
    "Disallow: /diario_borme/xml.php?",
    "Disallow: /datos/pdfs/",
    "Disallow: /borme/dias/*s=",
    "Disallow: /borme/dias/2020/12/21/",
    "Disallow: /borme/dias/2026/11/03/pdfs/BORME-A-2026-211-04.pdf",
    "Disallow: /diario_borme/txt.php?id=BORME-A-2026-211-06",
    "Disallow: /diario_borme/txt.php?id=BORME-C-2020-7914",
    "",
    "User-agent: otherbot",
    "Disallow: /",
  ].join("\n");
  const robots = Robots.parse(txt, "spain-borme-acts");

  it("matches literal and wildcard rules", () => {
    expect(
      robots.isAllowed("/diario_borme/xml.php?id=BORME-A-2026-211-03"),
    ).toBe(false);
    expect(
      robots.isAllowed("/diario_borme/txt.php?id=BORME-A-2026-211-03"),
    ).toBe(true);
    expect(
      robots.isAllowed("/diario_borme/txt.php?id=BORME-A-2026-211-06"),
    ).toBe(false);
    expect(robots.isAllowed("/borme/dias/2026/11/03/index.php?s=A")).toBe(
      false,
    );
    expect(robots.isAllowed("/borme/dias/2020/12/21/")).toBe(false);
    expect(robots.isAllowed("/datosabiertos/api/borme/sumario/20261103")).toBe(
      true,
    );
    expect(robots.isAllowed("/robots.txt")).toBe(true);
    expect(
      Robots.parse("User-agent: *\nDisallow: /a\nAllow: /a/b").isAllowed(
        "/a/b/c",
      ),
    ).toBe(true);
  });

  it("handles a 14k-rule file quickly", () => {
    const lines = ["User-agent: *", "Disallow: /borme/dias/*s="];
    for (let i = 0; i < 14_000; i++)
      lines.push(
        `Disallow: /borme/dias/2011/06/16/pdfs/BORME-A-2011-115-${i}.pdf`,
      );
    const t0 = performance.now();
    const big = Robots.parse(lines.join("\n"), "spain-borme-acts");
    for (let i = 0; i < 200; i++)
      big.isAllowed(`/diario_borme/txt.php?id=BORME-A-2026-211-${i}`);
    expect(big.ruleCount).toBe(14_001);
    expect(
      big.isAllowed("/borme/dias/2011/06/16/pdfs/BORME-A-2011-115-77.pdf"),
    ).toBe(false);
    expect(performance.now() - t0).toBeLessThan(2000);
  });

  it("client refuses xml.php, /datos/pdfs/ and disallowed URLs", async () => {
    const calls: string[] = [];
    const fetch: FetchLike = async (url, init) => {
      calls.push(url);
      expect(init.headers["user-agent"]).toBe(USER_AGENT);
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () => (url.endsWith("robots.txt") ? txt : "{}"),
      };
    };
    const c = new BormeClient({ fetch, sleep: async () => {} });
    expect(c.allowed("https://www.boe.es/diario_borme/txt.php?id=X")).toBe(
      false,
    ); // robots not loaded yet
    await c.loadRobots();
    expect(c.allowed("https://www.boe.es/diario_borme/xml.php?id=X")).toBe(
      false,
    );
    expect(c.allowed("https://www.boe.es/datos/pdfs/x.pdf")).toBe(false);
    expect(c.allowed(sumarioUrl(DATE))).toBe(true);
    await expect(
      c.get(
        "https://www.boe.es/diario_borme/txt.php?id=BORME-A-2026-211-06",
        "text/html",
      ),
    ).rejects.toBeInstanceOf(RobotsDisallowedError);
    expect(calls).toEqual(["https://www.boe.es/robots.txt"]);
    expect(USER_AGENT).not.toMatch(/@/);
  });

  it("client: robots 5xx disallows all, 404 allows all; sumario 404 is null", async () => {
    const mk =
      (status: number, body = ""): FetchLike =>
      async () => ({
        ok: status < 300,
        status,
        headers: { get: () => null },
        text: async () => body,
      });
    const down = new BormeClient({
      fetch: mk(503),
      sleep: async () => {},
      maxRetries: 0,
    });
    await expect(down.loadRobots()).rejects.toThrow(/HTTP 503/);
    expect(down.allowed(sumarioUrl(DATE))).toBe(false);
    const none = new BormeClient({ fetch: mk(404), sleep: async () => {} });
    await none.loadRobots();
    expect(none.allowed(sumarioUrl(DATE))).toBe(true);
    expect(await none.sumario(DATE)).toBeNull();
  });
});

describe("input", () => {
  const TODAY = "2026-11-03";
  it("defaults to the latest BORME", () => {
    const i = normalizeInput({}, TODAY);
    expect(i).toMatchObject({ mode: "daily", dates: null, maxItems: 1000 });
  });

  it("builds weekday ranges and validates", () => {
    expect(
      normalizeInput({ dateFrom: "2026-10-30", dateTo: "2026-11-03" }, TODAY)
        .dates,
    ).toEqual(["2026-10-30", "2026-11-02", "2026-11-03"]);
    expect(() =>
      normalizeInput({ dateFrom: "2026-11-01", dateTo: "2026-11-01" }, TODAY),
    ).toThrow(InputError);
    expect(() => normalizeInput({ dateTo: "2026-11-01" }, TODAY)).toThrow(
      InputError,
    );
    expect(() => normalizeInput({ dateFrom: "2026-01-01" }, TODAY)).toThrow(
      /at most/,
    );
    expect(() => normalizeInput({ mode: "x" }, TODAY)).toThrow(InputError);
    expect(() => normalizeInput({ mode: "company" }, TODAY)).toThrow(
      /companyNames/,
    );
  });

  it("normalizes filters", () => {
    const i = normalizeInput(
      {
        mode: "company",
        companyNames: ["Telefónica, S.A.", "  "],
        actTypes: ["constitution", "nope"],
        cnaePrefixes: ["64", "68.31", "x"],
        provinces: ["Alicante"],
        minCapital: "3000",
      } as RawInput,
      TODAY,
    );
    expect(i.companyNames).toEqual(["TELEFONICA"]);
    expect(i.dates![0]).toBe("2026-10-28");
    expect(i.actTypes).toEqual(["constitution"]);
    expect(i.cnaePrefixes).toEqual(["64", "6831"]);
    expect(i.provinces).toEqual(["ALICANTE"]);
    expect(i.minCapital).toBe(3000);
    expect(i.warnings.length).toBe(2);
    expect(coreName("NEUMATICOS BENIDORM SOCIEDAD LIMITADA")).toBe(
      "NEUMATICOS BENIDORM",
    );
  });
});

describe("runActs", () => {
  const SCRAPED = new Date("2026-11-03T12:00:00Z");
  const disallowed = new Set([
    "/borme/dias/2026/11/03/pdfs/BORME-A-2026-211-02.pdf",
  ]);
  const setup = (
    raw: RawInput,
    opts: { cursor?: Cursor | null; today?: string } = {},
  ) => {
    const fetched: string[] = [];
    const out: ActRecord[] = [];
    let saved: Cursor | null = opts.cursor ?? null;
    const sumarios: Record<string, Sumario> = { [DATE]: sumario };
    const deps: RunDeps = {
      sumario: async (d) => {
        fetched.push(`sumario:${d}`);
        return sumarios[d] ?? null;
      },
      page: async (doc: SumarioDoc) => {
        fetched.push(doc.id);
        return doc.id === "BORME-A-2026-211-03" ? entries : [];
      },
      allowed: (u) =>
        !disallowed.has(new URL(u, "https://www.boe.es").pathname),
      emit: async (r) => (out.push(r), true),
      loadCursor: async () => saved,
      saveCursor: async (c) => {
        saved = c;
      },
      today: opts.today ?? DATE,
      now: () => SCRAPED,
    };
    const input = normalizeInput(raw, opts.today ?? DATE);
    return { deps, input, fetched, out, saved: () => saved };
  };

  it("skips documents removed by robots.txt without fetching them", async () => {
    const t = setup({ provinces: ["ALBACETE", "ALICANTE"] });
    const stats = await runActs(t.input, t.deps);
    expect(t.fetched).toEqual(["sumario:2026-11-03", "BORME-A-2026-211-03"]);
    expect(stats.docsSkippedByRobots).toBe(1);
    expect(stats.emitted).toBe(76);
    expect(t.out[0]).toMatchObject({
      entryNumber: 488735,
      province: "ALICANTE/ALACANT",
      bormeDate: DATE,
      bormeNumber: "211",
      bormeId: "BORME-A-2026-211-03",
      sourceUrl:
        "https://www.boe.es/diario_borme/txt.php?id=BORME-A-2026-211-03",
      scrapedAt: SCRAPED.toISOString(),
    });
  });

  it("skips whole days removed by robots.txt", async () => {
    disallowed.add("/borme/dias/2026/11/03/");
    try {
      const t = setup({ dateFrom: DATE });
      const stats = await runActs(t.input, t.deps);
      expect(t.fetched).toEqual([]);
      expect(stats.daysSkippedByRobots).toBe(1);
    } finally {
      disallowed.delete("/borme/dias/2026/11/03/");
    }
  });

  it("falls back to the previous weekday when today has no BORME yet", async () => {
    const t = setup(
      { provinces: ["ALICANTE"], maxItems: 1 },
      { today: "2026-11-04" },
    );
    const stats = await runActs(t.input, t.deps);
    expect(t.fetched.slice(0, 2)).toEqual([
      "sumario:2026-11-04",
      "sumario:2026-11-03",
    ]);
    expect(stats.days).toEqual([DATE]);
    expect(stats.stopReason).toBe("maxItems");
  });

  it("applies act, CNAE and capital filters", async () => {
    const t = setup({
      provinces: ["alicante"],
      actTypes: ["constitution"],
      cnaePrefixes: ["64"],
      minCapital: 1_000_000,
    });
    await runActs(t.input, t.deps);
    expect(t.out.map((r) => r.companyName)).toEqual([
      "ARBELIAMA SL",
      "ANBEMA GESTION 2026 SL",
    ]);
    const ins = setup({ provinces: ["ALICANTE"], actTypes: ["insolvency"] });
    await runActs(ins.input, ins.deps);
    expect(ins.out.map((r) => r.entryNumber)).toEqual([488763, 488784, 488794]);
  });

  it("company mode builds a timeline by name", async () => {
    const t = setup({
      mode: "company",
      companyNames: ["Design Pont, S.L.", "hummel sport & fashion"],
      dateFrom: DATE,
    });
    await runActs(t.input, t.deps);
    expect(t.out.map((r) => [r.entryNumber, r.actKeys.join()])).toEqual([
      [488740, "nameChange"],
      [488752, "revocations"],
      [488753, "appointments"],
    ]);
  });

  it("sinceLastRun resumes after the saved cursor", async () => {
    const first = setup({
      mode: "sinceLastRun",
      provinces: ["ALICANTE"],
      maxItems: 10,
    });
    const s1 = await runActs(first.input, first.deps);
    expect(s1.stopReason).toBe("maxItems");
    expect(first.saved()).toEqual({
      date: DATE,
      entry: 488744,
      complete: false,
    });

    const second = setup(
      { mode: "sinceLastRun", provinces: ["ALICANTE"] },
      { cursor: first.saved() },
    );
    const s2 = await runActs(second.input, second.deps);
    expect(second.out[0]!.entryNumber).toBe(488745);
    expect(s2.emitted).toBe(66);
    expect(second.saved()).toEqual({
      date: DATE,
      entry: 488810,
      complete: true,
    });

    const third = setup(
      { mode: "sinceLastRun", provinces: ["ALICANTE"] },
      { cursor: second.saved(), today: "2026-11-04" },
    );
    const s3 = await runActs(third.input, third.deps);
    expect(third.fetched).toEqual(["sumario:2026-11-04"]);
    expect(s3.emitted).toBe(0);
    expect(third.saved()).toEqual(second.saved());
  });

  it("stops when the charge limit is reached", async () => {
    const t = setup({ provinces: ["ALICANTE"] });
    let n = 0;
    t.deps.emit = async () => ++n < 3;
    const stats = await runActs(t.input, t.deps);
    expect(stats).toMatchObject({ emitted: 3, stopReason: "budget" });
  });
});
