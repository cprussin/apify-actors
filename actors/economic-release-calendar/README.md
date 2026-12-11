# Economic Release Calendar: Official US, UK, Canada, Australia & Euro Area Release Dates API

**Economic Release Calendar** gives you the date and time of every scheduled macro release (CPI, jobs report, GDP, retail sales, PPI, FOMC rate decisions, euro area HICP flash...) for the **United States, United Kingdom, Canada, Australia and the euro area**, read only from **official sources**: the OMB Principal Federal Economic Indicators schedule, the Census Bureau, BEA, the Federal Reserve, the ONS, Statistics Canada, the ABS and the Eurostat release calendar. One normalized row per release, with timezone-aware times, a change-alert mode and an ICS calendar file. No login, no API key, no browser, no proxy.

- ✅ **Official dates only**: no Investing.com or ForexFactory scraping, no Cloudflare, no terms-of-service risk.
- ✅ **Normalized rows**: `country`, `agency`, `releaseName`, `indicator` key (`cpi`, `employment-situation`, `gdp`, `retail-sales`, `fomc-decision`...), `referencePeriod` (`2026-10`, `2026-Q3`), `scheduledAt` with UTC offset, `scheduledAtUtc`, `sourceUrl`.
- ✅ **Honest times**: every row says where its time comes from (`published`, `omb-default` or `agency-standard`).
- ✅ **Change alerts**: `changes` mode outputs only releases added, removed, rescheduled or cancelled since the last run.
- ✅ **ICS export**: subscribe-ready `calendar.ics` for Google Calendar, Outlook or Apple Calendar.
- ✅ **Filters**: countries, agencies, indicators, date window.

## Start in one minute

Click **Start** with the prefilled input:

```json
{
  "mode": "calendar",
  "maxItems": 100
}
```

You get: every headline release in the next 30 days (about 65 rows, 16 of them euro area), sorted by time, with `scheduledAt`, `indicator`, `referencePeriod` and `sourceUrl`.

**Cost:** about $0.195: 65 releases × $0.003, plus the $0.00005 actor-start fee.

## Use with an AI assistant

