import * as cheerio from "cheerio";

export type Source = "gelbeseiten" | "dasoertliche";
export const SOURCES: readonly Source[] = ["gelbeseiten", "dasoertliche"];

export const GS_BASE = "https://www.gelbeseiten.de";
export const DO_BASE = "https://www.dasoertliche.de";

/** One business as read from a list page and/or its detail page. */
export interface Business {
  source: Source;
  id: string | null;
  name: string | null;
  category: string | null;
  street: string | null;
  postalCode: string | null;
  city: string | null;
  district: string | null;
  latitude: number | null;
  longitude: number | null;
  phone: string | null;
  website: string | null;
  email: string | null;
  rating: number | null;
  reviewCount: number | null;
  openingHours: string[] | null;
  keywords: string[] | null;
  description: string | null;
  url: string | null;
}

export const emptyBusiness = (source: Source): Business => ({
  source,
  id: null,
  name: null,
  category: null,
  street: null,
  postalCode: null,
  city: null,
  district: null,
  latitude: null,
  longitude: null,
  phone: null,
  website: null,
  email: null,
  rating: null,
  reviewCount: null,
  openingHours: null,
  keywords: null,
  description: null,
  url: null,
});

export interface ListPage {
  items: Business[];
  /** Total hits the directory reports for the search, if shown. */
  total: number | null;
  /** Next list page URL, if any. */
  nextUrl: string | null;
}

const clean = (s: string | null | undefined): string | null => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t ? t : null;
};

const num = (v: unknown): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string" || !v.trim()) return null;
  const n = Number(v.trim().replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

const intIn = (s: string | null | undefined): number | null => {
  const m = /\d[\d.]*/.exec(s ?? "");
  return m ? Number(m[0].replace(/\./g, "")) : null;
};

const b64 = (s: string | undefined): string | null => {
  if (!s) return null;
  try {
    return clean(Buffer.from(s, "base64").toString("utf8"));
  } catch {
    return null;
  }
};

/** Parsed JSON-LD objects of a page (flattening `@graph` and arrays). */
export function jsonLd(html: string): Record<string, unknown>[] {
  const $ = cheerio.load(html);
  const out: Record<string, unknown>[] = [];
  const push = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(push);
    else if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      out.push(o);
      if (o["@graph"]) push(o["@graph"]);
    }
  };
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      push(JSON.parse($(el).text()));
    } catch {
      // Ignore malformed blocks.
    }
  });
  return out;
}

const hasType = (o: Record<string, unknown>, t: string): boolean => {
  const v = o["@type"];
  return Array.isArray(v) ? v.includes(t) : v === t;
};

const str = (v: unknown): string | null =>
  typeof v === "string" ? clean(v) : null;

/** Fill address/geo/rating/phone fields from a schema.org LocalBusiness. */
function fromLocalBusiness(b: Business, o: Record<string, unknown>): void {
  const a = (o.address ?? {}) as Record<string, unknown>;
  const geo = (o.geo ?? {}) as Record<string, unknown>;
  const r = (o.aggregateRating ?? {}) as Record<string, unknown>;
  b.name ??= str(o.name);
  b.street ??= str(a.streetAddress);
  b.postalCode ??= str(a.postalCode);
  b.city ??= str(a.addressLocality);
  b.latitude ??= num(o.latitude) ?? num(geo.latitude);
  b.longitude ??= num(o.longitude) ?? num(geo.longitude);
  b.phone ??= str(o.telephone);
  b.rating ??= num(r.ratingValue);
  b.reviewCount ??= num(r.ratingCount) ?? num(r.reviewCount);
  b.url ??= str(o.url);
}

// --- Gelbe Seiten ---------------------------------------------------------

/** Gelbe Seiten city page: /branchen/<category>/<city> (lowercase). */
export function gsCityUrl(category: string, city: string): string {
  const seg = (s: string) =>
    encodeURIComponent(s.trim().toLowerCase().replace(/\s+/g, " "));
  return `${GS_BASE}/branchen/${seg(category)}/${seg(city)}`;
}

