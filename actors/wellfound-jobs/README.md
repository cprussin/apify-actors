# Wellfound Jobs Scraper: Startup Jobs, Salary & Equity

**Wellfound Jobs Scraper** exports startup job listings from Wellfound (formerly AngelList Talent) as clean JSON, CSV or Excel. Wellfound has no public jobs API, so this actor reads the same public listing pages the wellfound.com website shows, no login needed:

- ✅ **Jobs by role and location**: any role (`software-engineer`, `product-manager`, `data-analyst`, ...) in any city, or **remote**.
- ✅ **Salary and equity**: parsed min/max salary with currency (USD, CAD, EUR, GBP, INR, ...), and equity range in percent, plus the raw text.
- ✅ **Job details**: title, role, job type, posted date, locations, remote flag and accepted remote regions, years of experience, full description.
- ✅ **Company data**: name, Wellfound page, logo, company size, funding stage, one-liner and badges (YC, Top Investors, Growing Fast, ...).
- ✅ **Company leads mode**: `outputMode: "companies"` returns one row per hiring startup (size, stage, badges, one-liner, number of matching jobs, sample job titles), deduplicated across pages and searches.
- ✅ **Start URLs**: paste any Wellfound role or location listing page.
- ✅ **Filters**: remote only, job type, minimum salary, keywords and **exclude keywords**, **include or exclude companies**, posted date, **startup stage** (Early, Growth, Scale, Public) and **company badges** (YC Funded, Top Investors, Recently funded, Valuation $1B+, ...). Non-matching jobs are skipped before they are saved, so you pay only for jobs you want.
- ✅ Deduplicated across searches, so a job that matches two searches is returned (and billed) once.
- ✅ Polite and transparent: identifies itself with an honest User-Agent, retries network errors and 5xx, and never disguises itself as a browser.
- ✅ Fast and light: plain HTTP requests, no browser. Pay only for jobs written to your dataset.

## Start in one minute

Click **Start** with the prefilled input:

```json
{
  "roles": ["software-engineer"],
  "locations": ["san-francisco"],
  "maxJobs": 20,
  "proxyConfiguration": {
    "useApifyProxy": false
  }
}
```

You get: 20 software engineer jobs in San Francisco with `title`, `companyName`, `salaryMin`/`salaryMax`, `equityMin`/`equityMax`, `companyStage`, `companySize` and `jobUrl`.

**Cost:** $0.04: 20 jobs × $0.002, plus the $0.00005 actor-start fee.

## Use with an AI assistant

