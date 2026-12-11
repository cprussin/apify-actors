import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  assertUrlShape,
  BlockedError,
  isBlocked,
  RobotsBlockedError,
  robotsFromResponse,
  SikayetvarClient,
  USER_AGENT,
  type FetchLike,
  type Route,
} from "../src/http.js";
import {
  InputError,
  normalizeInput,
  parseBrand,
  parseSince,
} from "../src/input.js";
import {
  complaintUrl,
  parseCount,
  parseDetail,
  parseListing,
} from "../src/parse.js";
import { redact } from "../src/privacy.js";
import { replyMinutes, type ComplaintRecord } from "../src/record.js";
import { listingUrl, runScrape, type PageClient } from "../src/run.js";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const ROBOTS = fixture("robots.txt");
const P1 = fixture("turkcell-p1.html");
const P30 = fixture("turkcell-p30.html");
const SMALL = fixture("small-brand-p1.html");
const TRENDYOL = fixture("trendyol-p1.html");
const EMPTY = fixture("empty-brand-p1.html");
const RESOLVED = fixture("detail-resolved.html");
const REPLIED = fixture("detail-replied.html");
const NO_REPLY = fixture("detail-no-reply.html");

const ok = (text: string, status = 200) => ({
  status,
  contentType: "text/html",
  location: null,
  text,
});

describe("robots.txt", () => {
  const state = robotsFromResponse(200, "text/plain", ROBOTS);
  if (!state.ok) throw new Error(state.reason);
  const robots = state.robots;

  it("allows the brand page, ?page= and two-segment complaint pages", () => {
    expect(robots.isAllowed("/turkcell")).toBe(true);
    expect(robots.isAllowed("/turkcell?page=2")).toBe(true);
    expect(robots.isAllowed("/turkcell/some-complaint")).toBe(true);
  });

  it("disallows /sikayet/detay/, other queries and deep paths", () => {
    expect(robots.isAllowed("/sikayet/detay/123")).toBe(false);
    expect(robots.isAllowed("/sikayetler?k=turkcell")).toBe(false);
    expect(robots.isAllowed("/turkcell?resolved=true")).toBe(false);
    expect(robots.isAllowed("/turkcell?sortField=x")).toBe(false);
    expect(robots.isAllowed("/a/b/c/d")).toBe(false);
    expect(robots.isAllowed("/member/x")).toBe(false);
  });

  it("aborts on a Claude crawler group in any group", () => {
    for (const ua of ["ClaudeBot", "Claude-User", "Claude-Web", "anthropic-ai"])
      expect(
        robotsFromResponse(
          200,
          "text/plain",
          `User-agent: ${ua}\nDisallow: /private\n\n${ROBOTS}`,
        ).ok,
        ua,
      ).toBe(false);
  });

  it("aborts when robots.txt is unverifiable", () => {
    expect(robotsFromResponse(403, "text/html", "<html>").ok).toBe(false);
    expect(robotsFromResponse(404, "text/plain", "").ok).toBe(false);
    expect(robotsFromResponse(500, "text/plain", "").ok).toBe(false);
    expect(
      robotsFromResponse(200, "text/html", "<!doctype html><title>x</title>")
        .ok,
    ).toBe(false);
    expect(robotsFromResponse(200, "text/plain", "# empty\n").ok).toBe(false);
  });
});