export const gsIdFromUrl = (url: string): string | null =>
  /\/gsbiz\/([0-9a-f-]{36})/i.exec(url)?.[1]?.toLowerCase() ?? null;

/** Business rows of a Gelbe Seiten city page (up to 50, no pagination). */
export function parseGsList(html: string): ListPage {
  const $ = cheerio.load(html);
  const items: Business[] = [];
  $("article.mod-Treffer").each((_, el) => {
    const $a = $(el);
    const b = emptyBusiness("gelbeseiten");
    const href = $a.find('a[href*="/gsbiz/"]').first().attr("href") ?? null;
    b.id = clean($a.attr("data-realid")) ?? (href ? gsIdFromUrl(href) : null);
    b.url = href ? new URL(href, GS_BASE).toString() : null;
    b.name = clean($a.find(".mod-Treffer__name").first().text());
    b.category = clean($a.find(".mod-Treffer--besteBranche").first().text());
    b.description = clean($a.find(".mod-Treffer__freitext").first().text());
    const $addr = $a.find(".mod-AdresseKompakt__adress-text").first();
    if ($addr.length) {
      const $place = $addr.find(".mod-AdresseKompakt__adress__ort");
      const place = clean($place.text());
      $addr.find(".mod-AdresseKompakt__entfernung").remove();
      const full = clean($addr.text()) ?? "";
      const placeIdx = place ? full.indexOf(place) : -1;
      const before = placeIdx >= 0 ? full.slice(0, placeIdx) : "";
      const after = placeIdx >= 0 ? full.slice(placeIdx + place!.length) : "";
      b.street = clean(before.replace(/,\s*$/, ""));
      const m = /^(\d{5})\s+(.+)$/.exec(place ?? "");
      b.postalCode = m?.[1] ?? null;
      b.city = m ? clean(m[2]) : place;
      b.district = clean(/\(([^)]+)\)/.exec(after)?.[1]);
    }
    b.phone = clean(
      $a.find(".mod-TelefonnummerKompakt__phoneNumber").first().text(),
    );
    b.website = b64(
      $a.find("[data-webseiteLink]").first().attr("data-webseitelink"),
    );
    b.rating = num($a.find(".mod-BewertungKompakt__number").first().text());
    b.reviewCount = intIn(
      $a.find(".mod-BewertungKompakt__text").first().text(),
    );
    if (b.name) items.push(b);
  });
  return {
    items,
    total: intIn($("#loadMoreGesamtzahl").first().text()),
    nextUrl: null,
  };
}

/** Gelbe Seiten detail page (/gsbiz/<uuid>), from its LocalBusiness JSON-LD. */
export function parseGsDetail(html: string): Business | null {
  const ld = jsonLd(html);
  const o = ld.find((x) => hasType(x, "LocalBusiness"));
  if (!o) return null;
  const b = emptyBusiness("gelbeseiten");
  fromLocalBusiness(b, o);
  b.id = b.url ? gsIdFromUrl(b.url) : null;
  b.description = str(o.description);
  const kw = o.keywords;
  b.keywords = Array.isArray(kw)
    ? kw.map((k) => clean(String(k))).filter((k): k is string => !!k)
    : typeof kw === "string"
      ? kw
          .split(",")
          .map((k) => clean(k))
          .filter((k): k is string => !!k)
      : null;
  const oh = o.openingHours;
  b.openingHours = Array.isArray(oh)
    ? oh.map((h) => String(h))
    : typeof oh === "string"
      ? [oh]
      : null;
  const same = Array.isArray(o.sameAs) ? o.sameAs[0] : o.sameAs;
  b.website = str(same);
  const $ = cheerio.load(html);
  const $mail = $(
    '#email_versenden[data-link^="mailto:"], a[href^="mailto:"]',
  ).first();
  const mail = $mail.attr("data-link") ?? $mail.attr("href");
  b.email = mail
    ? clean(decodeURIComponent(mail.slice(7).split("?")[0]!))
    : null;
  // Category: the breadcrumb's category level ("Friseur").
  for (const x of ld) {
    if (!hasType(x, "BreadcrumbList")) continue;
    const items = (x.itemListElement ?? []) as Record<string, unknown>[];
    const cat = items.find((i) =>
      String(i.item ?? "").includes("/branchenbuch/branche/"),
    );
    if (cat) b.category = str(cat.name);
  }
  return b;
}

