import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isForbiddenHost, parseDomain, sameSite } from "../src/domain.js";
import {
  ForbiddenHostError,
  Http,
  RobotsBlockedError,
  USER_AGENT,
  robotsFromResponse,
  type FetchLike,
} from "../src/http.js";
import { InputError, normalizeInput } from "../src/input.js";
import { Robots } from "../src/robots.js";
import { runLinkedin, type LinkedinResult } from "../src/run.js";
import {
  jsonLdSameAs,
  normalizeLinkedin,
  normalizeSocial,
  parsePage,
} from "../src/social.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

// ------------------------------------------------------------ fake web

interface Res {
  status?: number;
  body?: string;
  type?: string;
  location?: string;
  throws?: Error;
}

/** A fake web: URL -> response; anything else 404. Records every request. */
function fakeWeb(routes: Record<string, Res>) {
  const requests: { url: string; headers: Record<string, string> }[] = [];
  const fetch: FetchLike = async (url, init) => {
    requests.push({ url, headers: init.headers });
    const r = routes[url];
    if (r?.throws) throw r.throws;
    const status = r?.status ?? (r ? 200 : 404);
    const headers: Record<string, string> = {
      "content-type":
        r?.type ??
        (url.endsWith("/robots.txt")
          ? "text/plain"
          : "text/html; charset=utf-8"),
    };
    if (r?.location) headers.location = r.location;
    return {
      status,
      headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
      text: async () => r?.body ?? "",
    };
  };
  const sleeps: number[] = [];
  const http = new Http({
    fetch,
    minDelayMs: 0,
    baseDelayMs: 0,
    sleep: async (ms) => void sleeps.push(ms),
  });
  return { http, requests, sleeps };
}

const ROBOTS_ALLOW = { body: "User-agent: *\nDisallow:\n" };

async function resolve(
  routes: Record<string, Res>,
  domains: string[],
  maxPagesPerDomain = 3,
) {
  const web = fakeWeb(routes);
  const out: { item: LinkedinResult; charge: boolean }[] = [];
  const stats = await runLinkedin(
    normalizeInput({ domains, maxPagesPerDomain }),
    {
      http: web.http,
      emit: async (item, charge) => (out.push({ item, charge }), true),
      now: () => new Date("2026-11-08T12:00:00Z"),
    },
  );
  return { ...web, out, stats, items: out.map((o) => o.item) };
}

// ------------------------------------------------------------ domains

describe("domains", () => {
  it("parses domains and URLs", () => {
    expect(parseDomain("Example.COM")).toMatchObject({
      host: "example.com",
      domain: "example.com",
      origin: "https://example.com",
    });
    expect(parseDomain(" https://www.example.io/about?x=1 ")).toMatchObject({
      host: "www.example.io",
      domain: "example.io",
      origin: "https://www.example.io",
    });
    expect(parseDomain("http://shop.example.co.uk")?.origin).toBe(
      "http://shop.example.co.uk",
    );
  });

  it("rejects non-domains, IPs, LinkedIn and search engines", () => {
    for (const bad of [
      "",
      "not a domain",
      "localhost",
      "10.0.0.1",
      "ftp://example.com",
      "https://user:pw@example.com",
      "linkedin.com",
      "https://www.linkedin.com/company/stripe",
      "google.com",
      "www.google.de",
      "bing.com",
      "duckduckgo.com",
    ])
      expect(parseDomain(bad), bad).toBeNull();
  });

  it("knows forbidden hosts and same-site hosts", () => {
    expect(isForbiddenHost("de.linkedin.com")).toBe(true);
    expect(isForbiddenHost("lnkd.in")).toBe(true);
    expect(isForbiddenHost("search.yahoo.com")).toBe(true);
    expect(isForbiddenHost("notlinkedin.com")).toBe(false);
    expect(isForbiddenHost("stripe.com")).toBe(false);
    expect(sameSite("www.notion.so", "notion.so")).toBe(true);
    expect(sameSite("about.gitlab.com", "gitlab.com")).toBe(true);
    expect(sameSite("notion.com", "notion.so")).toBe(false);
  });
});

// ------------------------------------------------------------ normalization