describe("URL shapes", () => {
  it("accepts listing and complaint URLs only", () => {
    expect(() =>
      assertUrlShape("https://www.sikayetvar.com/turkcell"),
    ).not.toThrow();
    expect(() =>
      assertUrlShape("https://www.sikayetvar.com/turkcell?page=7"),
    ).not.toThrow();
    expect(() =>
      assertUrlShape("https://www.sikayetvar.com/turkcell/abc-def"),
    ).not.toThrow();
    for (const bad of [
      "https://www.sikayetvar.com/sikayet/detay/123",
      "https://www.sikayetvar.com/a/b/c",
      "https://www.sikayetvar.com/turkcell?k=x",
      "https://www.sikayetvar.com/turkcell?page=2&x=1",
      "https://www.sikayetvar.com/turkcell/abc?page=2",
      "https://www.sikayetvar.com/",
      "https://example.com/turkcell",
    ])
      expect(() => assertUrlShape(bad), bad).toThrow(RobotsBlockedError);
  });

  it("canonicalizes complaint URLs and rejects others", () => {
    expect(complaintUrl("/turkcell/abc")).toBe(
      "https://www.sikayetvar.com/turkcell/abc",
    );
    expect(
      complaintUrl("https://www.sikayetvar.com/turkcell/abc#posting"),
    ).toBe("https://www.sikayetvar.com/turkcell/abc");
    expect(complaintUrl("/sikayet/detay")).toBeNull();
    expect(complaintUrl("/turkcell/a/b")).toBeNull();
    expect(complaintUrl("/turkcell")).toBeNull();
  });

  it("builds listing URLs without ?page=1", () => {
    expect(listingUrl("turkcell", 1)).toBe(
      "https://www.sikayetvar.com/turkcell",
    );
    expect(listingUrl("turkcell", 3)).toBe(
      "https://www.sikayetvar.com/turkcell?page=3",
    );
  });
});

describe("listing page", () => {
  const l1 = parseListing(P1, "turkcell");
  const l30 = parseListing(P30, "turkcell");

  it("reads 24 complaints from DiscussionForumPosting JSON-LD", () => {
    expect(l1.items).toHaveLength(24);
    expect(l30.items).toHaveLength(24);
    const first = l1.items[0]!;
    expect(first.url).toBe(
      "https://www.sikayetvar.com/turkcell/turkcell-faturamda-yetkisiz-google-play-paycell-harcamasi-ve-veri-guvenligi-ihlali",
    );
    expect(first.title).toContain("Paycell");
    expect(first.date).toBe("2026-11-08T15:02:40+03:00");
    expect(first.views).toBe(3);
    expect(first.snippet).toMatch(/^Turkcell hattıma ait Ekim 2026/);
    expect(first.snippet).not.toContain("...");
  });

  it("reads views, tags and resolved badges from the cards", () => {
    expect(l1.items.every((i) => i.views !== null)).toBe(true);
    expect(l1.items.some((i) => i.tags.length > 0)).toBe(true);
    expect(l1.items[1]!.tags).toEqual(["Taahhüt"]);
    const solved = l30.items.filter((i) => i.resolved);
    expect(solved.length).toBe(7);
    expect(solved[0]!.satisfactionRating).toBe(5);
    expect(
      l30.items.filter((i) => !i.resolved)[0]!.satisfactionRating,
    ).toBeNull();
  });

  it("a card without a view counter has 0 views", () => {
    const first = l1.items[0]!;
    const html = P1.replace(
      /(<a [^>]*href="\/turkcell\/turkcell-faturamda-yetkisiz[^"]*"[\s\S]*?)<svg[^>]*><use href="#ic-view-2"><\/use><\/svg><span>3<\/span>/,
      "$1",
    );
    expect(html).not.toBe(P1);
    expect(parseListing(html, "turkcell").items[0]).toEqual({
      ...first,
      views: 0,
    });
  });

  it("reads the brand AggregateRating", () => {
    expect(l1.brand).toEqual({
      name: "Turkcell",
      rating: 32,
      ratingCount: 12652,
    });
  });

  it("skips thank-you posts", () => {
    const t = parseListing(TRENDYOL, "trendyol");
    expect(TRENDYOL.match(/data-ga-element="Complaint_Card"/g)).toHaveLength(
      24,
    );
    expect(t.items).toHaveLength(23);
    expect(t.brand.name).toBe("Trendyol");
  });

  it("handles a brand with one complaint and one with none", () => {
    const small = parseListing(SMALL, "balyanoz-kafe-darica");
    expect(small.items).toHaveLength(1);
    expect(small.brand.rating).toBeNull();
    const empty = parseListing(EMPTY, "yase-esarp");
    expect(empty.items).toHaveLength(0);
  });
});

