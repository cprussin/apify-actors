import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  listingUrl,
  projectUrl,
  site,
  slugOf,
  type Site,
} from "../src/domains.js";
import {
  BlockedError,
  FreelancermapClient,
  isBlocked,
  RobotsBlockedError,
  robotsFromResponse,
  USER_AGENT,
  type FetchLike,
  type Response,
} from "../src/http.js";
import { InputError, normalizeInput, parseDomain } from "../src/input.js";
import {
  htmlToText,
  parseDetail,
  parseListing,
  parseSitemap,
  projectChunks,
} from "../src/parse.js";
import { isPersonName, redact } from "../src/privacy.js";
import { toRecord, workplace, type ProjectRecord } from "../src/record.js";
import { Robots } from "../src/robots.js";
import { runScrape, SEEN_STOP, type PageClient } from "../src/run.js";
import { Seen } from "../src/state.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const ROBOTS = fixture("robots.txt");
const LIST_DE = fixture("listing-de.html");
const LIST_COM = fixture("listing-com.html");
const LIST_LAST = fixture("listing-at-last.html");
const DETAIL_DE = fixture("detail-de.html");
const DETAIL_PRIVATE = fixture("detail-de-private.html");
const DETAIL_COM = fixture("detail-com.html");
const SITEMAP_INDEX = fixture("sitemap-index-de.xml");
const SITEMAP_NEWEST = fixture("sitemap-de-newest.xml");

const DE = site("de");
const COM = site("com");
const NOW = new Date("2026-11-10T12:00:00Z");

describe("robots.txt", () => {
  it("accepts the live file (User-agent: * with an empty Disallow)", () => {
    const state = robotsFromResponse(200, "text/plain", ROBOTS);
    if (!state.ok) throw new Error(state.reason);
    for (const p of [
      "/projekte",
      "/projekte?query=python",
      "/projekt/some-project",
      "/sitemaps/projects-3067623.xml",
    ])
      expect(state.robots.isAllowed(p), p).toBe(true);
  });

  it("rejects a group for any Claude crawler", () => {
    for (const ua of ["ClaudeBot", "Claude-User", "Claude-Web", "anthropic-ai"])
      expect(
        robotsFromResponse(
          200,
          "text/plain",
          `${ROBOTS}\nUser-agent: ${ua}\nDisallow: /private\n`,
        ).ok,
        ua,
      ).toBe(false);
  });

  it("rejects unverifiable files", () => {
    expect(robotsFromResponse(404, "text/plain", "").ok).toBe(false);
    expect(robotsFromResponse(500, "text/plain", ROBOTS).ok).toBe(false);
    expect(robotsFromResponse(200, "text/html", "<html>robots</html>").ok).toBe(
      false,
    );
    expect(robotsFromResponse(200, "text/plain", "hello").ok).toBe(false);
  });

  it("applies * rules, longest match wins", () => {
    const r = Robots.parse(
      "User-agent: *\nDisallow: /projekte\nAllow: /projekte$\n",
    );
    expect(r.isAllowed("/projekte")).toBe(true);
    expect(r.isAllowed("/projekte?query=x")).toBe(false);
  });
});

/** Fake fetch serving a URL → [status, body] map; records requests. */
function fakeFetch(
  pages: Record<string, [number, string] | string>,
  seen: { url: string; headers: Record<string, string> }[] = [],
): FetchLike {
  return async (url, init) => {
    seen.push({ url, headers: init.headers });
    const p = pages[url];
    const [status, body] =
      p === undefined
        ? [404, "not found"]
        : typeof p === "string"
          ? [200, p]
          : p;
    return {
      status,
      headers: {
        get: (h: string) =>
          h === "content-type"
            ? url.endsWith(".txt")
              ? "text/plain"
              : "text/html"
            : null,
      },
      text: async () => body,
    };
  };
}

const fastOpts = (sleeps: number[] = []) => ({
  sleep: async (ms: number) => void sleeps.push(ms),
  random: () => 0,
  baseDelayMs: 1,
});

