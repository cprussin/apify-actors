# Google Trends Scraper & API: Interest, Related Queries, Trending Now

**Google Trends Scraper** exports Google Trends data as clean JSON, CSV or Excel. Use it as a **Google Trends API**: there's no official one for most people (the alpha has a waitlist), so this actor reads the same data the trends.google.com website shows:

- ✅ **Interest over time** for any search term: minute, hourly, daily, weekly or monthly points from 2004 to now.
- ✅ **Interest by region**: countries, states/provinces, **US metro areas (DMA)** or cities.
- ✅ **Related queries**, both **Top** and **Rising** (including "Breakout"). **Related topics** too, when Google returns them (see FAQ).
- ✅ **Trending Now (trending searches)**: the searches trending in a country over the past 4 hours to 7 days, with search volume, % increase, start/end time, category and related queries.
- ✅ **Compare more than 5 keywords on one scale.** Google compares at most 5 terms per chart. The actor batches larger lists and repeats your first term in every batch as an anchor, then rescales all terms onto one 0–100 scale (`normalizedValue`).
- ✅ **Several countries in one run** (`geos`): the same terms and datasets for each location, each result tagged with its `geo`.
- ✅ **Paste Google Trends URLs** (`startUrls`): set up a chart on trends.google.com, copy the URL, and get the same terms, location, time range, category and search type, each result tagged with its `startUrl`.
- ✅ Filter by **location**, **timeframe** (presets or custom dates), **category** and **search type**: Web, News, Images, YouTube or Google Shopping.
- ✅ Handles Google's rate limits and flaky proxies: switches to a new proxy IP on every failed request (429, captcha, timeout, 5xx), falls back to direct requests when the proxy is down, and caps retry time.
- ✅ Pay only for results that contain data. Empty results are free.

## Start in one minute

Click **Start** with the prefilled input:

```json
{
  "searchTerms": ["coffee", "tea"],
  "datasets": ["interestOverTime", "interestByRegion", "relatedQueries"],
  "geo": "US",
  "timeframe": "today 12-m",
  "proxyConfiguration": {
    "useApifyProxy": true
  }
}
```

You get: 6 results (2 terms × 3 datasets) for "coffee" vs "tea" in the US over 12 months: interest over time, interest by state and related queries, each with its `rows`.

**Cost:** $0.006: 6 results × $0.001, plus the $0.00005 actor-start fee.

## Use with an AI assistant

Connect the [Apify MCP server](https://mcp.apify.com) to Claude, ChatGPT, Cursor or any MCP client (`https://mcp.apify.com?tools=cprussin/google-trends` loads only this actor), then paste:

```text
Use the Apify actor cprussin/google-trends to compare US search interest in "matcha" and "cold brew" over the past 5 years, and tell me which is growing faster and in which states each is most popular.
```

## Recipes

### Rising queries for content ideas

Top and rising related queries and topics in the UK over 3 months.

```json
{
  "searchTerms": ["air fryer"],
  "geo": "GB",
  "timeframe": "today 3-m",
  "datasets": ["relatedQueries", "relatedTopics"]
}
```

### Same term across countries

Interest over time for one term in three countries in one run: one result per country, each with its `geo`. Each country has its own 0–100 scale, like separate Google Trends charts.

```json
{
  "searchTerms": ["matcha"],
  "geos": ["US", "GB", "DE"],
  "timeframe": "today 5-y",
  "datasets": ["interestOverTime"]
}
```

### From Google Trends URLs (e.g. brands on YouTube)

Set up a comparison on trends.google.com and paste its URL. Each URL is its own comparison with its terms (`q`), location (`geo`), time range (`date`), category (`cat`) and search type (`gprop`). Parameters missing from the URL get the website's defaults: worldwide, past 12 months, all categories, web search. `datasets`, `regionResolution` and `language` still come from the input (a URL's `hl` wins over `language`).

```json
{
  "startUrls": [
    "https://trends.google.com/trends/explore?q=coffee,tea&geo=US&date=today%205-y",
    "https://trends.google.com/trends/explore?q=nike,adidas,puma&geo=US&gprop=youtube"
  ],
  "datasets": ["interestOverTime", "relatedQueries"]
}
```