// --- Das Örtliche ---------------------------------------------------------

const doSeg = (s: string) =>
  encodeURIComponent(s.trim().replace(/\s+/g, "-")).replace(/%2F/gi, "-");

/** Das Örtliche topic page: /Themen/<Category>/<City>.html. */
export function doCityUrl(category: string, city: string): string {
  return `${DO_BASE}/Themen/${doSeg(category)}/${doSeg(city)}.html`;
}

const doIdFromUrl = (url: string): string | null => {
  try {
    const p = new URL(url).pathname;
    const m = /^\/Themen\/([^/]+)$/.exec(p);
    return m ? decodeURIComponent(m[1]!) : null;
  } catch {
    return null;
  }
};

/** Business rows of a Das Örtliche topic page (25 per page). */
export function parseDoList(html: string): ListPage {
  const $ = cheerio.load(html);
  const byUrl = new Map<string, Business>();
  const items: Business[] = [];
  for (const o of jsonLd(html)) {
    if (!hasType(o, "ItemList")) continue;
    for (const li of (o.itemListElement ?? []) as Record<string, unknown>[]) {
      const it = li.item as Record<string, unknown> | undefined;
      if (!it || !hasType(it, "LocalBusiness")) continue;
      const b = emptyBusiness("dasoertliche");
      fromLocalBusiness(b, it);
      b.id = b.url ? doIdFromUrl(b.url) : null;
      items.push(b);
      if (b.url) byUrl.set(b.url, b);
    }
  }
  $("div.hit").each((_, el) => {
    const $h = $(el);
    const href = $h.find("a.hitlnk_name").first().attr("href");
    if (!href) return;
    let b = byUrl.get(href);
    if (!b) {
      b = emptyBusiness("dasoertliche");
      b.url = href;
      b.id = doIdFromUrl(href);
      b.name = clean($h.find("a.hitlnk_name").first().text());
      items.push(b);
      byUrl.set(href, b);
    }
    b.category ??= clean($h.find(".category").first().text());
    const sub = clean($h.find(".subline").first().text());
    if (sub)
      b.keywords ??= sub
        .split("|")
        .map((k) => clean(k))
        .filter((k): k is string => !!k);
    const lines = ($h.find("address").first().html() ?? "")
      .split(/<br\s*\/?>/i)
      .map((l) => clean(cheerio.load(l).text()))
      .filter((l): l is string => !!l);
    const placeLine = lines[1] ?? "";
    const m = /^(\d{5})\s+([^,]+)(?:,\s*(.+))?$/.exec(placeLine);
    if (m) {
      b.postalCode ??= m[1]!;
      b.city ??= clean(m[2]);
      b.district ??= clean(m[3]);
    }
    b.street ??= lines[0] ?? null;
    if (!b.phone) {
      const tel = clean($h.find(".phoneblock span").first().text());
      b.phone = tel ? clean(tel.replace(/^Tel\.?\s*/i, "")) : null;
    }
  });
  const next = $('a[title="zur nächsten Seite"]').first().attr("href") ?? null;
  return {
    items: items.filter((b) => b.name),
    total: intIn($('[class*="trefferanz"]').first().text()),
    nextUrl: next ? new URL(next, DO_BASE).toString() : null,
  };
}