describe("FreelancermapClient", () => {
  it("loads robots per site, sends the actor's own UA and paces requests", async () => {
    const reqs: { url: string; headers: Record<string, string> }[] = [];
    const sleeps: number[] = [];
    const t = 1000;
    const client = new FreelancermapClient(
      fakeFetch(
        {
          "https://www.freelancermap.de/robots.txt": ROBOTS,
          "https://www.freelancermap.de/projekte": LIST_DE,
        },
        reqs,
      ),
      { ...fastOpts(sleeps), now: () => t },
    );
    await client.loadRobots(DE);
    const res = await client.get(listingUrl(DE), DE);
    expect(res.status).toBe(200);
    expect(reqs.map((r) => r.url)).toEqual([
      "https://www.freelancermap.de/robots.txt",
      "https://www.freelancermap.de/projekte",
    ]);
    for (const r of reqs) {
      expect(r.headers["user-agent"]).toBe(USER_AGENT);
      expect(r.headers["user-agent"]).not.toMatch(/Mozilla|Chrome|@/);
    }
    expect(sleeps).toEqual([1200]);
  });

  it("refuses sites whose robots.txt was not loaded", async () => {
    const client = new FreelancermapClient(fakeFetch({}), fastOpts());
    await expect(client.get(listingUrl(COM), COM)).rejects.toBeInstanceOf(
      RobotsBlockedError,
    );
  });

  it("skips a site whose robots.txt disallows a path the actor uses", async () => {
    const client = new FreelancermapClient(
      fakeFetch({
        "https://www.freelancermap.de/robots.txt":
          "User-agent: *\nDisallow: /sitemaps/\n",
      }),
      fastOpts(),
    );
    await expect(client.loadRobots(DE)).rejects.toThrow(
      /disallows \/sitemaps\/projects\.xml/,
    );
    const q = new FreelancermapClient(
      fakeFetch({
        "https://www.freelancermap.de/robots.txt":
          "User-agent: *\nDisallow: /projekte?query=\n",
      }),
      fastOpts(),
    );
    await expect(q.loadRobots(DE, ["python"])).rejects.toBeInstanceOf(
      RobotsBlockedError,
    );
  });

  it("fails cleanly on 403 without retrying", async () => {
    const reqs: { url: string; headers: Record<string, string> }[] = [];
    const client = new FreelancermapClient(
      fakeFetch(
        { "https://www.freelancermap.de/robots.txt": [403, "Forbidden"] },
        reqs,
      ),
      fastOpts(),
    );
    await expect(client.loadRobots(DE)).rejects.toThrow(
      /freelancermap\.de is blocking .* does not use proxies/,
    );
    expect(reqs).toHaveLength(1);
  });

  it("retries transient errors", async () => {
    let n = 0;
    const flaky: FetchLike = async (url, init) => {
      n += 1;
      if (n === 1) throw new Error("socket hang up");
      if (n === 2)
        return {
          status: 503,
          headers: { get: () => null },
          text: async () => "",
        };
      return fakeFetch({ [url]: ROBOTS })(url, init);
    };
    const client = new FreelancermapClient(flaky, fastOpts());
    await client.loadRobots(DE);
    expect(n).toBe(3);
  });

  it("detects challenge pages", () => {
    const r = (status: number, text: string): Response => ({
      status,
      contentType: "text/html",
      location: null,
      text,
    });
    expect(isBlocked(r(403, ""), null)).toBe(true);
    expect(isBlocked(r(200, "<title>Just a moment...</title>"), null)).toBe(
      true,
    );
    expect(isBlocked(r(200, LIST_DE), null)).toBe(false);
  });
});