`startUrls` replaces `searchTerms`, `geo`/`geos`, `timeframe`, `category` and `property`. URLs that compare terms across different locations or time ranges (e.g. `geo=US,GB`) aren't supported: use one URL per location. Trending now pages (`/trending`) aren't URLs for this field: use mode `trendingNow`.

### Where a term is popular, by metro area

Interest by US metro area (DMA).

```json
{
  "searchTerms": ["pickleball"],
  "geo": "US",
  "datasets": ["interestByRegion"],
  "regionResolution": "DMA"
}
```

### New trending searches

Schedule it hourly: after the first run you get (and pay for) only trending searches not returned before.

```json
{
  "mode": "trendingNow",
  "geo": "US",
  "trendingHours": "24",
  "maxTrendingSearches": 25,
  "onlyNew": true
}
```

## Who uses Google Trends data?

- **SEO and content teams**: find rising queries and topics to write about, and check a keyword's seasonality before investing in it.
- **Marketers and brand managers**: compare brand vs competitors over time and by region, and pick the regions or metros where to spend ad budget.
- **E-commerce and product teams**: spot rising product demand early with Google Shopping and YouTube search interest.
- **Investors, analysts and researchers**: use search interest as an alternative-data signal alongside sales, stock or survey data.
- **Newsrooms and social media teams**: monitor what's trending right now in any country.
- **Data scientists and AI agents**: feed Trends data into models, dashboards or LLM workflows via the Apify API or MCP server.

## How does the Google Trends scraper work?

1. Add search terms or paste Google Trends URLs (Explore mode), or pick **Trending now**.
2. Choose location, timeframe, category, search type and which datasets you want.
3. The actor calls Google Trends' own web endpoints (explore → widget data), the same way the website does, and returns one dataset item per **search term × dataset** (× location, with `geos`).
4. If a term has too little search volume for a dataset, you still get the item (with `hasData: false`, `rows: []`), and you're not charged for it.

## How do I choose Google Trends terms, regions and timeframes?

| Field                     | Description                                                                                                      | Example                                                        |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `mode`                    | `explore` (your search terms) or `trendingNow`                                                                   | `"explore"`                                                    |
| `searchTerms`             | Keywords. Any number; more than 5 are batched automatically, anchored on the first term                          | `["coffee", "tea", "matcha"]`                                  |
| `startUrls`               | Google Trends explore URLs; each is its own comparison (replaces terms, geo, timeframe, category, search type)   | `["https://trends.google.com/trends/explore?q=coffee&geo=US"]` |
| `datasets`                | Any of `interestOverTime`, `interestByRegion`, `relatedQueries`, `relatedTopics`                                 | `["interestOverTime"]`                                         |
| `geo`                     | Empty = worldwide, or country `US`, region `US-CA`, metro `US-NY-501`                                            | `"GB"`                                                         |
| `geos`                    | Several locations in one run (replaces `geo` when set; `"worldwide"` = worldwide). Trending now: one pass each   | `["US", "GB", "DE"]`                                           |
| `timeframe`               | `now 1-H`, `now 4-H`, `now 1-d`, `now 7-d`, `today 1-m`, `today 3-m`, `today 12-m`, `today 5-y`, `all`, `custom` | `"today 5-y"`                                                  |
| `startDate` / `endDate`   | Custom range, `YYYY-MM-DD` (or `YYYY-MM-DDTHH` for hourly data within 7 days)                                    | `"2024-01-01"`                                                 |
| `category`                | Google Trends category ID (0 = all; e.g. 7 Finance, 71 Food & Drink, 20 Sports)                                  | `71`                                                           |
| `property`                | `web`, `news`, `images`, `youtube`, `froogle` (Google Shopping)                                                  | `"youtube"`                                                    |
| `regionResolution`        | `auto`, `COUNTRY`, `REGION`, `DMA` (US metros), `CITY`                                                           | `"DMA"`                                                        |
| `includeLowVolumeRegions` | Also return regions without enough data                                                                          | `false`                                                        |
| `language`                | Interface language for names and labels                                                                          | `"en-US"`                                                      |
| `trendingHours`           | Trending now window: `4`, `24`, `48` or `168` hours                                                              | `"24"`                                                         |
| `maxTrendingSearches`     | Max trending searches to return                                                                                  | `50`                                                           |
| `trendingCategories`      | Trending now: only searches in any of these categories (empty = all)                                             | `["Sports"]`                                                   |
| `onlyNew`                 | Trending now monitoring: only searches not returned by an earlier run for the same country                       | `true`                                                         |
| `proxyConfiguration`      | Apify Proxy (on by default; Google rate-limits single IPs quickly)                                               | `{ "useApifyProxy": true }`                                    |

