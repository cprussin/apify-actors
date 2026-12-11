# freelancermap Projects Scraper: IT freelance projects from DE, AT, CH and .com

**freelancermap Projects Scraper** exports IT freelance projects from [freelancermap](https://www.freelancermap.de), the largest IT project board in Germany, Austria and Switzerland, as clean JSON, CSV or Excel. It reads all four sites (**freelancermap.de, .at, .ch and .com**) in one run, and each project comes back with its **title, client or agency, posted and valid-through dates, remote/hybrid/onsite, location, country, skills and full description**. Projects listed on several sites are returned once.

- ✅ **All four domains in one dataset.** De-duplicated by project ID.
- ✅ **Daily new-project feed.** `newSinceLastRun` mode returns only projects you haven't received yet; schedule it daily.
- ✅ **Keyword search.** `python`, `SAP FI`, `Kubernetes`: the newest matching projects on every domain.
- ✅ **Privacy by default.** No poster or contact-person names, e-mails or phone numbers; private posters get `clientOrAgency: null`.
- ✅ **Pay per project.** $0.003 per project ($3 per 1,000). No monthly rental.
- ✅ Plain HTTP, no browser, no login, polite pacing. robots.txt is checked for every domain on every run.

## Start in one minute

Click **Start** with the prefilled input:

```json
{
  "domains": ["de", "at", "ch", "com"],
  "maxProjects": 10,
  "mode": "all",
  "includeDetails": true
}
```

You get: the 10 newest projects from each of freelancermap.de, .at, .ch and .com with `clientOrAgency`, `postedAt`, `validThrough`, `workplace`, `skills` and the full `description`.

**Cost:** $0.12: 40 projects × $0.003, plus the $0.00005 actor-start fee.

## Use with an AI assistant

Connect the [Apify MCP server](https://mcp.apify.com) to Claude, ChatGPT, Cursor or any MCP client (`https://mcp.apify.com?tools=cprussin/freelancermap-projects` loads only this actor), then paste:

```text
Use the Apify actor cprussin/freelancermap-projects to get the 100 newest projects from freelancermap.de, then tell me which skills are most in demand and which agencies post the most projects.
```

## Recipes

### Daily new-project feed

Schedule this daily: each run returns only projects this task hasn't returned before.

```json
{
  "domains": ["de", "at", "ch", "com"],
  "mode": "newSinceLastRun",
  "maxProjects": 500
}
```

### Keyword alerts

The newest projects matching your skills on every domain, only new ones each run.

```json
{
  "domains": ["de", "at", "ch"],
  "keywords": ["python", "kubernetes", "SAP FI"],
  "mode": "newSinceLastRun",
  "maxProjects": 100
}
```

### Fast listing export

Search-page data only (no project pages): about 23x fewer requests.

```json
{
  "domains": ["de", "com"],
  "keywords": ["java"],
  "includeDetails": false,
  "maxProjects": 50
}
```

### Market snapshot

The 1,000 newest projects in Germany, with every skill tag.

```json
{
  "domains": ["de"],
  "maxProjects": 1000
}
```

## What can you do with freelancermap projects?

- **Freelancers:** get new projects for your skills in Slack, e-mail or Notion every morning, before most others apply.
- **IT agencies and recruiters:** see which clients and competing agencies post which roles, at what remote share and duration.
- **Market research:** track demand for skills (SAP, Kubernetes, AI, ...) across Germany, Austria and Switzerland over time.
- **Job aggregators:** feed fresh DACH freelance projects into your own board or matching engine.

## How does it work?

1. For each domain, the actor reads `robots.txt` first and skips the domain unless it is verified and allows every page the actor uses.
2. It reads the project search page (`/projekte`, or `/projects` on .com), with `?query=<keyword>` for each keyword. freelancermap shows the 22 newest projects per search to visitors; more pages need a login, which the actor never uses.
3. Without keywords, it continues with the domain's public projects sitemap, newest first, for as many projects as you ask for.
4. With **Open project pages** on, it reads each project page (`/projekt/<slug>`) for the schema.org `JobPosting` data, all skills and exact dates.
5. Each project is saved once (first domain wins) and billed as one `project` event.

## Input

| Field            | Description                                                                           | Example                |
| ---------------- | ------------------------------------------------------------------------------------- | ---------------------- |
| `domains`        | `de`, `at`, `ch`, `com` (or freelancermap URLs)                                       | `["de", "ch"]`         |
| `keywords`       | Optional search terms; up to 22 newest matches per keyword and domain                 | `["python", "SAP FI"]` |
| `maxProjects`    | Max projects per domain, newest first (1–5,000)                                       | `100`                  |
| `mode`           | `all` or `newSinceLastRun` (only projects not returned by earlier runs of this input) | `"newSinceLastRun"`    |
| `includeDetails` | Open each project page for all skills and exact dates (default `true`)                | `false`                |

## What data do you get for each project?

```json
{
  "projectId": 3070854,
  "title": "Cloud Native Platform Architect (Kubernetes, Istio, GitOps, Observability) I ID-288 I QUINCEY",
  "clientOrAgency": "QUINCEY GmbH",
  "postedAt": "2026-11-10T00:10:30+01:00",
  "validThrough": "2027-05-10T00:10:30+02:00",
  "workplace": "hybrid",
  "remoteInPercent": 80,
  "location": "Bayern",
  "locations": [],
  "country": "DE",
  "countryName": "Deutschland",
  "skills": [
    "Observability",
    "GitOps",
    "Java",
    "Kubernetes",
    "Terraform",
    "Docker"
  ],
  "description": "Für unseren Kunden suchen wir einen Senior Architekt Cloud Native Platform (m/w/d)\n\nStart: Asap\nLaufzeit: 6 Monate + Verlängerungsoption\nFormat: Remote und vor Ort...",
  "contractType": "contracting",
  "industry": "Hochschulen und Behörden und Verbände",
  "start": "ab sofort",
  "durationMonths": 6,
  "url": "https://www.freelancermap.de/projekt/cloud-native-platform-architect-kubernetes-istio-gitops-observability-i-id-288-i-quincey",
  "domain": "freelancermap.de",
  "detailsIncluded": true,
  "scrapedAt": "2026-11-10T12:00:00.000Z"
}
```

**Field notes**

- `workplace` is `remote` (100% remote), `hybrid` (1–99%) or `onsite` (0%), from the poster's `remoteInPercent`.
- `clientOrAgency` is the posting company or agency. Projects posted by private persons have `null`; their names are never returned.
- `contractType` is `contracting` (freelance), `employee_leasing` (agency contract / ANÜ) or `permanent`.
- `country` is the ISO code of the project's country (`GB` for the UK). `industry` and `countryName` are in the domain's language; `skills` are in German on .de/.at/.ch and in English on .com.
- With `includeDetails` off, `skills` is the shorter list from the search page and `detailsIncluded` is `false`.

## How much does it cost to scrape freelancermap?

Pay per event:

| Event     | Price               | When                              |
| --------- | ------------------- | --------------------------------- |
| `project` | $0.003 ($3 / 1,000) | Each project saved to the dataset |

- 1,000 projects cost $3. A daily feed of all four domains (roughly 200–300 new projects a day) costs about $0.60–0.90 a day.
- Apify's standard small actor-start fee applies. The actor stops cleanly at your run's maximum charge.
- Projects skipped as duplicates or as already seen in `newSinceLastRun` mode are free.

## FAQ

**What about personal data (GDPR)?**
The actor never returns poster names, usernames, profile links or contact persons. In titles and descriptions it masks the poster's name, names after labels like "Ansprechpartner:" or "Contact person:", e-mail addresses and phone numbers. Masking is automatic and may miss unusual cases. You are responsible for processing the data lawfully under the GDPR.

**Is it allowed to scrape freelancermap?**
The actor only reads public pages any visitor sees without logging in. On every run it first reads each domain's `robots.txt` and skips that domain if the file cannot be verified, if it disallows a page the actor needs, or if it has a rule for Anthropic's crawlers. Requests are sequential, about one every 1.2–2 seconds, with the actor's own user agent. Check freelancermap's terms for how you may use the data.

**Why only 22 projects per keyword?**
freelancermap shows visitors the first page of search results; further pages need a member login, which this actor doesn't use. Without keywords there is no such limit: the actor reads the public projects sitemap, newest first.

**How does "new since last run" work?**
The actor stores the IDs of returned projects in the key-value store `freelancermap-projects-state` in your Apify account, one record per combination of domains and keywords. The next run with the same input skips them. The first run returns the newest `maxProjects` per domain.

**Do I need a proxy?**
No. Requests go out directly. If freelancermap blocks the actor's IP (HTTP 403 or a bot challenge), the run fails with a clear message; it never uses proxies or browsers to get around blocks.

## Limits

- Keyword searches return at most 22 projects per keyword and domain (the first search page).
- The sitemap lists only active projects; expired projects are not available.
- Skills and remote share are what the poster entered. Budget and rates are rarely given and are not a separate field.
- freelancermap can change its site at any time. If something breaks, open an issue on the actor's Issues tab.

## Related actors

- [Wellfound Jobs Scraper](https://apify.com/cprussin/wellfound-jobs?fpr=to54nm): startup jobs with salary and equity ranges.
- [France Travail Jobs Scraper](https://apify.com/cprussin/france-travail-jobs?fpr=to54nm): French job offers from the official France Travail API.