describe("domains and input", () => {
  it("builds URLs per site", () => {
    expect(listingUrl(DE)).toBe("https://www.freelancermap.de/projekte");
    expect(listingUrl(COM, "c++ dev")).toBe(
      "https://www.freelancermap.com/projects?query=c%2B%2B%20dev",
    );
    expect(projectUrl(site("ch"), "x-1")).toBe(
      "https://www.freelancermap.ch/projekt/x-1",
    );
    expect(slugOf(DE, "https://www.freelancermap.de/projekt/abc-1")).toBe(
      "abc-1",
    );
    expect(slugOf(COM, "/project/abc-1")).toBe("abc-1");
    expect(slugOf(DE, "https://evil.example/projekt/abc")).toBeNull();
    expect(slugOf(DE, "https://www.freelancermap.de/projekte/abc")).toBeNull();
  });

  it("parses domains", () => {
    expect(parseDomain("de")).toBe("de");
    expect(parseDomain(".AT")).toBe("at");
    expect(parseDomain("freelancermap.ch")).toBe("ch");
    expect(parseDomain("https://www.freelancermap.com/projects")).toBe("com");
    expect(() => parseDomain("example.de")).toThrow(InputError);
    expect(() => parseDomain("fr")).toThrow(InputError);
  });

  it("normalizes input with defaults", () => {
    expect(normalizeInput({})).toEqual({
      domains: ["de", "at", "ch", "com"],
      keywords: [],
      maxProjects: 10,
      mode: "all",
      includeDetails: true,
    });
    const n = normalizeInput({
      domains: ["de", "freelancermap.de", "com"],
      keywords: [" java ", "java", "", "SAP  FI"],
      maxProjects: 100,
      mode: "newSinceLastRun",
      includeDetails: false,
    });
    expect(n.domains).toEqual(["de", "com"]);
    expect(n.keywords).toEqual(["java", "SAP FI"]);
    expect(n.includeDetails).toBe(false);
    expect(() => normalizeInput({ domains: [] })).toThrow(InputError);
    expect(() => normalizeInput({ maxProjects: 0 })).toThrow(InputError);
    expect(() => normalizeInput({ mode: "history" })).toThrow(InputError);
  });
});

describe("parsing", () => {
  it("reads the first listing page from the ProjectSearch props", () => {
    const l = parseListing(LIST_DE, false);
    expect(l.ok).toBe(true);
    expect(l.projects.map((p) => p.id)).toEqual([
      3070857, 3070854, 3070841, 3070840, 3070839, 3070834, 3070833, 3070832,
    ]);
    const quincey = l.projects[1]!;
    expect(quincey).toMatchObject({
      slug: "cloud-native-platform-architect-kubernetes-istio-gitops-observability-i-id-288-i-quincey",
      company: "QUINCEY GmbH",
      remoteInPercent: 80,
      countryCode: "DE",
      countryName: "Deutschland",
      postedAt: "2026-11-10T00:10:30+01:00",
      contractType: "contracting",
    });
    expect(quincey.validThrough).toMatch(/^2027-05-09T22:10:30/);
    expect(quincey.skills).toContain("GitOps");
    expect(quincey.personNames).toEqual(["Erika Mustermann von QUINCEY"]);
    // A private poster: no company.
    expect(l.projects[0]!.company).toBeNull();
    // Company-named accounts ("Hays AG") are not people.
    expect(l.projects[5]!.personNames).toEqual([]);
  });

  it("reads a short last page and .com listings", () => {
    const last = parseListing(LIST_LAST, false);
    expect(last.projects).toHaveLength(1);
    expect(last.projects[0]!.company).toBe("SOMI Experts GmbH");
    const com = parseListing(LIST_COM, true);
    expect(com.projects).toHaveLength(6);
    const bench = com.projects.find((p) => p.id === 3070859)!;
    expect(bench.company).toBe("Bench IT Limited");
    expect(bench.personNames).toEqual([]);
    expect(bench.countryCode).toBe("UK");
    expect(bench.countryName).toBe("United Kingdom");
  });

  it("flags pages without listing data", () => {
    expect(parseListing("<html></html>", false)).toEqual({
      ok: false,
      projects: [],
    });
  });

  it("reads a project page (JSON-LD + ProjectShow)", () => {
    const d = parseDetail(DETAIL_DE, false)!;
    expect(d).toMatchObject({
      id: 3070854,
      company: "QUINCEY GmbH",
      postedAt: "2026-11-10T00:10:30+01:00",
      validThrough: "2027-05-10T00:10:30+02:00",
      remoteInPercent: 80,
      city: "Bayern",
      countryCode: "DE",
      durationMonths: 6,
      start: "ab sofort",
    });
    expect(d.skills).toHaveLength(20);
    expect(d.descriptionHtml).toContain("Kubernetes");
  });

  it("never takes a private poster's name from hiringOrganization", () => {
    const d = parseDetail(DETAIL_PRIVATE, false)!;
    expect(DETAIL_PRIVATE).toContain(
      '"hiringOrganization": {"@type": "Organization", "name": "Max Beispiel"}',
    );
    expect(d.company).toBeNull();
    expect(d.telecommute).toBe(true);
    const rec = toRecord(DE, null, d, NOW)!;
    expect(rec.clientOrAgency).toBeNull();
    expect(JSON.stringify(rec)).not.toMatch(/Beispiel/);
  });

  it("falls back to JSON-LD alone", () => {
    const ldOnly = DETAIL_COM.replace(
      /<script[^>]*ProjectShow[\s\S]*?<\/script>/,
      "",
    );
    const d = parseDetail(ldOnly, true)!;
    expect(d).toMatchObject({
      id: 3070859,
      slug: "functional-programme-test-manager-675-per-day-inside-ir35",
      company: "Bench IT Limited",
      countryCode: "UK",
    });
    expect(parseDetail("<html></html>", true)).toBeNull();
  });

  it("converts description HTML to text", () => {
    expect(
      htmlToText(
        '<div class="ql-editor"><div>Start: Asap</div><div><br /></div><ul><li>Java &amp; Go</li><li>K8s</li></ul></div>',
      ),
    ).toBe("Start: Asap\n\n- Java & Go\n- K8s");
    expect(htmlToText("")).toBeNull();
  });

  it("orders sitemap chunks newest first and reads URLs", () => {
    expect(projectChunks(SITEMAP_INDEX, DE.origin)).toEqual([
      "https://www.freelancermap.de/sitemaps/projects-3067623.xml",
      "https://www.freelancermap.de/sitemaps/projects-3044662.xml",
      "https://www.freelancermap.de/sitemaps/projects-0.xml",
    ]);
    expect(projectChunks(SITEMAP_INDEX, COM.origin)).toEqual([]);
    const urls = parseSitemap(SITEMAP_NEWEST);
    expect(urls.index).toBe(false);
    expect(urls.entries).toHaveLength(30);
    expect(urls.entries.at(-1)!.loc).toBe(
      "https://www.freelancermap.de/projekt/erfahrener-b2b-experte-fuer-outbound-und-cold-calling-gesucht-m-w-d",
    );
  });
});