Connect the [Apify MCP server](https://mcp.apify.com) to Claude, ChatGPT, Cursor or any MCP client (`https://mcp.apify.com?tools=cprussin/economic-release-calendar` loads only this actor), then paste:

```text
Use the Apify actor cprussin/economic-release-calendar to list the US CPI, jobs report and FOMC decision dates for the next 60 days, with release times in UTC.
```

## Recipes

### US market-moving releases this month

```json
{
  "countries": ["US"],
  "indicators": [
    "cpi",
    "ppi",
    "employment-situation",
    "gdp",
    "retail-sales",
    "personal-income",
    "fomc-decision"
  ]
}
```

### CPI in all four countries for the next year, as an ICS file

```json
{
  "indicators": ["cpi"],
  "dateTo": "2027-11-30",
  "outputFormat": "datasetAndIcs"
}
```

### Daily change alerts (scheduled task)

Schedule this daily. The first run saves a baseline; later runs output only releases that were added, removed, rescheduled or cancelled.

```json
{
  "mode": "changes",
  "stateKey": "all-headline",
  "dateTo": "2027-03-31"
}
```

### Euro area (Eurostat) release dates

A euro area economic calendar from the Eurostat release calendar: flash and final HICP inflation, GDP, unemployment, industrial production, retail trade and the other euro indicators, with Eurostat dataset codes.

```json
{
  "countries": ["EA"],
  "dateTo": "2027-03-31"
}
```

Add `"includeOtherReleases": true` and `"EU"` to `countries` for the rest of the Eurostat release calendar (about 50 smaller releases a month, as `country: "EU"` rows).

### Every UK and Australian statistical release, not just headline indicators

```json
{
  "countries": ["GB", "AU"],
  "includeOtherReleases": true,
  "maxItems": 2000
}
```

## Who uses an economic release calendar?

- **Traders and quant funds**: block out or trade around CPI, jobs, GDP and FOMC releases.
- **Fintech and news apps**: show an always-current macro calendar without scraping Investing.com.
- **Analysts and economists**: plan research and publications around official release dates.
- **Ops teams**: get alerts when an agency reschedules or cancels a release.

## Input

| Field                  | Description                                                                     | Example           |
| ---------------------- | ------------------------------------------------------------------------------- | ----------------- |
| `mode`                 | `calendar` (one row per release) or `changes` (diff against the last run)       | `"calendar"`      |
| `countries`            | `US`, `GB`, `CA`, `AU`, `EA` (euro area), `EU` (empty: all)                     | `["US", "EA"]`    |
| `agencies`             | `BLS`, `CENSUS`, `BEA`, `FED`, `ONS`, `STATCAN`, `ABS`, `EUROSTAT` (empty: all) | `["BLS"]`         |
| `indicators`           | Normalized keys (empty: every recognized headline indicator)                    | `["cpi", "gdp"]`  |
| `includeOtherReleases` | Also output releases without an indicator key (smaller statistical releases)    | `true`            |
| `dateFrom`             | First release date (default today)                                              | `"2026-11-06"`    |
| `dateTo`               | Last release date, inclusive (default `dateFrom` + 30 days, at most 400 days)   | `"2026-12-31"`    |
| `outputFormat`         | `dataset` or `datasetAndIcs` (also saves `calendar.ics` in the key-value store) | `"datasetAndIcs"` |
| `stateKey`             | `changes` mode: name of the saved snapshot (one per schedule or filter set)     | `"all-headline"`  |
| `maxItems`             | Max rows (default 1,000)                                                        | `500`             |

Indicator keys: US `cpi`, `ppi`, `employment-situation`, `real-earnings`, `eci`, `productivity-costs`, `import-export-prices`, `gdp`, `personal-income`, `corporate-profits`, `trade`, `international-transactions`, `retail-sales`, `housing-starts`, `new-home-sales`, `construction-spending`, `durable-goods`, `factory-orders`, `business-inventories`, `wholesale-trade`, `industrial-production`, `consumer-credit`, `fomc-decision` and more; UK `cpi`, `ppi`, `labour-market`, `gdp`, `gdp-monthly`, `retail-sales`, `trade`, `public-finances`...; Canada `cpi`, `labour-force-survey`, `gdp`, `gdp-monthly`, `retail-sales`, `trade`...; Australia `cpi`, `labour-force`, `gdp`, `wage-price-index`, `trade`, `building-approvals`...; euro area `hicp-flash`, `hicp`, `unemployment`, `gdp-flash`, `gdp`, `industrial-production`, `retail-sales`, `ppi`, `import-prices`, `building-permits`, `services-production`, `construction-output`, `international-trade`, `job-vacancies`, `labour-cost-index`, `interest-rates-3m`, `govt-bond-yields`. The full list is in the input form.

## What data do you get for each release?

```json
{
  "type": "release",
  "eventId": "us:cpi:2026-10",
  "country": "US",
  "agency": "BLS",
  "agencyName": "Bureau of Labor Statistics",
  "releaseName": "Consumer Price Index",
  "indicator": "cpi",
  "referencePeriod": "2026-10",
  "scheduledDate": "2026-11-10",
  "scheduledTime": "08:30",
  "timezone": "America/New_York",
  "scheduledAt": "2026-11-10T08:30:00-05:00",
  "scheduledAtUtc": "2026-11-10T13:30:00.000Z",
  "timeSource": "omb-default",
  "status": "confirmed",
  "source": "omb",
  "sourceUrl": "https://www.whitehouse.gov/wp-content/uploads/2025/09/pfei_schedule_release_dates_cy2026.pdf",
  "fetchedAt": "2026-11-06T13:13:26.040Z"
}
```

In `changes` mode each row also has `changeType` (`added`, `removed`, `rescheduled`, `status-changed`), `previousScheduledAt` and `previousStatus`. `eventId` does not contain the date, so a moved release is reported as `rescheduled`, not as removed + added.

Eurostat rows also carry `sourceName` (`"Source: Eurostat"`, the attribution Eurostat's reuse notice asks for), `sourceRecordId` (the release-calendar record ID) and `datasetCodes` (the Eurostat datasets the release updates, e.g. `prc_hicp_manr`):

```json
{
  "eventId": "ea:hicp-flash:2026-11",
  "country": "EA",
  "agency": "EUROSTAT",
  "releaseName": "Flash estimate inflation euro area",
  "indicator": "hicp-flash",
  "referencePeriod": "2026-11",
  "scheduledAt": "2026-12-01T11:00:00+01:00",
  "scheduledAtUtc": "2026-12-01T10:00:00.000Z",
  "timeSource": "agency-standard",
  "sourceUrl": "https://ec.europa.eu/eurostat/news/release-calendar#event-title-22494589",
  "sourceName": "Source: Eurostat",
  "sourceRecordId": "22494589",
  "datasetCodes": ["prc_hicp_fp", "prc_hicp_manr", "prc_hicp_mmor"]
}
```

### Sources and times

| Agency                  | Source                                                          | Time                                         |
| ----------------------- | --------------------------------------------------------------- | -------------------------------------------- |
| BLS (CPI, jobs, PPI...) | OMB Principal Federal Economic Indicators schedule (annual PDF) | 8:30 a.m. ET PFEI default (`omb-default`)    |
| Census Bureau           | Census economic indicator calendar; OMB schedule fills gaps     | Published (OMB rows: agency standard time)   |
| BEA                     | BEA release schedule; OMB schedule fills gaps                   | Published (OMB rows: 8:30 a.m. ET)           |
| Federal Reserve         | FOMC meeting calendar; G.17 and G.19 from the OMB schedule      | 2:00 p.m. ET statement; 9:15 a.m.; 3:00 p.m. |
| ONS (UK)                | ONS release calendar API                                        | Published                                    |
| Statistics Canada       | The Daily release schedule (next two weeks)                     | 8:30 a.m. ET (The Daily)                     |
| ABS (Australia)         | ABS future releases                                             | Published                                    |
| Eurostat (euro area/EU) | Eurostat release calendar (euro indicators; others on request)  | 11:00 Luxembourg time (`agency-standard`)    |

**Eurostat times:** the Eurostat feed labels every release `11:00Z`, but Eurostat publishes at 11:00 Luxembourg time (CET/CEST). The actor reads the time as `Europe/Luxembourg`, so `scheduledAtUtc` is 10:00 UTC in winter and 09:00 UTC in summer.

## Limitations

- **BLS reschedules can be missed.** bls.gov is not read (its robots.txt is not reachable from datacenter IPs and api.bls.gov disallows all crawling), so BLS dates come only from the annual OMB schedule. If BLS moves a release (for example during a government shutdown), this actor shows the original OMB date until OMB, Census or BEA publish the change.
- **No consensus forecasts and no actual values.** This is a schedule of official release times, not a market calendar with "forecast / previous / actual" columns.
- Statistics Canada publishes two weeks ahead; ABS about six months; the OMB schedule covers the current and next year; Eurostat about a year.
- **No ECB rate decisions.** The ECB website sits behind a bot-management service, so it is not read. Euro area interest-rate rows are Eurostat's monthly 3-month interest rate and government bond yield releases, not ECB monetary policy meetings.
- **Euro indicators are `EA` rows.** Eurostat publishes most euro indicators for both the euro area and the EU; they are listed once, as `country: "EA"`. `EU` rows are the other Eurostat releases (with `includeOtherReleases`).

## How much does it cost to get an economic release calendar?

Pay per event:

- **$0.003 per release row** ($3 per 1,000).
- **$0.01 per change alert** in `changes` mode. A day without changes costs nothing but the start fee.
- $0.00005 per run start. Platform compute is included.

A month of headline releases in all four countries and the euro area is about 65 rows (~$0.20); with every smaller statistical release (about 50 of them from Eurostat), about 200 rows (~$0.60).

## FAQ

**Is this legal?** Yes. US federal schedules are public domain (the Federal Reserve states its website information "is in the public domain"), ONS data is under the Open Government Licence v3, Statistics Canada under the Statistics Canada Open Licence, and ABS under CC BY 4.0. Eurostat authorises reuse "for commercial or non-commercial purposes ... provided the source is acknowledged" (its editorial content is CC BY 4.0), so every Eurostat row says `"sourceName": "Source: Eurostat"`: keep that attribution when you republish the dates. Source: Eurostat. On every run the actor reads each host's `robots.txt` with its own non-browser user agent and skips any source whose rules disallow the page it needs, or whose `robots.txt` cannot be verified. It makes a handful of requests per run, one at a time per host, honouring `Crawl-delay`.

**Why does a BLS row say `omb-default`?** The OMB schedule gives the date only; principal federal economic indicators are released at 8:30 a.m. ET, which is what BLS uses for CPI, the jobs report and PPI.

**What timezone are times in?** `scheduledAt` is in the agency's local time with its UTC offset (e.g. `-05:00`), `scheduledAtUtc` is the same instant in UTC, and `timezone` names the IANA zone. Daylight-saving changes are handled.

**How do change alerts work?** In `changes` mode the actor stores the calendar in a named key-value store under `stateKey` and compares the next run with it. A source that fails or is skipped is never reported as "removed", and releases that only entered the window are not reported as "added".

**Does it include Eurostat or the ECB?** Eurostat yes: the euro area economic calendar comes from the Eurostat release calendar (select `EA` or the `EUROSTAT` agency). ECB rate decisions no (see Limitations).

## Related actors

- [SEC Form D Funding](https://apify.com/cprussin/sec-form-d-funding?fpr=to54nm): private fundraising filings from the SEC, daily.
- [Federal Recompete Radar](https://apify.com/cprussin/federal-recompete-radar?fpr=to54nm): expiring US federal contracts from official data.
- [Google Trends](https://apify.com/cprussin/google-trends?fpr=to54nm): search interest over time and by region.
