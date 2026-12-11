# TradeIndia Scraper: B2B Suppliers, Products & Prices

**TradeIndia Scraper** exports Indian B2B suppliers and their products from [TradeIndia](https://www.tradeindia.com) category pages as clean JSON, CSV or Excel. Give it product keywords; it finds the matching TradeIndia categories and returns one row per listing. No login, no API key:

- ✅ **Products**: name, title, description, price in INR, price unit, minimum order quantity, specifications and trade information (payment terms, supply ability, delivery time, export markets).
- ✅ **Suppliers**: company name, TradeIndia profile, city, state, country, **year established**, business type (manufacturer, exporter, trader, supplier, distributor).
- ✅ **Seller flags**: TI verified, trust stamp, premium seller, paid member, years on TradeIndia.
- ✅ **Keyword → categories**: matches your keywords against TradeIndia's full category list (its sitemaps), exact category first.
- ✅ Respects TradeIndia's robots.txt and identifies itself honestly. Plain HTTP requests, no browser.

## Start in one minute

Click **Start** with the prefilled input:

```json
{
  "keywords": ["basmati rice"],
  "maxItems": 20,
  "proxyConfiguration": {
    "useApifyProxy": true
  }
}
```

You get: 20 basmati rice listings with `productName`, `price`, `priceUnit`, `companyName`, `city`, `state`, `establishedYear` and `productUrl`.

**Cost:** $0.06: 20 listings × $0.003, plus the $0.00005 actor-start fee.

## Use with an AI assistant

Connect the [Apify MCP server](https://mcp.apify.com) to Claude, ChatGPT, Cursor or any MCP client (`https://mcp.apify.com?tools=cprussin/tradeindia-suppliers` loads only this actor), then paste:

```text
Use the Apify actor cprussin/tradeindia-suppliers to find LED light manufacturers on TradeIndia, and list company, city, year established and price for 30 listings.
```

## Recipes

### Supplier shortlist across related categories

```json
{
  "keywords": ["led light"],
  "categoriesPerKeyword": 5,
  "maxItems": 100
}
```

### Price check for several products

```json
{
  "keywords": ["basmati rice", "turmeric powder", "cumin seeds"],
  "maxItems": 60
}
```

### Specific category pages

```json
{
  "startUrls": ["https://www.tradeindia.com/manufacturers/ss-pipes.html"],
  "maxItems": 28
}
```

## Who uses TradeIndia data?

- **Importers and procurement teams**: shortlist Indian manufacturers and compare indicative prices and minimum orders.
- **B2B sales**: build lead lists of Indian SMB manufacturers and exporters by product, city and age.
- **Market researchers**: track price levels and supplier counts per product category.

## How does it work?

1. Keywords are matched against TradeIndia's category sitemaps (`sitemap_manufacturers_index.xml`, ~100k categories).
2. For each matched category the actor opens `tradeindia.com/manufacturers/<category>.html` and reads the listing data embedded in the page (Next.js `__NEXT_DATA__`).
3. Each category page has up to ~28 listings. Further pages (`?page=2`, ...) are disallowed by TradeIndia's robots.txt, so the actor reads only the first page of each category. Use `categoriesPerKeyword` to cover more related categories.

## Input

| Field                  | Description                                 | Example                                                          |
| ---------------------- | ------------------------------------------- | ---------------------------------------------------------------- |
| `keywords`             | Product keywords                            | `["basmati rice", "led lights"]`                                 |
| `categoriesPerKeyword` | Matching categories per keyword (default 1) | `5`                                                              |
| `startUrls`            | Category pages (optional)                   | `["https://www.tradeindia.com/manufacturers/basmati-rice.html"]` |
| `maxItems`             | Max listings in total                       | `500`                                                            |
| `proxyConfiguration`   | Apify Proxy (datacenter is enough)          | `{ "useApifyProxy": true }`                                      |

## What data do you get?

```json
{
  "recordType": "product",
  "productId": "13453344",
  "productName": "Tahini Paste",
  "productTitle": "Tahini Paste - Cuisine: Middle Eastern",
  "description": "Tahini Paste",
  "price": 441,
  "priceText": "441 INR (Approx.)",
  "currency": "INR",
  "priceUnit": "Bottles",
  "minOrderQuantity": "100 Bottle/Bottles",
  "category": "Sesame Paste",
  "dealsIn": null,
  "specifications": {
    "Ingredients": "100% roasted sesame seeds",
    "Shelf Life": "12-24 months (unopened)"
  },
  "tradeInformation": {
    "Delivery Time": "1 Days",
    "Supply Ability": "5000 Per Day"
  },
  "productUrl": "https://www.tradeindia.com/products/tahini-paste-c13453344.html",
  "imageUrl": "https://cpimg.tistatic.com/13453344/b/4/Tahini-Paste.jpeg",
  "companyName": "S V FOOD",
  "companyId": "161606533",
  "companyUrl": "https://www.tradeindia.com/s-v-food-161606533/",
  "businessType": "Manufacturer | Supplier",
  "city": "Rajkot",
  "state": "Gujarat",
  "country": "India",
  "establishedYear": 2025,
  "memberSinceYears": 1,
  "isManufacturer": true,
  "isExporter": false,
  "isTrader": false,
  "isSupplier": true,
  "isDistributor": false,
  "isVerified": false,
  "hasTrustStamp": false,
  "isPremiumSeller": false,
  "isPaidMember": true,
  "categoryPage": "tahini paste",
  "categoryUrl": "https://www.tradeindia.com/manufacturers/tahini-paste.html",
  "keyword": "tahini paste",
  "scrapedAt": "2026-10-29T00:00:00.000Z"
}
```

- `recordType: "supplier"` rows are supplier-only listings (no product): product fields are `null` and `dealsIn` lists what they sell.
- Prices are TradeIndia's indicative ("Approx.") prices; `null` when the seller shows none.
- Phone numbers are masked on TradeIndia and are not output.

## How much does it cost?

Pay-per-event, only for listings written to your dataset:

| Event   | Price      |
| ------- | ---------- |
| Listing | **$0.003** |

That's **$3 per 1,000 listings**. If you set a **maximum cost per run**, the actor stops cleanly when it reaches it.

## FAQ

**Why do I get at most ~28 listings per category?** TradeIndia's robots.txt disallows its pagination (`?page=`). Raise `categoriesPerKeyword` to cover related categories instead.

**Why did my keyword match nothing?** It's matched against TradeIndia category names. Try singular/plural or a broader term (`led light` instead of `led light 12w`), or paste a category URL.

**Disclaimer:** This actor is not affiliated with, endorsed by or sponsored by TradeIndia. TradeIndia is a trademark of its owner. You are responsible for complying with TradeIndia's terms and applicable laws when using the data.

## Related actors

- [AliExpress Scraper](https://apify.com/cprussin/aliexpress-scraper?fpr=to54nm): AliExpress products, prices and sellers.
- [German Business Directory Scraper](https://apify.com/cprussin/german-business-directory?fpr=to54nm): Gelbe Seiten and Das Örtliche business listings.