## What Google Trends data do you get?

Every Explore item has the same fields; `rows` depends on `dataset`.

```json
{
  "dataset": "interestOverTime",
  "term": "coffee",
  "geo": "US",
  "timeframe": "today 12-m",
  "category": 0,
  "property": "web",
  "resolution": null,
  "comparedWith": ["tea"],
  "anchorTerm": null,
  "hasData": true,
  "rowCount": 53,
  "rows": [
    {
      "date": "2025-09-28T00:00:00.000Z",
      "formattedTime": "Sep 28 – Oct 4, 2025",
      "value": 74,
      "normalizedValue": 74,
      "hasData": true,
      "isPartial": false
    }
  ],
  "exploreUrl": "https://trends.google.com/trends/explore?q=coffee%2Ctea&date=today+12-m&geo=US&hl=en-US",
  "startUrl": null
}
```

Row shapes per dataset:

- `interestOverTime`: `date` (ISO, UTC), `formattedTime`, `value` (0–100, relative to the highest point among the terms in the same request), `normalizedValue` (0–100 across **all** your terms; see below), `hasData`, `isPartial` (the latest, incomplete period).
- `interestByRegion`: `geoCode` (e.g. `US-CA`, DMA code `807`), `geoName`, `value` (0–100), `hasData`, `coordinates` (cities only).
- `relatedQueries`: `ranking` (`top` / `rising`), `rank`, `query`, `value`, `formattedValue` (e.g. `"100"`, `"+250%"`, `"Breakout"`), `isBreakout`, `link`.
- `relatedTopics`: same as related queries, with `topicId` (Knowledge Graph ID like `/m/02vqfm`), `title` and `topicType` instead of `query`.

Trending now items:

```json
{
  "dataset": "trendingNow",
  "term": "national coffee day",
  "geo": "US",
  "timeframe": "past 24 hours",
  "searchVolume": 100000,
  "increasePercent": 1000,
  "startedAt": "2026-09-28T23:00:00.000Z",
  "endedAt": null,
  "isActive": true,
  "categories": ["Food and Drink"],
  "relatedQueries": ["national coffee day deals", "free coffee today"],
  "newsArticleCount": 9,
  "exploreUrl": "https://trends.google.com/trends/explore?q=national+coffee+day&date=now+1-d&geo=US&hl=en-US"
}
```

`searchVolume` is Google's rounded lower bound (e.g. 100000 = "100K+").

### Comparing more than 5 terms

Google Trends scales every chart so that its highest point is 100, and it compares at most 5 terms at a time. With 6+ terms the actor sends batches of 5 that all include your **first** term (the anchor). It rescales each batch by the anchor's total interest in it, so `normalizedValue` puts every term on one 0–100 scale. `value` stays exactly what Google returned for that batch.

The anchor works best when it's reasonably popular throughout the timeframe. If the anchor has zero interest in a batch, that batch's `normalizedValue` is `null`, and the run log says so. Rescaling rounds Google's integer values, so very small terms lose precision, just as they do on the website.

## How much does it cost to scrape Google Trends?

Pay-per-event, only for results with data:

| Event                                                         | Price      |
| ------------------------------------------------------------- | ---------- |
| Trend result (one term × dataset, or one trending-now search) | **$0.001** |

That's **$1 per 1,000 results**. One result holds a whole time series, region table or related list (up to 50 rows), not one row. The default input (2 terms × 3 datasets) costs $0.006. Results without data are free. If you set a **maximum cost per run**, the actor stops cleanly when it reaches it.

## Tips for scraping Google Trends