describe("normalizeLinkedin", () => {
  const n = (u: string, base?: string) => normalizeLinkedin(u, base);

  it("normalizes company, school and showcase URLs to /company/<slug>", () => {
    const want = {
      url: "https://www.linkedin.com/company/acme-widgets",
      slug: "acme-widgets",
    };
    for (const u of [
      "https://www.linkedin.com/company/acme-widgets",
      "https://linkedin.com/company/acme-widgets/",
      "http://de.linkedin.com/company/Acme-Widgets/about/?trk=footer#x",
      "https://www.linkedin.com/company/acme-widgets/jobs/",
      "https://www.linkedin.com/school/acme-widgets/",
      "https://www.linkedin.com/showcase/acme-widgets",
      "linkedin.com/company/acme-widgets",
      "www.linkedin.com/company/acme-widgets",
      "https://m.linkedin.com/company/acme-widgets",
      "https://www.linkedin.com/comm/company/acme-widgets",
    ])
      expect(n(u), u).toEqual(want);
  });

  it("keeps numeric IDs and decodes percent-encoding", () => {
    expect(n("https://www.linkedin.com/company/1441/")?.slug).toBe("1441");
    expect(n("https://www.linkedin.com/company/m%C3%BCller-gmbh")).toEqual({
      url: "https://www.linkedin.com/company/m%C3%BCller-gmbh",
      slug: "müller-gmbh",
    });
  });

  it("rejects profiles, posts, share buttons and other hosts", () => {
    for (const u of [
      "https://www.linkedin.com/in/jane-doe",
      "https://www.linkedin.com/posts/jane-doe_activity-123",
      "https://www.linkedin.com/sharing/share-offsite/?url=x",
      "https://www.linkedin.com/shareArticle?mini=true&url=x",
      "https://www.linkedin.com/company/",
      "https://www.linkedin.com/feed/company/acme",
      "https://www.linkedin.com/jobs/view/123/company/acme",
      "https://linkedin.com.evil.example/company/acme",
      "https://notlinkedin.com/company/acme",
      "/company/acme",
      "mailto:company@acme.com",
    ])
      expect(n(u, "https://acme.com/"), u).toBeNull();
  });
});

describe("normalizeSocial", () => {
  const s = (u: string) => normalizeSocial(u);

  it("canonicalizes profile URLs", () => {
    expect(s("https://twitter.com/AcmeWidgets?lang=en")).toEqual({
      network: "x",
      url: "https://x.com/AcmeWidgets",
    });
    expect(s("https://x.com/@acme")?.url).toBe("https://x.com/acme");
    expect(s("https://m.facebook.com/AcmeInc/")?.url).toBe(
      "https://www.facebook.com/AcmeInc",
    );
    expect(s("https://www.facebook.com/pages/Acme-Inc/12345")?.url).toBe(
      "https://www.facebook.com/pages/Acme-Inc/12345",
    );
    expect(s("https://instagram.com/acme/?hl=en")?.url).toBe(
      "https://www.instagram.com/acme",
    );
    expect(s("https://www.youtube.com/@Acme/videos")?.url).toBe(
      "https://www.youtube.com/@Acme",
    );
    expect(s("https://youtube.com/channel/UCabc_DEF-123")?.url).toBe(
      "https://www.youtube.com/channel/UCabc_DEF-123",
    );
    expect(s("https://www.youtube.com/user/AcmeTV")?.url).toBe(
      "https://www.youtube.com/user/AcmeTV",
    );
    expect(s("https://github.com/acme/sdk/tree/main")?.url).toBe(
      "https://github.com/acme",
    );
    expect(s("https://www.tiktok.com/@acme.official?lang=en")?.url).toBe(
      "https://www.tiktok.com/@acme.official",
    );
  });

  it("ignores share buttons, posts, videos and site pages", () => {
    for (const u of [
      "https://twitter.com/intent/tweet?text=x",
      "https://twitter.com/share",
      "https://x.com/i/flow/login",
      "https://www.facebook.com/sharer/sharer.php?u=x",
      "https://www.facebook.com/dialog/share",
      "https://www.facebook.com/profile.php?id=1",
      "https://www.instagram.com/p/Cxyz/",
      "https://www.instagram.com/reel/Cxyz/",
      "https://www.youtube.com/watch?v=abc",
      "https://www.youtube.com/embed/abc",
      "https://github.com/features/actions",
      "https://github.com/login",
      "https://www.tiktok.com/discover/x",
      "https://www.tiktok.com/tag/x",
      "https://example.com/acme",
    ])
      expect(s(u), u).toBeNull();
  });
});