describe("privacy", () => {
  it("masks contact names, e-mails and phone numbers; keeps the company", () => {
    const rec = toRecord(
      DE,
      parseListing(LIST_DE, false).projects[1]!,
      parseDetail(DETAIL_DE, false),
      NOW,
    )!;
    expect(rec.description).toContain(
      "Ihr Ansprechpartner: ***, Tel. [phone], E-Mail: [email]",
    );
    expect(rec.description).not.toMatch(/Erika|Mustermann|\w@|\+49/);
    expect(rec.description).toContain("Euer QUINCEY Team");
    expect(rec.clientOrAgency).toBe("QUINCEY GmbH");
  });

  it("masks names after contact labels", () => {
    const recs = parseListing(LIST_DE, false).projects.map((p) =>
      toRecord(DE, p, null, NOW)!,
    );
    const hays = recs.filter((r) =>
      r.description?.includes("Mein Ansprechpartner:"),
    );
    expect(hays.length).toBeGreaterThan(0);
    for (const r of hays)
      expect(r.description).toContain("Mein Ansprechpartner:\n***\n");
    expect(JSON.stringify(recs)).not.toMatch(/Beispielhaft/);
    expect(
      recs.some((r) =>
        r.description?.includes("internen juristischen Ansprechpartnern"),
      ),
    ).toBe(true);
  });

  it("keeps dates and IDs, masks phones", () => {
    expect(
      redact(
        "Start 01.12.2026, ID 3070854, Tel: 0221 / 123 45 67, mobil +43 660 1234567",
        [],
      ),
    ).toBe("Start 01.12.2026, ID 3070854, Tel: [phone], mobil [phone]");
    expect(redact("Kontakt: Dr. Max Muster", ["Dr. Max Muster"])).toBe(
      "Kontakt: Dr. *** ***",
    );
    expect(redact("Contact person: Jane van Doe.", [])).toBe(
      "Contact person: ***.",
    );
    expect(redact("Ansprechpartner: E-Mail an uns", [])).toBe(
      "Ansprechpartner: E-Mail an uns",
    );
  });

  it("recognizes company fields that are a person's name", () => {
    expect(isPersonName("Erika Mustermann", ["Erika  Mustermann"])).toBe(true);
    expect(isPersonName("QUINCEY GmbH", ["Erika Mustermann"])).toBe(false);
    expect(isPersonName(null, ["x"])).toBe(false);
  });
});

