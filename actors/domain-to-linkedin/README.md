# Domain to LinkedIn Company URL Finder (Site-Verified)

**Domain to LinkedIn** turns a list of company websites into their **LinkedIn company page URLs**, as JSON, CSV or Excel. Instead of guessing through a search engine, it reads what each company publishes on **its own website** and shows you where it found the link:

- ✅ **LinkedIn company URL**, normalized to `https://www.linkedin.com/company/<slug>`, plus the `slug` alone. `/school/` and `/showcase/` pages are normalized the same way.
- ✅ **Evidence**: the `evidenceUrl` of the company page with the link, and the `matchMethod`: `json-ld` (the site's Organization `sameAs`) or `anchor` (a link in the header, footer or body).
- ✅ **Other official socials** from the same pages: X / Twitter, Facebook, Instagram, YouTube, GitHub and TikTok, as canonical URLs.
- ✅ **Smart page choice**: the home page first, then its _about_ / _company_ / _contact_ links, then `/about` and `/contact`. It stops at the first page with a LinkedIn company link, so most domains take one page.
- ✅ **No false friends**: share buttons, employee profiles (`/in/`), posts and job links are ignored. When a page links several company pages, JSON-LD wins, then the most-linked one.
- ✅ **Fair billing**: one row per domain, and you pay only for rows with a LinkedIn company URL. Misses, skips and errors are free.
- ✅ **Never requests LinkedIn or a search engine.** Plain HTTP to the company's own site only, with the actor's own user agent, polite pacing and a robots.txt check for every site.

## Start in one minute

Click **Start** with the prefilled input:

```json
{
  "domains": ["stripe.com"]
}
```

You get: one row for stripe.com with `linkedinCompanyUrl` (`https://www.linkedin.com/company/stripe`), `matchMethod` `json-ld`, the `evidenceUrl` (`https://stripe.com/`) and `otherSocials` with Stripe's X, Facebook, Instagram, YouTube and GitHub links.

**Cost:** $0.003: 1 company page × $0.003, plus the $0.00005 actor-start fee.

## Use with an AI assistant

Connect the [Apify MCP server](https://mcp.apify.com) to Claude, ChatGPT, Cursor or any MCP client (`https://mcp.apify.com?tools=cprussin/domain-to-linkedin` loads only this actor), then paste:

```text
Use the Apify actor cprussin/domain-to-linkedin on these websites: stripe.com, notion.so, hubspot.com, shopify.com. List each company's LinkedIn company URL and the page it was found on.
```

## Recipes

### Enrich a CRM export with LinkedIn company pages

```json
{
  "domains": [
    "stripe.com",
    "notion.so",
    "hubspot.com",
    "shopify.com",
    "asana.com"
  ]
}
```

### Paste full URLs straight from a spreadsheet

`https://`, `www.` and paths are fine; rows are deduplicated by domain.

```json
{
  "domains": ["https://www.airtable.com/", "https://www.atlassian.com/software"]
}
```

### Dig deeper on small business sites

Read up to 6 pages per domain (home, about, company, contact, ...) when the LinkedIn link is not on the home page.

```json
{
  "domains": ["basecamp.com", "ikea.com"],
  "maxPagesPerDomain": 6
}
```

### Large lists, faster

Up to 10,000 domains per run, 20 in parallel. Each website still gets one request at a time.

```json
{
  "domains": ["stripe.com", "shopify.com", "hubspot.com"],
  "maxConcurrency": 20
}
```

## Who uses domain-to-LinkedIn data?

- **Sales and RevOps teams**: add LinkedIn company pages to account lists before running Sales Navigator searches or ad audiences.
- **Lead enrichment pipelines**: resolve domains from sign-ups, website visitors or event lists to a LinkedIn company, with evidence you can audit.
- **Data and CRM hygiene**: find accounts whose LinkedIn link is missing, or check the one you have against the company's own site.
- **Investors and analysts**: map a portfolio or market list to LinkedIn and social profiles in one run.
- **AI agents**: look up a company's official LinkedIn and social profiles through the Apify API or MCP server.

## How does the LinkedIn company finder work?

1. Add company domains or URLs, one per line.
2. For each domain the actor reads `robots.txt` and skips the site if it disallows the pages, names a Claude crawler, or can't be verified.
3. It loads the home page and reads its links and JSON-LD `sameAs`. No LinkedIn link yet? It follows the site's own _about_, _company_ and _contact_ links, then tries `/about` and `/contact`, up to `maxPagesPerDomain` pages.
4. It returns the first LinkedIn company URL it finds, normalized, with the page it came from and the other social profiles seen on the way.

## How do I choose which domains to process?

| Field               | Description                                                        | Example                       |
| ------------------- | ------------------------------------------------------------------ | ----------------------------- |
| `domains`           | Company domains or URLs, one per line (up to 10,000; deduplicated) | `["stripe.com", "notion.so"]` |
| `maxPagesPerDomain` | HTML pages read per domain, home page included, 1–10 (default 3)   | `6`                           |
| `maxConcurrency`    | Domains processed in parallel, 1–20 (default 5)                    | `10`                          |

- `example.com`, `www.example.com` and `https://example.com/pricing` all work. One row per domain.
- Lines that are not domains (and `linkedin.com` or search-engine URLs) are returned as free `error` rows instead of failing the run.

## What data do you get for each domain?

```json
{
  "input": "stripe.com",
  "domain": "stripe.com",
  "status": "found",
  "linkedinCompanyUrl": "https://www.linkedin.com/company/stripe",
  "slug": "stripe",
  "matchMethod": "json-ld",
  "evidenceUrl": "https://stripe.com/",
  "otherSocials": {
    "x": "https://x.com/stripe",
    "facebook": "https://www.facebook.com/StripeHQ",
    "instagram": "https://www.instagram.com/stripehq",
    "youtube": "https://www.youtube.com/@stripe",
    "github": "https://github.com/stripe",
    "tiktok": null
  },
  "pagesFetched": 1,
  "error": null,
  "scrapedAt": "2026-11-08T12:00:00.000Z"
}
```

- `status`: `found`, `not_found` (no LinkedIn company link on the pages read), `skipped_robots` (see the FAQ) or `error` (unreachable, blocked, bot challenge or invalid input). `error` says why.
- `slug` is lower case; LinkedIn vanity names are case-insensitive. Numeric company IDs are kept as they are.
- `otherSocials` lists only profile URLs (no share buttons, posts or videos); networks not found are `null`.

## How much does it cost to find LinkedIn company URLs?

Pay-per-event, only for useful rows:

| Event                  | Price      | When                                                    |
| ---------------------- | ---------- | ------------------------------------------------------- |
| LinkedIn company found | **$0.003** | A row with a LinkedIn company URL and its evidence page |

That's **$3 per 1,000 LinkedIn companies found**. Not found, skipped and error rows are free. If you set a **maximum cost per run**, the actor stops cleanly when it reaches it.

## Tips

- **Use the main company domain.** Brand or product microsites often don't link to LinkedIn; the corporate site does.
- **Raise `maxPagesPerDomain`** for small business sites that link LinkedIn only from the contact page.
- **Check `evidenceUrl`** when the result matters: it's the company's own page, so one click verifies the match.

## Domain to LinkedIn FAQ

**Does it visit LinkedIn or use Google?** No. It never requests linkedin.com or any search engine. Every URL comes from the company's own website, which is why each row has an evidence page.

**Why `not_found`?** The site doesn't link its LinkedIn page on the home, about or contact pages, renders its footer only with JavaScript, or has no LinkedIn page. The actor uses plain HTTP, no browser.

**Why `skipped_robots`?** The site's robots.txt disallows the pages the actor would read, has a group for a Claude / Anthropic crawler (ClaudeBot, Claude-User, Claude-Web, anthropic-ai), or can't be verified (an error status, a redirect to another site, or an HTML page instead of robots.txt). The actor respects that and doesn't read the site. These rows are free.

**Why `error`?** The domain doesn't resolve or connect, every page returned an error (often 403 from a bot filter), or the input line isn't a domain. The actor doesn't use proxies or browsers to get around blocks; these rows are free.

**Is this personal data?** The output is company-level: the company's own LinkedIn page and official social profiles. Employee profiles (`linkedin.com/in/...`) are ignored on purpose.

**Can I use it through the API or with AI agents?** Yes. Call it through the Apify API, the Apify MCP server or any Apify integration.

**Disclaimer:** This actor is not affiliated with, endorsed by or connected to LinkedIn or any other network it links to. LinkedIn is a trademark of LinkedIn Corporation. You are responsible for using the data in line with applicable laws and each platform's terms.

## Related actors

- [Impressum Extractor](https://apify.com/cprussin/impressum-extractor?fpr=to54nm): Legal name, address, register number and VAT ID from German, Austrian and Swiss company websites.
- [Y Combinator Companies](https://apify.com/cprussin/ycombinator-companies?fpr=to54nm): Every YC startup with batch, industry, team size and website.
- [Website Screenshot API](https://apify.com/cprussin/website-screenshot?fpr=to54nm): Full-page or viewport screenshots and PDFs of any URL.