describe("jsonLdSameAs", () => {
  it("collects sameAs strings anywhere in the graph and skips bad JSON", () => {
    expect(
      jsonLdSameAs([
        "{ nope",
        JSON.stringify({
          "@graph": [
            { "@type": "WebSite" },
            {
              "@type": "Organization",
              sameAs: ["https://x.com/a", { "@id": "https://github.com/a" }],
            },
          ],
        }),
        `<!--${JSON.stringify({ sameAs: "https://www.linkedin.com/company/a" })}-->`,
      ]),
    ).toEqual([
      "https://x.com/a",
      "https://github.com/a",
      "https://www.linkedin.com/company/a",
    ]);
  });
});

// ------------------------------------------------------------ page parsing

describe("parsePage", () => {
  it("picks the most-linked company anchor and the other socials", () => {
    const p = parsePage(
      fixture("home-anchor.html"),
      "https://acmewidgets.com/",
      "acmewidgets.com",
    );
    expect(p.linkedin).toEqual({
      url: "https://www.linkedin.com/company/acme-widgets",
      slug: "acme-widgets",
      method: "anchor",
    });
    expect(p.linkedinSlugs).toEqual(["acme-holding-gmbh", "acme-widgets"]);
    expect(p.socials).toEqual({
      x: "https://x.com/AcmeWidgets",
      facebook: "https://www.facebook.com/AcmeWidgetsInc",
      instagram: "https://www.instagram.com/acmewidgets",
      youtube: "https://www.youtube.com/@AcmeWidgets",
      github: "https://github.com/acme-widgets",
      tiktok: "https://www.tiktok.com/@acmewidgets",
    });
    // Same-site only; about first, then company, then contact.
    expect(p.candidateLinks).toEqual([
      "https://acmewidgets.com/about-us",
      "https://acmewidgets.com/company/careers",
      "https://acmewidgets.com/contact",
    ]);
  });

  it("prefers JSON-LD sameAs over more frequent anchors", () => {
    const p = parsePage(
      fixture("home-jsonld.html"),
      "https://northwind.io/",
      "northwind.io",
    );
    expect(p.linkedin).toEqual({
      url: "https://www.linkedin.com/company/northwind-analytics",
      slug: "northwind-analytics",
      method: "json-ld",
    });
    expect(p.socials).toMatchObject({
      x: "https://x.com/northwindhq",
      youtube: "https://www.youtube.com/channel/UC1234567890abcdefABCDEF",
      github: "https://github.com/northwind",
      facebook: "https://www.facebook.com/pages/Northwind-Analytics/123456789",
      instagram: null,
      tiktok: null,
    });
  });

  it("returns no LinkedIn URL and about/contact candidates when absent", () => {
    const p = parsePage(
      fixture("home-none.html"),
      "https://bluebirdbakery.com/",
      "bluebirdbakery.com",
    );
    expect(p.linkedin).toBeNull();
    expect(p.socials.instagram).toBe(
      "https://www.instagram.com/bluebirdbakery",
    );
    expect(p.candidateLinks).toEqual([
      "https://bluebirdbakery.com/our-company/about",
      "https://bluebirdbakery.com/contact-us",
    ]);
  });
});

// ------------------------------------------------------------ robots