describe("records", () => {
  it("maps remote percentage to workplace", () => {
    expect(workplace(100, false)).toBe("remote");
    expect(workplace(80, false)).toBe("hybrid");
    expect(workplace(0, false)).toBe("onsite");
    expect(workplace(null, true)).toBe("remote");
    expect(workplace(null, false)).toBeNull();
  });

  it("builds a full record from listing + project page", () => {
    const rec = toRecord(
      COM,
      parseListing(LIST_COM, true).projects[1]!,
      parseDetail(DETAIL_COM, true),
      NOW,
    )!;
    expect(rec).toMatchObject({
      projectId: 3070859,
      title: "Functional Programme Test Manager, £675 per day inside IR35",
      clientOrAgency: "Bench IT Limited",
      postedAt: "2026-11-10T01:23:12+01:00",
      validThrough: "2027-02-10T01:23:12+01:00",
      workplace: "onsite",
      remoteInPercent: 0,
      location: null,
      country: "GB",
      countryName: "United Kingdom",
      contractType: "employee_leasing",
      industry: "Finance",
      start: "ASAP",
      durationMonths: 3,
      url: "https://www.freelancermap.com/project/functional-programme-test-manager-675-per-day-inside-ir35",
      domain: "freelancermap.com",
      detailsIncluded: true,
      scrapedAt: "2026-11-10T12:00:00.000Z",
    });
    expect(rec.skills.length).toBeGreaterThan(0);
    expect(rec.description).toMatch(/^Functional Programme Test Manager/);
    expect(Object.keys(rec)).not.toEqual(
      expect.arrayContaining(["firstName", "lastName", "poster"]),
    );
  });
});

// --- runScrape against a fake site ---------------------------------------

/** A project page for any slug: the private-poster fixture with a new ID. */
function syntheticDetail(slug: string, id: number): string {
  return DETAIL_PRIVATE.replaceAll("3070857", String(id)).replaceAll(
    "erfahrener-b2b-experte-fuer-outbound-und-cold-calling-gesucht-m-w-d",
    slug,
  );
}

const sitemapSlugs = parseSitemap(SITEMAP_NEWEST).entries.map((e) =>
  slugOf(DE, e.loc)!,
);

const listingIds = new Map(
  parseListing(LIST_DE, false).projects.map((p) => [p.slug!, p.id!]),
);
/** Listing projects keep their ID; other sitemap entries get synthetic ones. */
const idOf = (slug: string, i: number) => listingIds.get(slug) ?? 3069000 + i;

function fakeSite(overrides: Record<string, [number, string] | string> = {}) {
  const pages: Record<string, [number, string] | string> = {};
  for (const tld of ["de", "at", "ch", "com"] as const) {
    const s = site(tld);
    pages[`${s.origin}/robots.txt`] = ROBOTS;
    pages[`${s.origin}/sitemaps/projects.xml`] =
      `<?xml version="1.0"?><sitemapindex></sitemapindex>`;
  }
  pages["https://www.freelancermap.de/projekte"] = LIST_DE;
  pages["https://www.freelancermap.com/projects"] = LIST_COM;
  pages["https://www.freelancermap.at/projekte"] = LIST_LAST;
  pages["https://www.freelancermap.de/sitemaps/projects.xml"] = SITEMAP_INDEX;
  pages["https://www.freelancermap.de/sitemaps/projects-3067623.xml"] =
    SITEMAP_NEWEST;
  pages["https://www.freelancermap.de/sitemaps/projects-3044662.xml"] =
    `<?xml version="1.0"?><urlset></urlset>`;
  pages["https://www.freelancermap.de/sitemaps/projects-0.xml"] =
    `<?xml version="1.0"?><urlset></urlset>`;
  sitemapSlugs.forEach((slug, i) => {
    pages[projectUrl(DE, slug)] = syntheticDetail(slug, idOf(slug, i));
  });
  pages[projectUrl(DE, sitemapSlugs.at(-2)!)] = DETAIL_DE;
  pages[projectUrl(DE, sitemapSlugs.at(-1)!)] = DETAIL_PRIVATE;
  pages[
    projectUrl(COM, "functional-programme-test-manager-675-per-day-inside-ir35")
  ] = DETAIL_COM;
  Object.assign(pages, overrides);
  const urls: string[] = [];
  const client = new FreelancermapClient(fakeFetch(pages, []), {
    ...fastOpts(),
  });
  const tracking: PageClient = {
    loadRobots: (s: Site, k: string[]) => client.loadRobots(s, k),
    get: (url: string, s: Site, accept?: string) => {
      urls.push(url);
      return client.get(url, s, accept);
    },
  };
  return { client: tracking, urls };
}

