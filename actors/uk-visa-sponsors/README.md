# UK Visa Sponsors: Home Office Licensed Sponsor Register API

**UK Visa Sponsors** exports the UK Home Office **Register of licensed sponsors: workers**, the official list of every organisation allowed to sponsor Skilled Worker and other work visas, as clean JSON, CSV or Excel. It reads the register CSV that the Home Office republishes on GOV.UK every working day, under the **Open Government Licence v3.0**. No login, no API key, no browser, no proxy.

- ✅ **Search the whole register** (~128,000 organisations): filter by name, town/city, county, visa route and rating.
- ✅ **One record per organisation**, with every route and licence (Worker or Temporary Worker) and its rating: A, B, A (Premium), A (SME+), UK Expansion Worker: Provisional.
- ✅ **Daily change feed**: newly licensed sponsors, sponsors removed from the register (licence revoked, surrendered or expired) and **A→B downgrades**.
- ✅ **Always current**: each run finds today's CSV on GOV.UK, so you never chase a changing download link.

## Start in one minute

Click **Start** with the prefilled input:

```json
{
  "mode": "search",
  "towns": ["Cambridge"],
  "routes": ["Skilled Worker"],
  "maxItems": 50
}
```

You get: 50 Skilled Worker sponsors in Cambridge with `organisationName`, `townCity`, `routes`, `ratings`, `licences` and `registerDate`.

**Cost:** $0.05: 50 sponsors × $0.001, plus the $0.00005 actor-start fee.

## Use with an AI assistant

Connect the [Apify MCP server](https://mcp.apify.com) to Claude, ChatGPT, Cursor or any MCP client (`https://mcp.apify.com?tools=cprussin/uk-visa-sponsors` loads only this actor), then paste:

```text
Use the Apify actor cprussin/uk-visa-sponsors to list B-rated Skilled Worker sponsors in London, with their routes and ratings.
```

## Recipes

### Daily feed of new, removed and downgraded sponsors (scheduled task)

Schedule this daily. The first run saves a baseline; every later run outputs only what changed since the previous run.

```json
{
  "mode": "changes",
  "changeTypes": ["added", "removed", "ratingChanged"],
  "maxItems": 5000
}
```

### Watch your clients' licences in one city

```json
{
  "mode": "changes",
  "towns": ["Manchester"],
  "changeTypes": ["removed", "ratingChanged"]
}
```

### All B-rated sponsors

```json
{
  "mode": "search",
  "ratings": ["B"],
  "maxItems": 1000
}
```

### Check whether a company can sponsor a visa

```json
{
  "mode": "search",
  "organisationName": "google uk"
}
```

## Who uses UK visa sponsor data?

- **Job seekers and job boards** who need employers that can sponsor a Skilled Worker visa.
- **Immigration lawyers and HR teams** who must know at once when a client's licence is downgraded to B or removed.
- **Recruiters and sales teams** who want newly licensed sponsors as leads.
- **Researchers and journalists** tracking revocations by sector and town.

## Input

| Field              | Description                                                             | Example              |
| ------------------ | ----------------------------------------------------------------------- | -------------------- |
| `mode`             | `search` (today's register) or `changes` (since the last Changes run)   | `"changes"`          |
| `organisationName` | Words that must all appear in the name                                  | `"care home"`        |
| `towns`            | Exact towns/cities (case-insensitive)                                   | `["London"]`         |
| `counties`         | Exact counties (most sponsors leave it blank)                           | `["Surrey"]`         |
| `routes`           | Route names or parts of them                                            | `["Skilled Worker"]` |
| `ratings`          | `A`, `B`, `A (Premium)`, `A (SME+)`, `UK Expansion Worker: Provisional` | `["B"]`              |
| `changeTypes`      | Changes mode: `added`, `removed`, `ratingChanged`, `routesChanged`      | `["removed"]`        |
| `maxItems`         | Max records (default 1,000)                                             | `5000`               |

## What data do you get for each sponsor?

```json
{
  "changeType": "ratingChanged",
  "organisationName": "NETLIGHT CONSULTING LIMITED",
  "townCity": "SLOUGH",
  "county": "BERKSHIRE",
  "routes": [
    "Skilled Worker",
    "Global Business Mobility: Senior or Specialist Worker"
  ],
  "ratings": ["A", "B"],
  "workerRating": "A / B",
  "temporaryWorkerRating": null,
  "licences": [
    { "licenceType": "Worker", "rating": "A", "route": "Skilled Worker" },
    {
      "licenceType": "Worker",
      "rating": "B",
      "route": "Global Business Mobility: Senior or Specialist Worker"
    }
  ],
  "changes": [
    "Global Business Mobility: Senior or Specialist Worker (Worker): A → B"
  ],
  "downgraded": true,
  "previousRoutes": [
    "Skilled Worker",
    "Global Business Mobility: Senior or Specialist Worker"
  ],
  "previousRatings": ["A"],
  "previousRegisterDate": "2026-11-01",
  "registerDate": "2026-11-02",
  "sourceUrl": "https://assets.publishing.service.gov.uk/media/6ae84bbe713f8880fe54624f/SP_-_Worker_and_Temporary_Worker_Web_Register_-_2026-11-02.csv",
  "scrapedAt": "2026-11-02T12:00:00.000Z"
}
```

In Search mode `changeType`, `downgraded` and the `previous*` fields are `null`. Removed sponsors keep their name and town, with empty `routes` and their last routes in `previousRoutes`.

## How much does it cost to get UK visa sponsor data?

Pay per event:

- **$0.001 per sponsor record** in Search mode ($1 per 1,000).
- **$0.005 per change** in Changes mode ($5 per 1,000). A typical day has tens to a few hundred changes.
- $0.00005 per run start. Platform compute is included.
- The baseline run of Changes mode and days without a new register output nothing and cost nothing beyond the start fee.

## FAQ

**Is this legal?** Yes. The register is published by the Home Office on GOV.UK under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/), which allows reuse with attribution: "Contains public sector information licensed under the Open Government Licence v3.0." The actor downloads one CSV per run and identifies itself.

**How fresh is it?** The Home Office republishes the register most working days. Each run reads the current file; `registerDate` is its date.

**How does Changes mode know what changed?** It keeps the last register it saw in a named key-value store in your Apify account (`uk-visa-sponsors-state`), one per filter set, and compares today's file against it. The snapshot only advances when every change was output, so raise `maxItems` or the max charge if a run stops early.

**Why might a renamed or moved sponsor show as removed and added?** The register has no sponsor ID, so organisations are matched on name, town and county.

**What does a B rating mean?** The sponsor has been downgraded and put on an action plan; it cannot assign new certificates of sponsorship until it is upgraded back to A.

## Related actors

- [Wellfound Jobs](https://apify.com/cprussin/wellfound-jobs?fpr=to54nm): startup jobs with salary and equity ranges.
- [New Business Registrations](https://apify.com/cprussin/new-business-registrations?fpr=to54nm): newly registered US LLCs and corporations from official state registries.