describe("robots", () => {
  it("applies the * group: longest match, Allow wins ties, $ anchors", () => {
    const r = Robots.parse(fixture("robots-ok.txt"));
    expect(r.isAllowed("/")).toBe(true);
    expect(r.isAllowed("/about")).toBe(true);
    expect(r.isAllowed("/contact")).toBe(false);
    expect(r.isAllowed("/contact/sales")).toBe(false);
    expect(r.isAllowed("/contact-us")).toBe(true);
    expect(r.isAllowed("/contact-us/form")).toBe(false);
    expect(r.isAllowed("/search?q=x")).toBe(false);
    expect(r.crawlDelay).toBe(1);
    expect(r.claudeAgents).toEqual([]);
  });

  it("detects groups naming a Claude crawler", () => {
    for (const ua of ["ClaudeBot", "Claude-User", "Claude-Web", "anthropic-ai"])
      expect(
        Robots.parse(`User-agent: ${ua}\nDisallow: /private\n`).claudeAgents,
        ua,
      ).toEqual([ua.toLowerCase()]);
    expect(Robots.parse(fixture("robots-claude.txt")).claudeAgents).toEqual([
      "claudebot",
    ]);
  });

  it("only a 200 plain-text file without a Claude group is usable", () => {
    expect(robotsFromResponse(404, "text/html", "<html>")).toMatchObject({
      ok: true,
    });
    expect(robotsFromResponse(200, "text/plain", "")).toMatchObject({
      ok: true,
    });
    for (const [status, type, body] of [
      [500, "text/plain", ""],
      [403, "text/plain", ""],
      [401, "text/plain", ""],
      [410, "text/plain", ""],
      [200, "text/html", "User-agent: *\nDisallow:"],
      [200, "text/plain", "<!doctype html><html></html>"],
      [200, "text/plain", fixture("robots-claude.txt")],
    ] as const)
      expect(
        robotsFromResponse(status, type, body),
        `${status} ${type}`,
      ).toMatchObject({ ok: false });
  });
});

// ------------------------------------------------------------ http

describe("Http", () => {
  it("sends the actor's own user agent, never a browser UA or email", async () => {
    const { http, requests } = fakeWeb({
      "https://a.com/robots.txt": ROBOTS_ALLOW,
      "https://a.com/": { body: "<html></html>" },
    });
    await http.get("https://a.com/");
    expect(requests.length).toBe(2);
    for (const r of requests) {
      expect(r.headers["user-agent"]).toBe(USER_AGENT);
      expect(r.headers["user-agent"]).not.toMatch(/Mozilla|Chrome|Safari|@/);
    }
  });

  it("refuses LinkedIn and search engines, also via redirects", async () => {
    const { http, requests } = fakeWeb({
      "https://a.com/robots.txt": ROBOTS_ALLOW,
      "https://a.com/li": {
        status: 301,
        location: "https://www.linkedin.com/company/a",
      },
    });
    await expect(
      http.get("https://www.linkedin.com/company/a"),
    ).rejects.toThrow(ForbiddenHostError);
    await expect(http.get("https://www.google.com/search?q=a")).rejects.toThrow(
      ForbiddenHostError,
    );
    await expect(http.get("https://a.com/li")).rejects.toThrow(
      ForbiddenHostError,
    );
    expect(requests.some((r) => /linkedin|google/.test(r.url))).toBe(false);
  });

  it("checks robots.txt of every redirect target", async () => {
    const { http, requests } = fakeWeb({
      "https://a.com/robots.txt": ROBOTS_ALLOW,
      "https://a.com/": { status: 301, location: "https://b.com/" },
      "https://b.com/robots.txt": { body: "User-agent: *\nDisallow: /\n" },
    });
    await expect(http.get("https://a.com/")).rejects.toThrow(
      RobotsBlockedError,
    );
    expect(requests.map((r) => r.url)).not.toContain("https://b.com/");
  });

  it("follows robots.txt redirects within the site only", async () => {
    const { http } = fakeWeb({
      "https://a.com/robots.txt": {
        status: 301,
        location: "https://www.a.com/robots.txt",
      },
      "https://www.a.com/robots.txt": { body: "User-agent: *\nDisallow: /x\n" },
      "https://c.com/robots.txt": {
        status: 302,
        location: "https://other.net/robots.txt",
      },
    });
    const a = await http.robots("https://a.com");
    expect(a.ok && a.robots.isAllowed("/x")).toBe(false);
    expect(await http.robots("https://c.com")).toMatchObject({ ok: false });
  });

  it("spaces requests to one origin by the Crawl-delay", async () => {
    const { http, sleeps } = fakeWeb({
      "https://a.com/robots.txt": { body: "User-agent: *\nCrawl-delay: 4\n" },
      "https://a.com/": { body: "<html></html>" },
    });
    await http.get("https://a.com/");
    expect(sleeps).toContain(4000);
  });
});

// ------------------------------------------------------------ run