Connect the [Apify MCP server](https://mcp.apify.com) to Claude, ChatGPT, Cursor or any MCP client (`https://mcp.apify.com?tools=cprussin/wellfound-jobs` loads only this actor), then paste:

```text
Use the Apify actor cprussin/wellfound-jobs to get 20 remote product manager jobs from Wellfound, and list company, stage, salary and equity range.
```

## Recipes

### Remote senior roles paying $150k+

Remote software engineer jobs with "senior" or "staff" in the title or description and a salary range reaching $150k, posted in the last 30 days. You pay only for the matching jobs.

```json
{
  "roles": ["software-engineer"],
  "locations": ["remote"],
  "remoteOnly": true,
  "minSalary": 150000,
  "keywords": ["senior", "staff"],
  "postedWithinDays": 30,
  "maxJobs": 50,
  "maxPages": 10
}
```

### YC-funded early-stage startups hiring engineers

Remote software engineer jobs at Early or Growth Stage startups that are YC-funded or recently funded.

```json
{
  "roles": ["software-engineer"],
  "locations": ["remote"],
  "companyStages": ["early", "growth"],
  "companyBadges": ["yc", "recently-funded"],
  "maxJobs": 50,
  "maxPages": 10
}
```

### Startups hiring in a city (company leads)

One row per startup hiring in New York, any role, with how many jobs each has open.

```json
{
  "locations": ["new-york"],
  "outputMode": "companies",
  "maxJobs": 50,
  "maxPages": 3
}
```

### From a Wellfound listing URL

Paste any role or location page.

```json
{
  "startUrls": ["https://wellfound.com/role/r/data-analyst"],
  "maxJobs": 20
}
```

### Daily new-job alert

Schedule it daily: after the first run you get (and pay for) only jobs not returned before.

```json
{
  "roles": ["software-engineer"],
  "locations": ["remote"],
  "maxJobs": 50,
  "onlyNew": true
}
```

## Who uses Wellfound job data?

- **Recruiters and staffing agencies**: find startups that are hiring for a role right now, with company size and stage.
- **Sales and lead generation**: startups hiring engineers, designers or sales reps are buying tools; reach them while they grow.
- **Job seekers and job boards**: aggregate startup jobs with salary and equity into your own feed or alerts.
- **Investors and analysts**: track hiring activity and pay ranges by role, city and funding stage.
- **AI agents**: give an LLM live startup job listings through the Apify API or MCP server.

## How does the Wellfound jobs scraper work?

1. Add roles and locations (or Wellfound listing URLs).
2. The actor loads each listing page, e.g. `wellfound.com/role/l/software-engineer/san-francisco`, and reads the job data embedded in it (the same data the page renders).
3. It follows `?page=2`, `?page=3`, ... up to `maxPages` per search, or until `maxJobs` jobs in total.
4. You get one dataset item per job, in Wellfound's order (grouped by company).

## How do I choose which Wellfound jobs to scrape?

| Field                | Description                                                                 | Example                                         |
| -------------------- | --------------------------------------------------------------------------- | ----------------------------------------------- |
| `roles`              | Role slugs or names. Each role is searched in every location                | `["software-engineer", "Product Manager"]`      |
| `locations`          | Location slugs or names, or `remote`                                        | `["san-francisco", "new-york", "remote"]`       |
| `startUrls`          | Wellfound listing pages (optional)                                          | `["https://wellfound.com/role/r/data-analyst"]` |
| `outputMode`         | `jobs` (one item per job, default) or `companies` (one item per company)    | `"companies"`                                   |
| `maxJobs`            | Max jobs in total, across all searches (companies in `companies` mode)      | `500`                                           |
| `maxPages`           | Max listing pages per search (20 companies, usually 30–50 jobs per page)    | `10`                                            |
| `includeDescription` | Add the full job description (Markdown)                                     | `false`                                         |
| `remoteOnly`         | Only jobs marked remote (`remote: true`)                                    | `true`                                          |
| `jobTypes`           | Only these job types: `full-time`, `contract`, `internship`, `cofounder`    | `["full-time"]`                                 |
| `minSalary`          | Only jobs whose salary range reaches this, in the job's own currency        | `150000`                                        |
| `keywords`           | Only jobs with any of these in the title or description (case-insensitive)  | `["senior", "typescript"]`                      |
| `excludeKeywords`    | Drop jobs with any of these in the title or description (case-insensitive)  | `["clearance", "php"]`                          |
| `companies`          | Only jobs at these companies: name, slug or company URL (case-insensitive)  | `["Khan Academy", "yipitdata"]`                 |
| `excludeCompanies`   | Drop jobs at these companies: name, slug or company URL (case-insensitive)  | `["lawnstarter"]`                               |
| `postedWithinDays`   | Only jobs posted in the last N days                                         | `7`                                             |
| `companyStages`      | Only companies at these stages: `early`, `growth`, `scale`, `public`        | `["early", "growth"]`                           |
| `companyBadges`      | Only companies with any of these badges (see below)                         | `["yc", "recently-funded"]`                     |
| `onlyNew`            | Monitoring: only jobs not returned by an earlier run with the same searches | `true`                                          |
| `proxyConfiguration` | Apify Proxy (off by default; Cloudflare blocks datacenter proxy IPs)        | `{ "useApifyProxy": false }`                    |

- **Roles only**: all locations (`/role/software-engineer`). **Locations only**: all roles (`/location/new-york`), or all remote jobs for `remote` (`/remote`).
- Slugs are what you see in Wellfound URLs. Plain names work too: `"Data Analyst"` becomes `data-analyst`, `"New York"` becomes `new-york`. Common names Wellfound has no page for are mapped and logged: `"NYC"` and `"New York City"` become `new-york`, `"San Francisco, CA"` becomes `san-francisco` (the part before the comma), `"USA"` becomes `united-states`, `"Remote (US)"` becomes `remote`, `"Frontend Developer"` becomes `frontend-engineer`. A Wellfound URL in `roles` or `locations` is read as a start URL.
- **Filters** are all off by default and combine with AND (`keywords` match if any one keyword is found; `excludeKeywords` drop a job if any one is found, even when it also matches `keywords`). They run before a job is saved, so filtered-out jobs are never charged, and `maxJobs` counts only matching jobs: the actor keeps paging until it has `maxJobs` matches or reaches `maxPages`. Raise `maxPages` for narrow filters.
- `minSalary` compares `salaryMax` (or `salaryMin` when only a minimum is listed) in the job's own `salaryCurrency`, so pair it with a location of one currency. Jobs that show no salary are dropped; `postedWithinDays` likewise drops jobs with no posted date. `keywords` and `excludeKeywords` search the description even when `includeDescription` is off.
- `companies` and `excludeCompanies` match a company's exact name (`companyName`) or Wellfound slug (`companySlug`, as in `wellfound.com/company/<slug>`), ignoring case; a name is also tried as a slug, so `"Virta Health"` matches `virta-health`. Use them to watch target companies or to hide your current employer. `companies` filters the jobs on the listing pages you search (it does not fetch company pages), so pick roles and locations where those companies hire.
- `companyStages` matches Wellfound's stage badge (`companyStage`); companies without one are dropped. `companyBadges` keeps a job if its company has any of the chosen badges (`companyBadges`): `yc` (YC Funded), `top-investors`, `recently-funded`, `growing-fast`, `valuation-1b` (Valuation $1B+), `valuation-500m` (Valuation $500M+ or $1B+), `b2b`, `b2c`. These are the badges Wellfound shows on its listing pages, not funding-round data.
- Supported start URLs: `/role/l/{role}/{location}`, `/role/r/{role}` (remote), `/role/{role}`, `/location/{location}` and `/remote`. `?page=N` sets the first page. Other URLs (e.g. company pages) are skipped with a warning when other searches remain.

## What data do you get for each Wellfound job?

```json
{
  "jobId": "4639821",
  "title": "Software Engineer",
  "role": "Software Engineer",
  "jobUrl": "https://wellfound.com/jobs/4639821-software-engineer",
  "jobType": "full-time",
  "postedAt": "2026-08-27T20:06:24.000Z",
  "locations": ["Denver", "San Francisco"],
  "remote": false,
  "workplace": "onsite",
  "remoteLocations": [],
  "compensation": "$150k – $176k",
  "salaryMin": 150000,
  "salaryMax": 176000,
  "salaryCurrency": "USD",
  "equityMin": null,
  "equityMax": null,
  "hasEquity": null,
  "yearsExperienceMin": null,
  "yearsExperienceMax": null,
  "description": "As a Software Engineer at Checkr, you will work on high-impact engineering projects ...",
  "companyId": "395014",
  "companyName": "Checkr",
  "companySlug": "checkr",
  "companyUrl": "https://wellfound.com/company/checkr",
  "companyLogoUrl": "https://photos.wellfound.com/startups/i/395014-2a2164ef6a8cd5954eb970228e62ce15-medium_jpg.jpg?buster=1692326450",
  "companySize": "501-1000",
  "companyStage": "Scale Stage",
  "companyOneLiner": "The only background check company using artificial intelligence and machine learning",
  "companyBadges": [
    "Actively Hiring",
    "B2B",
    "Top Investors",
    "YC Funded",
    "Valuation $1B+"
  ],
  "searchRole": "software-engineer",
  "searchLocation": "san-francisco",
  "searchUrl": "https://wellfound.com/role/l/software-engineer/san-francisco",
  "scrapedAt": "2026-10-01T00:00:00.000Z"
}
```

- `salaryMin`/`salaryMax` are yearly amounts in `salaryCurrency` as posted ("$150k" = 150000, "₹5L" = 500000). "Up to $150k" gives only `salaryMax`. `null` when the job shows no salary.
- `equityMin`/`equityMax` are percentages (`0.5` = 0.5%). `hasEquity` is `false` for "No equity" and `null` when not stated.
- `workplace` is `onsite`, `remote` or `onsiteOrRemote`. `remoteLocations` lists the regions a remote job accepts.
- `companyStage` is Wellfound's stage badge (Early, Growth, Scale or Public Stage); `null` when Wellfound shows none.

## Company leads: one row per hiring company

Set `outputMode` to `companies` to turn the same searches into a lead list of startups that are hiring. Every filter (role, location, salary, keywords, stage, badges, companies, ...) still applies to jobs first; a company is returned once, with the jobs that matched, no matter how many pages or searches it appears on.

```json
{
  "companyId": "395014",
  "companyName": "Checkr",
  "companySlug": "checkr",
  "companyUrl": "https://wellfound.com/company/checkr",
  "companyLogoUrl": "https://photos.wellfound.com/startups/i/395014-2a2164ef6a8cd5954eb970228e62ce15-medium_jpg.jpg?buster=1692326450",
  "companySize": "501-1000",
  "companyStage": "Scale Stage",
  "companyOneLiner": "The only background check company using artificial intelligence and machine learning",
  "companyBadges": [
    "Actively Hiring",
    "B2B",
    "Top Investors",
    "YC Funded",
    "Valuation $1B+"
  ],
  "matchingJobs": 3,
  "jobTitles": [
    "Software Engineer",
    "Senior Software Engineer, Trust",
    "Senior Software Engineer, Data"
  ],
  "jobUrls": [
    "https://wellfound.com/jobs/4639821-software-engineer",
    "https://wellfound.com/jobs/4656937-senior-software-engineer-trust",
    "https://wellfound.com/jobs/4049834-senior-software-engineer-data"
  ],
  "jobLocations": ["Denver", "San Francisco"],
  "hasRemoteJobs": false,
  "latestJobPostedAt": "2026-08-31T20:06:26.000Z",
  "maxSalary": 218000,
  "salaryCurrency": "USD",
  "searches": ["software-engineer @ san-francisco"],
  "searchUrl": "https://wellfound.com/role/l/software-engineer/san-francisco",
  "scrapedAt": "2026-10-01T00:00:00.000Z"
}
```

- `matchingJobs` counts the matching jobs found in this run, not every job the company has open: Wellfound's listing pages show up to about 3 jobs per company per search, so a company found by several searches (roles or cities) can show more. `jobTitles` (unique) and `jobUrls` hold up to 5 of them.
- `jobLocations` are the matching jobs' locations; Wellfound's listing pages show no company headquarters or website, so neither is included. Open `companyUrl` for those.
- `maxSalary` is the highest `salaryMax` (or `salaryMin`) among matching jobs in `salaryCurrency`.
- `maxJobs` caps companies. Once it is reached, the actor finishes the current page (so counts include it) and stops. Companies are written at the end of the run.
- `onlyNew` works too: a company is returned when it has a matching job not returned before (state is kept apart from jobs mode).
- The **Companies** view in the dataset shows these fields as a table.

## How much does it cost to scrape Wellfound jobs?

Pay-per-event, only for jobs written to your dataset:

| Event | Price      |
| ----- | ---------- |
| Job   | **$0.002** |

In `companies` mode each company is one Job event ($0.002), however many jobs it has. That's **$2 per 1,000 jobs** (or companies). The default input (20 software engineer jobs in San Francisco) costs $0.04. All ~775 software engineer jobs in San Francisco cost about $1.55. If you set a **maximum cost per run**, the actor stops cleanly when it reaches it.

## Tips for scraping Wellfound startup jobs

- **Daily new jobs:** schedule the actor and filter on `postedAt`, or dedupe on `jobId` downstream. Send new jobs to Google Sheets, Slack or a webhook with Apify integrations.
- **Hiring leads:** run a role across several cities with `outputMode: "companies"` to get one row per hiring startup with size, stage and open-job count.
- **Salary benchmarks:** filter `salaryCurrency` and aggregate `salaryMin`/`salaryMax` by role, city or `companyStage`.
- **Find the right slug:** open the role or city on wellfound.com and copy it from the URL, or paste the URL into `startUrls`.

## How do I monitor Wellfound for new items?

Turn on `onlyNew` and run the actor on an [Apify schedule](https://docs.apify.com/platform/schedules) (e.g. daily; save the input as a task and schedule the task).

- The first run is a baseline and returns jobs as usual. Later runs return, and charge for, only jobs (by `jobId`) not returned before. Skipped jobs are never charged.
- `maxJobs` counts only new jobs; `maxPages` still limits how deep each search goes. Jobs skipped by filters are not remembered, so they can still be returned if you loosen the filters later.
- State lives in your account in the key-value store `wellfound-jobs-state`, one record per set of searches (roles × locations and start URLs). Changing them starts a new baseline. It remembers the latest 50,000 jobs.
- Add a Slack, email or webhook integration to the task to get new-job alerts.

## Wellfound jobs scraper FAQ

**Is this an official Wellfound API?** No. It reads the public job listing pages wellfound.com shows to logged-out visitors.

**Why are some jobs outside my role or city?** Wellfound's listing pages group jobs by company and include related roles and multi-location jobs. Filter on `role` or `locations` if you need exact matches.

**Why does a search fail with "no listing page"?** Wellfound redirects unknown role or location slugs to another page (or answers 404). The actor detects this instead of returning unrelated jobs, and the message says whether the role or the location is unknown. Check the slug on wellfound.com. Other searches in the same run still return their jobs; the run fails only when every search has an unknown slug.

**Do I need a proxy?** No. The proxy is off by default because Wellfound's Cloudflare often blocks Apify datacenter proxy IPs. If you turn it on and the proxy is blocked or unreachable, the actor switches to a direct connection for the rest of the run (and, if that is blocked too, tries one new proxy session).

**Why does a run end with "Wellfound blocked this request (Cloudflare)"?** Wellfound's Cloudflare protection answered with a block or challenge page on every route the actor may use (your proxy, a direct connection), including two retries after a pause of about 10 and 30 seconds (or as long as Wellfound's `Retry-After` asks). The actor does not rotate IPs or disguise itself as a browser, so it then stops sending requests. Jobs found before the block are kept. If the block came before any job, the run still finishes (it is not marked failed), returns no jobs and charges for none, and the status message says so. Blocks depend on the IP a run gets, so running again often works.

**Can I use it through the API or with AI agents?** Yes. Call it through the Apify API, the Apify MCP server or any Apify integration.

**Disclaimer:** This actor is not affiliated with, endorsed by or sponsored by Wellfound. Wellfound is a trademark of its owner. You are responsible for complying with Wellfound's terms and applicable laws when using the data.

## Related actors

- [Y Combinator Scraper](https://apify.com/cprussin/ycombinator-companies?fpr=to54nm): Y Combinator company directory by batch, industry and region, plus YC startup jobs.
- [Cutshort Jobs Scraper](https://apify.com/cprussin/cutshort-jobs?fpr=to54nm): India tech jobs from Cutshort with salary, experience and skills.
- [SEC Form D Scraper](https://apify.com/cprussin/sec-form-d-funding?fpr=to54nm): New startup funding rounds and private placements from SEC EDGAR Form D filings.
- [Product Hunt Scraper](https://apify.com/cprussin/product-hunt-launches?fpr=to54nm): Product Hunt launches, leaderboards, upvotes and makers.