- **Keyword research:** set `datasets: ["relatedQueries"]` and look at rows with `ranking: "rising"`. `isBreakout` marks queries that grew more than 5000%.
- **Seasonality:** use `timeframe: "today 5-y"` for weekly data, or `all` for monthly data since 2004.
- **Daily data for a long period:** Google returns daily points for ranges up to ~9 months. Use custom `startDate`/`endDate` windows.
- **Monitoring:** schedule Trending now every few hours with `onlyNew: true` (see below) and send new items to Slack, Google Sheets or a webhook with Apify integrations.
- **Topics vs search terms:** Google Trends compares exact search terms here. Related topics give you Knowledge Graph IDs (`topicId`) if you need entity-level data.

## How do I monitor Google Trends for new items?

Use mode `trendingNow`, turn on `onlyNew` and run the actor on an [Apify schedule](https://docs.apify.com/platform/schedules) (e.g. every few hours; save the input as a task and schedule the task).

- The first run is a baseline and returns trending searches as usual. Later runs return, and charge for, only searches (by term) not returned before. Skipped searches are never charged. `maxTrendingSearches` counts only new ones.
- `onlyNew` is ignored in Explore mode: its results are time series and rankings that change every run, not new items. Schedule Explore runs and compare them instead.
- State lives in your account in the key-value store `google-trends-state`, one record per country. It remembers the latest 50,000 searches.
- Add a Slack, email or webhook integration to the task to get alerts.

## How do I filter trending searches by category?

Set `trendingCategories`, like the category filter on trends.google.com/trending: you get only searches Google tags with any of the chosen categories (e.g. Sports, Technology, Business and Finance). Each item lists its `categories`, and a search can have several. `maxTrendingSearches` counts matching searches only, and you pay only for those. Works with `onlyNew`, e.g. for new Sports trends only.

```json
{
  "mode": "trendingNow",
  "geo": "US",
  "trendingCategories": ["Sports", "Technology"],
  "maxTrendingSearches": 25
}
```

Categories: Autos and Vehicles, Beauty and Fashion, Business and Finance, Climate, Entertainment, Food and Drink, Games, Health, Hobbies and Leisure, Jobs and Education, Law and Government, Other, Pets and Animals, Politics, Science, Shopping, Sports, Technology, Travel and Transportation.

## Google Trends scraper FAQ

**Is this the official Google Trends API?** No. It reads the public data that the trends.google.com website loads. Values are identical to what you see in the browser for the same settings.

**Why do values differ between runs?** Google Trends computes values from a sample of searches, so numbers can shift slightly between requests, especially for low-volume terms and short timeframes. Values are always relative (0–100), never absolute search counts.

**Do I need a proxy?** Google rate-limits Trends heavily per IP (often after a dozen or so requests). Apify Proxy is enabled by default, and the actor switches IP automatically when it's throttled. Large runs take longer when Google throttles, but they keep going.

**Why are some rising queries unrelated to my term?** Rising queries are what Google returns: the terms whose share grew the most among searches containing your term. For broad terms and long timeframes these can be noisy.

**Why are related topics empty?** As of September 2026, Google Trends' endpoint returns an empty related-topics list for the requests we tested, so `relatedTopics` is off by default. If you enable it, empty results come back with `hasData: false` and are **not charged**. They fill in automatically if Google serves the data again.

**Can I use it through the API or with AI agents?** Yes. Call it through the Apify API, the Apify MCP server or any Apify integration. Pricing is per event only, so agent payments work too.

**Disclaimer:** This actor is not affiliated with, endorsed by or sponsored by Google. Google Trends is a trademark of Google LLC. You are responsible for complying with Google's terms when using the data.

## Related actors

- [Google Ads Transparency Scraper](https://apify.com/cprussin/google-ads-transparency?fpr=to54nm): Competitor ads from the Google Ads Transparency Center by advertiser or domain.
- [App Store & Google Play Scraper](https://apify.com/cprussin/app-store-apps?fpr=to54nm): App Store keyword ranks, App Store and Google Play top charts and app details.
- [YouTube Transcript Scraper](https://apify.com/cprussin/youtube-transcripts?fpr=to54nm): YouTube transcripts as text, segments, SRT or VTT, for AI and RAG.