describe("complaint page", () => {
  it("reads full text, views, replies and resolution", () => {
    const d = parseDetail(RESOLVED, "turkcell");
    expect(d.text).toMatch(/^Turkcell uygulaması üzerinden/);
    expect(d.text).not.toContain("\r");
    expect(d.views).toBe(25);
    expect(d.resolved).toBe(true);
    expect(d.satisfactionRating).toBe(5);
    expect(d.brandReplies).toHaveLength(3);
    expect(d.brandReplies[0]!.date).toBe("2026-10-28T00:16:33+03:00");
    expect(d.createdDate).toBe("2026-10-28T00:15:18+03:00");
  });

  it("an unresolved complaint with brand replies", () => {
    const d = parseDetail(REPLIED, "turkcell");
    expect(d.resolved).toBe(false);
    expect(d.views).toBe(328);
    expect(d.brandReplies).toHaveLength(2);
    expect(d.satisfactionRating).toBeNull();
  });

  it("a complaint without replies or view statistic", () => {
    const d = parseDetail(NO_REPLY, "balyanoz-kafe-darica");
    expect(d.brandReplies).toEqual([]);
    expect(d.views).toBeNull();
    expect(d.resolved).toBe(false);
    expect(d.text).toBeTruthy();
  });

  it("skips member comments", () => {
    const html = `<script type="application/ld+json">${JSON.stringify({
      "@graph": [
        {
          "@type": "DiscussionForumPosting",
          url: "https://www.sikayetvar.com/x/y",
          headline: "H",
          text: "T",
          author: { "@type": "Person", name: "Mehmet" },
          comment: [
            {
              text: "member",
              datePublished: "2026-01-01T10:00:00+03:00",
              author: { "@type": "Person", name: "Mehmet" },
            },
            {
              text: "Merhaba Mehmet Bey",
              datePublished: "2026-01-01T11:00:00+03:00",
              author: { "@id": "https://www.sikayetvar.com/x#organization" },
            },
          ],
        },
      ],
    })}</script>`;
    const d = parseDetail(html, "x");
    expect(d.brandReplies).toEqual([
      { text: "Merhaba Mehmet Bey", date: "2026-01-01T11:00:00+03:00" },
    ]);
  });
});