describe("runLinkedin", () => {
  it("finds the URL on the home page and charges it", async () => {
    const { items, out, stats } = await resolve(
      {
        "https://acmewidgets.com/robots.txt": ROBOTS_ALLOW,
        "https://acmewidgets.com/": { body: fixture("home-anchor.html") },
      },
      ["acmewidgets.com"],
    );
    expect(items[0]).toEqual({
      input: "acmewidgets.com",
      domain: "acmewidgets.com",
      status: "found",
      linkedinCompanyUrl: "https://www.linkedin.com/company/acme-widgets",
      slug: "acme-widgets",
      matchMethod: "anchor",
      evidenceUrl: "https://acmewidgets.com/",
      otherSocials: expect.objectContaining({ x: "https://x.com/AcmeWidgets" }),
      pagesFetched: 1,
      error: null,
      scrapedAt: "2026-11-08T12:00:00.000Z",
    });
    expect(out[0]!.charge).toBe(true);
    expect(stats).toMatchObject({ found: 1, notFound: 0 });
  });

  it("follows the home redirect and about links; evidence is that page", async () => {
    const { items, requests } = await resolve(
      {
        "https://bluebirdbakery.com/robots.txt": ROBOTS_ALLOW,
        "https://bluebirdbakery.com/": {
          status: 301,
          location: "https://www.bluebirdbakery.com/",
        },
        "https://www.bluebirdbakery.com/robots.txt": ROBOTS_ALLOW,
        "https://www.bluebirdbakery.com/": { body: fixture("home-none.html") },
        "https://www.bluebirdbakery.com/our-company/about": {
          body: fixture("about.html"),
        },
      },
      ["bluebirdbakery.com"],
    );
    expect(items[0]).toMatchObject({
      status: "found",
      linkedinCompanyUrl:
        "https://www.linkedin.com/company/bluebird-baking-academy",
      matchMethod: "anchor",
      evidenceUrl: "https://www.bluebirdbakery.com/our-company/about",
      pagesFetched: 2,
      otherSocials: {
        instagram: "https://www.instagram.com/bluebirdbakery",
        facebook: "https://www.facebook.com/BluebirdBakery",
      },
    });
    expect(
      requests.some((r) => /linkedin|instagram|facebook/.test(r.url)),
    ).toBe(false);
  });

  it("stops at maxPagesPerDomain and does not charge misses", async () => {
    const { items, out, requests } = await resolve(
      {
        "https://bluebirdbakery.com/robots.txt": ROBOTS_ALLOW,
        "https://bluebirdbakery.com/": { body: fixture("home-none.html") },
      },
      ["bluebirdbakery.com"],
      2,
    );
    expect(items[0]).toMatchObject({
      status: "not_found",
      linkedinCompanyUrl: null,
      pagesFetched: 2,
      error: null,
    });
    expect(out[0]!.charge).toBe(false);
    expect(requests.map((r) => r.url)).toEqual([
      "https://bluebirdbakery.com/robots.txt",
      "https://bluebirdbakery.com/",
      "https://bluebirdbakery.com/our-company/about",
    ]);
  });

  it("falls back to /about and /contact when the home page has no links", async () => {
    const { items, requests } = await resolve(
      {
        "https://plain.com/robots.txt": { status: 404 },
        "https://plain.com/": { body: "<html><body>Hi</body></html>" },
        "https://plain.com/contact": {
          body: '<a href="https://www.linkedin.com/company/plain-co">in</a>',
        },
      },
      ["plain.com"],
    );
    expect(items[0]).toMatchObject({
      status: "found",
      slug: "plain-co",
      evidenceUrl: "https://plain.com/contact",
      pagesFetched: 3,
    });
    expect(requests.map((r) => r.url)).toContain("https://plain.com/about");
  });

  it("skips domains whose robots.txt names a Claude bot", async () => {
    const { items, requests, out } = await resolve(
      {
        "https://a.com/robots.txt": { body: fixture("robots-claude.txt") },
        "https://a.com/": { body: fixture("home-anchor.html") },
      },
      ["a.com"],
    );
    expect(items[0]).toMatchObject({
      status: "skipped_robots",
      pagesFetched: 0,
      error: expect.stringContaining("claudebot"),
    });
    expect(out[0]!.charge).toBe(false);
    expect(requests.map((r) => r.url)).toEqual(["https://a.com/robots.txt"]);
  });

  it("skips unverifiable robots.txt (5xx, 403, HTML)", async () => {
    const { items, requests } = await resolve(
      {
        "https://a.com/robots.txt": { status: 503 },
        "https://b.com/robots.txt": { status: 403 },
        "https://c.com/robots.txt": {
          body: "<!doctype html><html>Not found</html>",
          type: "text/html",
        },
      },
      ["a.com", "b.com", "c.com"],
    );
    expect(items.map((i) => i.status)).toEqual([
      "skipped_robots",
      "skipped_robots",
      "skipped_robots",
    ]);
    expect(requests.every((r) => r.url.endsWith("/robots.txt"))).toBe(true);
  });

  it("skips when * disallows the home page or a path it would use", async () => {
    const { items, requests } = await resolve(
      {
        "https://a.com/robots.txt": { body: "User-agent: *\nDisallow: /\n" },
        "https://b.com/robots.txt": { body: fixture("robots-ok.txt") },
        "https://b.com/": { body: "<html>no links</html>" },
      },
      ["a.com", "b.com"],
    );
    expect(items[0]).toMatchObject({
      status: "skipped_robots",
      error: "robots.txt disallows /",
    });
    expect(items[1]).toMatchObject({
      status: "skipped_robots",
      error: "b.com: robots.txt disallows /contact",
    });
    expect(requests.map((r) => r.url)).not.toContain("https://b.com/contact");
    expect(requests.map((r) => r.url)).toContain("https://b.com/about");
  });

  it("reports unreachable sites and invalid lines as free error rows", async () => {
    const dns = Object.assign(new Error("fetch failed"), {
      cause: { code: "ENOTFOUND" },
    });
    const { items, out, stats } = await resolve(
      {
        "https://gone.com/robots.txt": { throws: dns },
        "http://gone.com/robots.txt": { throws: dns },
        "https://blocked.com/robots.txt": ROBOTS_ALLOW,
        "https://blocked.com/": { status: 403 },
        "https://blocked.com/about": { status: 403 },
        "https://blocked.com/contact": { status: 403 },
      },
      ["gone.com", "blocked.com", "not a domain"],
    );
    expect(items[0]).toMatchObject({ input: "not a domain", status: "error" });
    expect(items.find((i) => i.domain === "gone.com")).toMatchObject({
      status: "error",
      error: expect.stringContaining("unreachable"),
    });
    expect(items.find((i) => i.domain === "blocked.com")).toMatchObject({
      status: "error",
      error: expect.stringContaining("HTTP 403"),
    });
    expect(out.every((o) => !o.charge)).toBe(true);
    expect(stats).toMatchObject({ domains: 3, errors: 3, found: 0 });
  });

  it("stops when the budget is reached", async () => {
    const web = fakeWeb({
      "https://a.com/robots.txt": ROBOTS_ALLOW,
      "https://a.com/": { body: fixture("home-anchor.html") },
      "https://b.com/robots.txt": ROBOTS_ALLOW,
      "https://b.com/": { body: fixture("home-anchor.html") },
    });
    const pushed: LinkedinResult[] = [];
    const stats = await runLinkedin(
      normalizeInput({ domains: ["a.com", "b.com"], maxConcurrency: 1 }),
      { http: web.http, emit: async (i) => (pushed.push(i), false) },
    );
    expect(pushed).toHaveLength(1);
    expect(stats.stopReason).toBe("budget");
  });
});

// ------------------------------------------------------------ input

describe("normalizeInput", () => {
  it("dedupes by domain and applies defaults", () => {
    const i = normalizeInput({
      domains: ["stripe.com", "https://www.stripe.com/about", "x y", ""],
    });
    expect(i.targets.map((t) => t.domain)).toEqual(["stripe.com"]);
    expect(i.invalid).toEqual(["x y"]);
    expect(i.maxPagesPerDomain).toBe(3);
    expect(i.maxConcurrency).toBe(5);
    expect(
      normalizeInput({ domains: "a.com\nb.com, c.com" }).targets,
    ).toHaveLength(3);
    expect(normalizeInput({}).targets[0]!.domain).toBe("stripe.com");
  });

  it("validates ranges", () => {
    expect(() =>
      normalizeInput({ domains: ["a.com"], maxPagesPerDomain: 0 }),
    ).toThrow(InputError);
    expect(() =>
      normalizeInput({ domains: ["a.com"], maxConcurrency: 21 }),
    ).toThrow(InputError);
    expect(() => normalizeInput({ domains: ["linkedin.com"] })).toThrow(
      InputError,
    );
  });
});