async function scrape(
  raw: Parameters<typeof normalizeInput>[0],
  fake = fakeSite(),
  opts: { seen?: Seen; limit?: number } = {},
) {
  const out: ProjectRecord[] = [];
  const logs: string[] = [];
  const stats = await runScrape(normalizeInput(raw), {
    client: fake.client,
    seen: opts.seen,
    log: (m) => logs.push(m),
    now: () => NOW,
    emit: async (r) => {
      out.push(r);
      return opts.limit === undefined || out.length < opts.limit;
    },
  });
  return { out, stats, logs, urls: fake.urls };
}

describe("runScrape", () => {
  it("reads the listing, then the sitemap newest first, with project pages", async () => {
    const { out, stats, urls } = await scrape({
      domains: ["de"],
      maxProjects: 12,
    });
    expect(out).toHaveLength(12);
    expect(stats.domains["freelancermap.de"]).toMatchObject({
      status: "ok",
      emitted: 12,
      listingPages: 1,
      sitemapFiles: 2,
      projectPages: 12,
    });
    // Listing first (8), then sitemap entries not already returned.
    expect(out.slice(0, 8).map((r) => r.projectId)).toEqual(
      parseListing(LIST_DE, false).projects.map((p) => p.id),
    );
    expect(urls[1]).toBe(projectUrl(DE, out[0]!.url.split("/").pop()!));
    expect(new Set(out.map((r) => r.projectId)).size).toBe(12);
    expect(out.every((r) => r.detailsIncluded)).toBe(true);
    expect(urls.filter((u) => u.includes("/sitemaps/"))).toEqual([
      "https://www.freelancermap.de/sitemaps/projects.xml",
      "https://www.freelancermap.de/sitemaps/projects-3067623.xml",
    ]);
  });

  it("de-duplicates across domains by project ID", async () => {
    const fake = fakeSite({
      "https://www.freelancermap.at/projekte": LIST_DE,
    });
    const { out, stats } = await scrape(
      { domains: ["de", "at"], maxProjects: 8, includeDetails: false },
      fake,
    );
    expect(out).toHaveLength(8);
    expect(stats.domains["freelancermap.at"]).toMatchObject({
      emitted: 0,
      duplicates: 8,
    });
  });

  it("listing only: no project pages for listing items", async () => {
    const { out, stats } = await scrape({
      domains: ["com", "at"],
      maxProjects: 5,
      includeDetails: false,
    });
    expect(out.map((r) => r.domain)).toEqual([
      ...Array(5).fill("freelancermap.com"),
      "freelancermap.at",
    ]);
    expect(out.every((r) => !r.detailsIncluded)).toBe(true);
    expect(stats.domains["freelancermap.com"]!.projectPages).toBe(0);
  });

  it("searches keywords via ?query= and skips the sitemap", async () => {
    const fake = fakeSite({
      "https://www.freelancermap.de/projekte?query=cobol": LIST_LAST,
      "https://www.freelancermap.de/projekte?query=SAP%20FI": LIST_DE,
    });
    const { out, urls } = await scrape(
      {
        domains: ["de"],
        keywords: ["cobol", "SAP FI"],
        maxProjects: 50,
        includeDetails: false,
      },
      fake,
    );
    expect(out).toHaveLength(9);
    expect(urls).toEqual([
      "https://www.freelancermap.de/projekte?query=cobol",
      "https://www.freelancermap.de/projekte?query=SAP%20FI",
    ]);
  });

  it("skips a domain whose robots.txt names a Claude crawler", async () => {
    const fake = fakeSite({
      "https://www.freelancermap.ch/robots.txt": `${ROBOTS}\nUser-agent: ClaudeBot\nDisallow: /\n`,
      "https://www.freelancermap.at/robots.txt": [404, "nope"],
    });
    const { out, stats, urls } = await scrape(
      { domains: ["ch", "at", "com"], maxProjects: 2, includeDetails: false },
      fake,
    );
    expect(stats.domains["freelancermap.ch"]!.status).toBe("skipped");
    expect(stats.domains["freelancermap.ch"]!.message).toMatch(/claudebot/i);
    expect(stats.domains["freelancermap.at"]!.status).toBe("skipped");
    expect(urls.some((u) => /freelancermap\.(ch|at)/.test(u))).toBe(false);
    expect(out).toHaveLength(2);
  });

  it("stops the run on a 403", async () => {
    const fake = fakeSite({
      "https://www.freelancermap.de/projekte": [403, "Forbidden"],
    });
    await expect(
      scrape({ domains: ["de", "com"] }, fake),
    ).rejects.toBeInstanceOf(BlockedError);
  });

  it("newSinceLastRun: skips projects seen before and stops on a run of known ones", async () => {
    const seen = new Seen();
    const first = await scrape(
      { domains: ["de"], maxProjects: 10, mode: "newSinceLastRun" },
      fakeSite(),
      { seen },
    );
    expect(first.out).toHaveLength(10);
    expect(seen.size).toBe(20);
    const second = await scrape(
      { domains: ["de"], maxProjects: 10, mode: "newSinceLastRun" },
      fakeSite(),
      { seen },
    );
    const firstIds = new Set(first.out.map((r) => r.projectId));
    expect(second.out.some((r) => firstIds.has(r.projectId))).toBe(false);
    expect(
      second.stats.domains["freelancermap.de"]!.alreadySeen,
    ).toBeGreaterThan(0);
    // Listing items seen before cost no request.
    expect(second.urls.filter((u) => u.includes("/projekt/"))).toHaveLength(
      second.out.length,
    );

    // Everything known: stops after SEEN_STOP known sitemap entries.
    const all = new Seen();
    sitemapSlugs.forEach((s, i) => {
      all.add(`id:${idOf(s, i)}`);
      all.add(`slug:${s}`);
    });
    parseListing(LIST_DE, false).projects.forEach((p) => all.add(`id:${p.id}`));
    const none = await scrape(
      { domains: ["de"], maxProjects: 10, mode: "newSinceLastRun" },
      fakeSite(),
      { seen: all },
    );
    expect(none.out).toHaveLength(0);
    expect(none.urls.filter((u) => u.includes("/projekt/"))).toHaveLength(0);
    expect(SEEN_STOP).toBeGreaterThan(sitemapSlugs.length - 10);
  });

  it("mode all ignores stored state", async () => {
    const seen = new Seen();
    parseListing(LIST_DE, false).projects.forEach((p) =>
      seen.add(`id:${p.id}`),
    );
    const { out } = await scrape(
      { domains: ["de"], maxProjects: 3, includeDetails: false },
      fakeSite(),
      { seen },
    );
    expect(out).toHaveLength(3);
  });

  it("stops at the charge limit", async () => {
    const { out, stats } = await scrape(
      { domains: ["de", "com"], maxProjects: 5, includeDetails: false },
      fakeSite(),
      { limit: 3 },
    );
    expect(out).toHaveLength(3);
    expect(stats.stopReason).toBe("budget");
  });

  it("uses listing data when a project page is gone", async () => {
    const fake = fakeSite({
      [projectUrl(DE, parseListing(LIST_DE, false).projects[0]!.slug!)]: [
        404,
        "gone",
      ],
    });
    const { out, stats } = await scrape(
      { domains: ["de"], maxProjects: 1 },
      fake,
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.detailsIncluded).toBe(false);
    expect(stats.domains["freelancermap.de"]!.detailErrors).toBe(1);
  });
});