describe("privacy", () => {
  it("masks the complainant's name, e-mails and phone numbers", () => {
    expect(
      redact(
        "Merhaba Ayşe Hanım, AYŞE YILMAZ. Mail: ayse@example.com, tel 0532 123 45 67",
        "Ayşe Yılmaz",
      ),
    ).toBe("Merhaba *** Hanım, *** ***. Mail: [e-posta], tel [telefon]");
  });

  it("keeps common words that equal a name and dates/amounts", () => {
    expect(redact("can sıkıcı, 08.11.2026, 1.039,88 TL", "Can")).toBe(
      "can sıkıcı, 08.11.2026, 1.039,88 TL",
    );
  });

  it("records never contain author names or member links", async () => {
    const rec = await scrape({
      includeDetails: true,
      maxComplaintsPerBrand: 3,
    });
    const json = JSON.stringify(rec.out);
    expect(json).not.toContain("/uye/");
    expect(json).not.toMatch(/"author/);
  });
});

describe("parseCount", () => {
  it("parses plain and abbreviated counts", () => {
    expect(parseCount("7")).toBe(7);
    expect(parseCount("1.234")).toBe(1234);
    expect(parseCount("1,2B")).toBe(1200);
    expect(parseCount("12 Bin")).toBe(12000);
    expect(parseCount("2.5K")).toBe(2500);
    expect(parseCount("")).toBeNull();
    expect(parseCount("abc")).toBeNull();
  });
});

describe("input", () => {
  it("parses slugs and URLs", () => {
    expect(parseBrand("Turkcell")).toBe("turkcell");
    expect(parseBrand("https://www.sikayetvar.com/trendyol?page=3")).toBe(
      "trendyol",
    );
    expect(parseBrand("sikayetvar.com/turkcell/some-complaint")).toBe(
      "turkcell",
    );
    expect(() => parseBrand("https://example.com/turkcell")).toThrow(
      InputError,
    );
    expect(() => parseBrand("sikayet")).toThrow(InputError);
    expect(() => parseBrand("bad slug")).toThrow(InputError);
  });

  it("defaults and newSince window", () => {
    const now = new Date("2026-11-08T12:00:00Z");
    expect(normalizeInput({}, now)).toEqual({
      brands: ["turkcell"],
      maxComplaintsPerBrand: 20,
      mode: "history",
      since: null,
      includeDetails: true,
    });
    expect(normalizeInput({ mode: "newSince" }, now).since).toEqual(
      new Date("2026-11-07T12:00:00Z"),
    );
    expect(
      normalizeInput({ mode: "newSince", sinceDate: "2026-11-01" }, now).since,
    ).toEqual(new Date("2026-10-31T21:00:00Z"));
    expect(parseSince("2026-11-01T10:00:00Z")).toEqual(
      new Date("2026-11-01T10:00:00Z"),
    );
    expect(() => normalizeInput({ brands: [] })).toThrow(InputError);
    expect(() => normalizeInput({ maxComplaintsPerBrand: 5000 })).toThrow(
      InputError,
    );
    expect(() => normalizeInput({ mode: "x" })).toThrow(InputError);
    expect(() =>
      normalizeInput({ mode: "newSince", sinceDate: "yesterday" }),
    ).toThrow(InputError);
  });
});

it("replyMinutes", () => {
  expect(
    replyMinutes("2026-10-28T00:15:18+03:00", "2026-10-28T00:16:33+03:00"),
  ).toBe(1);
  expect(
    replyMinutes("2026-10-28T00:15:18+03:00", "2026-10-28T00:10:00+03:00"),
  ).toBe(0);
  expect(replyMinutes(null, "2026-10-28T00:16:33+03:00")).toBeNull();
});

/** Fake site: turkcell has p1, p2 (= p30 fixture), then redirects; detail pages per fixture. */
function fakeClient(pages: Record<string, ReturnType<typeof ok>>) {
  const calls: string[] = [];
  const client: PageClient = {
    get: async (url) => {
      calls.push(url);
      const r = pages[url];
      if (r) return r;
      if (/\/turkcell\/[a-z0-9-]+$/.test(url)) return ok(RESOLVED);
      if (/\?page=\d+$/.test(url))
        return {
          status: 308,
          contentType: null,
          location: url.replace(/\?page=\d+$/, ""),
          text: "",
        };
      return {
        status: 308,
        contentType: null,
        location: "https://www.sikayetvar.com/sikayetler?k=x",
        text: "",
      };
    },
  };
  return { client, calls };
}

async function scrape(
  raw: Parameters<typeof normalizeInput>[0],
  pages: Record<string, ReturnType<typeof ok>> = {
    "https://www.sikayetvar.com/turkcell": ok(P1),
    "https://www.sikayetvar.com/turkcell?page=2": ok(P30),
  },
  budget = Infinity,
) {
  const input = normalizeInput(raw, new Date("2026-11-08T12:00:00Z"));
  const { client, calls } = fakeClient(pages);
  const out: ComplaintRecord[] = [];
  const stats = await runScrape(input, {
    client,
    emit: async (r) => (out.push(r), out.length < budget),
  });
  return { out, stats, calls };
}

describe("runScrape", () => {
  it("pages until the redirect past the end", async () => {
    const { out, stats, calls } = await scrape({
      includeDetails: false,
      maxComplaintsPerBrand: 4800,
    });
    expect(out).toHaveLength(48);
    expect(stats.brands.turkcell).toMatchObject({ status: "ok", pages: 2 });
    expect(calls.at(-1)).toBe("https://www.sikayetvar.com/turkcell?page=3");
    expect(out[0]).toMatchObject({
      brand: "turkcell",
      brandName: "Turkcell",
      brandRating: 32,
      brandRatingCount: 12652,
      textComplete: false,
      brandReply: null,
      brandReplies: null,
    });
  });

  it("a small brand ends at the page-2 redirect", async () => {
    const { out, calls } = await scrape(
      { brands: ["balyanoz-kafe-darica"], includeDetails: false },
      { "https://www.sikayetvar.com/balyanoz-kafe-darica": ok(SMALL) },
    );
    expect(out).toHaveLength(1);
    expect(calls).toEqual([
      "https://www.sikayetvar.com/balyanoz-kafe-darica",
      "https://www.sikayetvar.com/balyanoz-kafe-darica?page=2",
    ]);
  });

  it("merges complaint pages", async () => {
    const { out, calls } = await scrape({ maxComplaintsPerBrand: 2 });
    expect(out).toHaveLength(2);
    expect(calls).toHaveLength(3);
    expect(out[0]).toMatchObject({
      textComplete: true,
      resolved: true,
      views: 25,
      brandReplyCount: 3,
      replyTimeMinutes: 1,
      brandReplyDate: "2026-10-28T00:16:33+03:00",
    });
    expect(out[0]!.brandReply).toMatch(/^Değerli Müşterimiz/);
  });

  it("newSince keeps only recent complaints and stops paging", async () => {
    const { out, calls } = await scrape({
      mode: "newSince",
      sinceDate: "2026-11-08T12:00:00+03:00",
      includeDetails: false,
      maxComplaintsPerBrand: 4800,
    });
    expect(out.length).toBeGreaterThan(0);
    expect(out.length).toBeLessThan(24);
    expect(out.every((r) => r.date! >= "2026-11-08T12:00")).toBe(true);
    expect(calls).toEqual(["https://www.sikayetvar.com/turkcell"]);
  });

  it("reports unknown and empty brands", async () => {
    const { stats, out } = await scrape(
      { brands: ["no-such-brand", "yase-esarp"], includeDetails: false },
      { "https://www.sikayetvar.com/yase-esarp": ok(EMPTY) },
    );
    expect(out).toEqual([]);
    expect(stats.brands["no-such-brand"]!.status).toBe("notFound");
    expect(stats.brands["yase-esarp"]!.status).toBe("ok");
  });

  it("stops at the charge limit", async () => {
    const { out, stats } = await scrape(
      { includeDetails: false, maxComplaintsPerBrand: 100 },
      undefined,
      5,
    );
    expect(out).toHaveLength(5);
    expect(stats.stopReason).toBe("budget");
  });

  it("keeps listing data when a complaint page fails", async () => {
    const { out, stats } = await scrape(
      { maxComplaintsPerBrand: 1 },
      {
        "https://www.sikayetvar.com/turkcell": ok(P1),
        "https://www.sikayetvar.com/turkcell/turkcell-faturamda-yetkisiz-google-play-paycell-harcamasi-ve-veri-guvenligi-ihlali":
          ok("", 410),
      },
    );
    expect(out[0]).toMatchObject({ textComplete: false, views: 3 });
    expect(stats.brands.turkcell!.detailErrors).toBe(1);
  });
});

describe("SikayetvarClient", () => {
  type Reply = {
    status: number;
    body?: string;
    headers?: Record<string, string>;
  };
  const route = (name: string, replies: (url: string) => Reply) => {
    const calls: { url: string; ua: string; redirect: string }[] = [];
    let resets = 0;
    const fetch: FetchLike = async (url, init) => {
      calls.push({
        url,
        ua: init.headers["user-agent"]!,
        redirect: init.redirect,
      });
      const r = replies(url);
      return {
        status: r.status,
        headers: {
          get: (h: string) =>
            r.headers?.[h.toLowerCase()] ??
            (h === "content-type"
              ? url.endsWith("robots.txt")
                ? "text/plain"
                : "text/html"
              : null),
        },
        text: async () => r.body ?? "",
      };
    };
    const rt: Route = { name, fetch, reset: () => void resets++ };
    return { rt, calls, resets: () => resets };
  };
  const opts = { sleep: async () => {}, minDelayMs: 0, jitterMs: 0 };
  const site = (url: string): Reply =>
    url.endsWith("/robots.txt")
      ? { status: 200, body: ROBOTS }
      : { status: 200, body: P1 };

  it("loads robots.txt first with the actor's own user agent", async () => {
    const d = route("direct", site);
    const c = new SikayetvarClient([d.rt], opts);
    await c.loadRobots();
    await c.get("https://www.sikayetvar.com/turkcell");
    expect(d.calls.map((x) => x.url)).toEqual([
      "https://www.sikayetvar.com/robots.txt",
      "https://www.sikayetvar.com/turkcell",
    ]);
    expect(d.calls.every((x) => x.ua === USER_AGENT)).toBe(true);
    expect(USER_AGENT).not.toMatch(/Mozilla|@/);
    expect(d.calls.every((x) => x.redirect === "manual")).toBe(true);
  });

  it("refuses everything before robots.txt is loaded or when it disallows", async () => {
    const d = route("direct", (url) =>
      url.endsWith("/robots.txt")
        ? { status: 200, body: "User-agent: *\nDisallow: /turkcell\n" }
        : { status: 200, body: P1 },
    );
    const c = new SikayetvarClient([d.rt], opts);
    await expect(c.get("https://www.sikayetvar.com/turkcell")).rejects.toThrow(
      RobotsBlockedError,
    );
    await c.loadRobots();
    await expect(c.get("https://www.sikayetvar.com/turkcell")).rejects.toThrow(
      /disallows/,
    );
    expect(d.calls).toHaveLength(1);
  });

  it("aborts when robots.txt names a Claude crawler or is unreachable", async () => {
    const claude = route("direct", () => ({
      status: 200,
      body: `User-agent: ClaudeBot\nDisallow: /\n\n${ROBOTS}`,
    }));
    await expect(
      new SikayetvarClient([claude.rt], opts).loadRobots(),
    ).rejects.toThrow(/Claude crawler/);
    const down = route("direct", () => ({ status: 500 }));
    await expect(
      new SikayetvarClient([down.rt], { ...opts, maxRetries: 1 }).loadRobots(),
    ).rejects.toThrow(RobotsBlockedError);
  });

  it("falls back to the proxy route when direct is blocked", async () => {
    const d = route("direct", () => ({
      status: 403,
      body: "<title>Just a moment...</title>",
      headers: { "cf-mitigated": "challenge" },
    }));
    const p = route("Apify datacenter proxy", site);
    const logs: string[] = [];
    const c = new SikayetvarClient([d.rt, p.rt], {
      ...opts,
      log: (m) => logs.push(m),
    });
    await c.loadRobots();
    const res = await c.get("https://www.sikayetvar.com/turkcell");
    expect(res.status).toBe(200);
    expect(c.routeName).toBe("Apify datacenter proxy");
    expect(d.calls).toHaveLength(2);
    expect(
      logs.some((l) => l.includes("switching to Apify datacenter proxy")),
    ).toBe(true);
  });

  it("fails cleanly when every route is blocked", async () => {
    const blocked = () => ({ status: 403, body: "Forbidden" });
    const c = new SikayetvarClient(
      [route("direct", blocked).rt, route("proxy", blocked).rt],
      opts,
    );
    await expect(c.loadRobots()).rejects.toThrow(BlockedError);
    await expect(c.loadRobots()).rejects.toThrow(/blocking this actor/);
  });

  it("returns redirects without following them and retries 5xx", async () => {
    let n = 0;
    const d = route("direct", (url) => {
      if (url.endsWith("/robots.txt")) return { status: 200, body: ROBOTS };
      if (url.endsWith("?page=201"))
        return {
          status: 308,
          headers: { location: "https://www.sikayetvar.com/turkcell" },
        };
      return n++ === 0 ? { status: 502 } : { status: 200, body: "ok" };
    });
    const c = new SikayetvarClient([d.rt], opts);
    await c.loadRobots();
    const r = await c.get("https://www.sikayetvar.com/turkcell?page=201");
    expect(r).toMatchObject({
      status: 308,
      location: "https://www.sikayetvar.com/turkcell",
    });
    expect((await c.get("https://www.sikayetvar.com/turkcell")).text).toBe(
      "ok",
    );
  });

  it("detects challenge pages", () => {
    const r = (status: number, text: string) => ({
      status,
      contentType: "text/html",
      location: null,
      text,
    });
    expect(isBlocked(r(200, P1), null)).toBe(false);
    expect(isBlocked(r(503, "<title>Just a moment...</title>"), null)).toBe(
      true,
    );
    expect(isBlocked(r(403, ""), null)).toBe(true);
    expect(isBlocked(r(200, ""), "challenge")).toBe(true);
    expect(isBlocked(r(404, "not found"), null)).toBe(false);
  });

  it("paces requests", async () => {
    const sleeps: number[] = [];
    const t = 1000;
    const d = route("direct", site);
    const c = new SikayetvarClient([d.rt], {
      sleep: async (ms) => void sleeps.push(ms),
      now: () => t,
      minDelayMs: 1500,
      jitterMs: 0,
    });
    await c.loadRobots();
    await c.get("https://www.sikayetvar.com/turkcell");
    expect(sleeps).toEqual([1500]);
  });
});