/** Das Örtliche detail page, from its LocalBusiness microdata + HTML. */
export function parseDoDetail(html: string, url: string): Business | null {
  const $ = cheerio.load(html);
  // The entry's own microdata: LocalBusiness, Organization, ... (the first
  // item scope that has an address).
  const $lb = $("[itemscope][itemtype]")
    .filter(
      (_, el) =>
        !/PostalAddress|AggregateRating|GeoCoordinates/.test(
          $(el).attr("itemtype") ?? "",
        ) && $(el).find('[itemprop="address"]').length > 0,
    )
    .first();
  if (!$lb.length) return null;
  const prop = (p: string) =>
    clean($lb.find(`[itemprop="${p}"]`).first().text());
  const b = emptyBusiness("dasoertliche");
  b.url = url;
  b.id = doIdFromUrl(url);
  b.name = prop("name");
  b.phone = prop("telephone");
  b.street = prop("streetAddress");
  b.postalCode = prop("postalCode");
  b.city = prop("addressLocality");
  b.district = prop("addressRegion");
  b.rating = num(prop("ratingValue"));
  b.reviewCount = num(prop("ratingCount"));
  const lat = $lb.find('[itemprop="latitude"]').attr("content");
  const lng = $lb.find('[itemprop="longitude"]').attr("content");
  b.latitude = num(lat ?? prop("latitude"));
  b.longitude = num(lng ?? prop("longitude"));
  b.website = clean($(".lnks a.www").first().attr("href"));
  const mail = $(".lnks a.mail").first().attr("href");
  b.email = mail?.startsWith("mailto:")
    ? clean(decodeURIComponent(mail.slice(7).split("?")[0]!))
    : null;
  b.category =
    clean($("ul.category a").first().text())?.replace(/\s+in\s+.+$/, "") ??
    null;
  const kw =
    $(".det_keywords")
      .toArray()
      .map((el) => clean($(el).text()))
      .find((t) => t && /^Zusatzinformationen:/i.test(t)) ?? null;
  b.keywords = kw
    ? kw
        .replace(/^Zusatzinformationen:\s*/i, "")
        .split(",")
        .map((k) => clean(k))
        .filter((k): k is string => !!k)
    : null;
  const hours: string[] = [];
  $("table.det_contcol_left tr").each((_, tr) => {
    const tds = $(tr).find("td");
    if (tds.length < 2) return;
    const day = clean($(tds[0]).text());
    const time = clean($(tds[1]).text());
    if (day && time) hours.push(`${day} ${time}`);
  });
  b.openingHours = hours.length ? hours : null;
  return b;
}

// --- Start URLs -----------------------------------------------------------

export type StartUrl =
  | { kind: "list"; source: Source; url: string }
  | { kind: "detail"; source: Source; url: string };

/** Classify a supported Gelbe Seiten / Das Örtliche URL; null if unsupported. */
export function parseStartUrl(raw: string): StartUrl | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  u.hash = "";
  const host = u.hostname.replace(/^www\./, "").toLowerCase();
  const p = u.pathname;
  if (host === "gelbeseiten.de") {
    if (/^\/gsbiz\/[0-9a-f-]{36}\/?$/i.test(p))
      return { kind: "detail", source: "gelbeseiten", url: `${GS_BASE}${p}` };
    if (/^\/branchen\/[^/]+\/[^/]+\/?$/.test(p))
      return { kind: "list", source: "gelbeseiten", url: `${GS_BASE}${p}` };
    return null;
  }
  if (host === "dasoertliche.de") {
    if (/^\/Themen\/[^/]+\/[^/]+\.html$/.test(p))
      return { kind: "list", source: "dasoertliche", url: `${DO_BASE}${p}` };
    if (/^\/Themen\/[^/]+$/.test(p) && !p.endsWith(".html"))
      return { kind: "detail", source: "dasoertliche", url: `${DO_BASE}${p}` };
    return null;
  }
  return null;
}

/** Detects a bot wall / captcha served with HTTP 200. */
export const isBlockPage = (html: string): boolean =>
  /captcha|cf-challenge|Attention Required!|challenge-platform/i.test(
    html.slice(0, 20_000),
  ) && !/mod-Treffer|class="hit|LocalBusiness/.test(html);
