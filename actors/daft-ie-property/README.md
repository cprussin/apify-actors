# Daft.ie Property Scraper: Ireland Sale & Rent Listings

**Daft.ie Property Scraper** exports property listings from Daft.ie, Ireland's largest property site, as clean JSON, CSV or Excel. It reads the same public search and listing pages the site shows, with no login and no API key:

- ✅ **For sale and to rent**, by county, city, town or Dublin district, or the whole of Ireland.
- ✅ **Filters**: price range and bedrooms, or paste any Daft.ie search URL with its own filters.
- ✅ **Price** as a number in euro (plus the original text and the rent period), bedrooms, bathrooms, property type, floor area.
- ✅ **BER** energy rating and EPI.
- ✅ **Location**: address, county, Eircode, latitude and longitude.
- ✅ **Agency contacts**: agency, agent name, phone and PSRA licence. Private sellers' names and phone numbers are never output.
- ✅ **Listing details (optional)**: full description, features, first-published date, views and all photos.
- ✅ Deduplicated across pages and searches; fast plain HTTP requests, no browser. Pay only for listings written to your dataset.

## Start in one minute

Click **Start** with the prefilled input:

```json
{
  "areas": ["dublin"],
  "maxItems": 20,
  "proxyConfiguration": {
    "useApifyProxy": true
  }
}
```

You get: 20 Dublin properties for sale with `price`, `bedrooms`, `bathrooms`, `propertyType`, `floorArea`, `berRating`, `address`, `agency` and `url`.

**Cost:** $0.05: 20 listings × $0.0025, plus the $0.00005 actor-start fee.

## Use with an AI assistant

Connect the [Apify MCP server](https://mcp.apify.com) to Claude, ChatGPT, Cursor or any MCP client (`https://mcp.apify.com?tools=cprussin/daft-ie-property` loads only this actor), then paste:

```text
Use the Apify actor cprussin/daft-ie-property to find 50 two-bedroom rentals in Cork under €2,000 a month, and list price, address, BER and agency.
```

## Recipes

### Rentals under a budget

Two-bed-plus rentals in Cork up to €2,000 a month.

```json
{
  "areas": ["cork"],
  "searchType": "rent",
  "maxPrice": 2000,
  "minBeds": 2,
  "maxItems": 100
}
```

### Houses for sale with full details

Galway homes between €300k and €500k, with descriptions and all photos.

```json
{
  "areas": ["galway"],
  "minPrice": 300000,
  "maxPrice": 500000,
  "includeDetails": true,
  "maxItems": 50
}
```

### Estate agent lead list

Every listing in a county, for agency names, phones and PSRA licences.

```json
{
  "areas": ["kildare"],
  "maxItems": 1000
}
```

## Who uses Daft.ie data?

- **Investors and buyers**: track asking prices, price per m² and BER across areas.
- **Estate agents and mortgage brokers**: monitor new listings and competitor agencies.
- **Lettings and relocation**: compare rents by area and property type.
- **Analysts and journalists**: study Ireland's housing supply and rents.
- **AI agents**: give an LLM live Irish property listings through the Apify API or MCP server.

## How does the Daft.ie scraper work?

1. It checks daft.ie/robots.txt and only fetches allowed URLs (never `/api`, `sort_by`, `offset` or `from_search` pages).
2. It loads the search page, e.g. `daft.ie/property-for-sale/dublin`, and reads the listing data embedded in it (20 per page).
3. It follows `?page=2`, `?page=3`, ... until `maxItems` listings.
4. With **Include listing details** on, it also opens each listing page.

## How do I choose which properties to scrape?

| Field                   | Description                                         | Example                                                 |
| ----------------------- | --------------------------------------------------- | ------------------------------------------------------- |
| `areas`                 | Daft.ie area slugs                                  | `["dublin", "cork-city"]`                               |
| `searchType`            | `sale` or `rent`                                    | `"rent"`                                                |
| `startUrls`             | Daft.ie search or listing pages                     | `["https://www.daft.ie/property-for-rent/cork/houses"]` |
| `minPrice` / `maxPrice` | Price (sale) or monthly rent (rent) range in euro   | `300000` / `500000`                                     |
| `minBeds` / `maxBeds`   | Bedroom range                                       | `2` / `4`                                               |
| `maxItems`              | Max listings in total                               | `500`                                                   |
| `includeDetails`        | Open each listing page for description and features | `true`                                                  |
| `proxyConfiguration`    | Apify Proxy (on by default; datacenter is enough)   | `{ "useApifyProxy": true }`                             |

- **Area slugs** are what you see in Daft.ie URLs: `daft.ie/property-for-sale/`**`shankill-dublin`**.

## What data do you get for each property?

```json
{
  "id": "6678479",
  "title": "The Old Station Master's House, Dublin Road, Shankill, Dublin 18, D18 Y6Y8",
  "url": "https://www.daft.ie/for-sale/the-old-station-masters-house-dublin-road-shankill-dublin-18/6678479",
  "searchType": "sale",
  "price": 1475000,
  "priceText": "€1,475,000",
  "pricePeriod": null,
  "currency": "EUR",
  "bedrooms": 6,
  "bathrooms": 5,
  "propertyType": "Detached",
  "floorArea": 433,
  "floorAreaUnit": "m2",
  "berRating": "SI_666",
  "berEpi": "143.66 kWh/m2/yr",
  "address": "The Old Station Master's House, Dublin Road, Shankill, Dublin 18",
  "county": "Dublin",
  "eircode": "D18 Y6Y8",
  "latitude": 53.233707,
  "longitude": -6.124625,
  "sellerType": "BRANDED_AGENT",
  "agency": "Lisney Sotheby's International Realty (Dalkey)",
  "agentName": "Rory Kirwan",
  "agentPhone": "01 285 1005",
  "agentLicence": "001848",
  "facilities": ["Parking"],
  "publishedAt": "2026-10-29T11:53:41.874Z",
  "imageUrl": "https://media.daft.ie/eyJidWNrZXQiOi...",
  "imageCount": 32,
  "searchUrl": "https://www.daft.ie/property-for-sale/dublin",
  "scrapedAt": "2026-10-29T15:00:00.000Z"
}
```

With **Include listing details** you also get `description`, `features`, `firstPublishedAt`, `views` and `images`.

## How much does it cost to scrape Daft.ie?

Pay per event:

- **$0.0025 per listing** ($2.50 per 1,000).
- **$0.0015 per listing with details** ($1.50 per 1,000 extra), only when **Include listing details** is on or for listing URLs.
- $0.00005 per run start. Platform compute is included.

## FAQ

**Why are some agent fields empty?** Private sellers' names and phone numbers are never output; contact them through Daft.ie.

**What does BER SI_666 mean?** The property is exempt from BER (e.g. a protected structure).

**Is it legal?** The actor reads public listing pages that robots.txt allows, without login, and outputs agency contacts only. Check Daft.ie's terms for your use case.

## Related actors

- [Google Trends](https://apify.com/cprussin/google-trends?fpr=to54nm): search interest over time, e.g. for areas or property types.
- [New Business Registrations](https://apify.com/cprussin/new-business-registrations?fpr=to54nm): newly registered companies for lead lists.
