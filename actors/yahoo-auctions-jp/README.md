# Yahoo! Auctions Japan Scraper: Prices, Bids & End Times

**Yahoo! Auctions Japan Scraper** exports live listings from Yahoo! Auctions Japan (ヤフオク!, auctions.yahoo.co.jp) as clean JSON, CSV or Excel. It reads the same public search and auction pages the site shows, with no login and no API key:

- ✅ **Search by keyword** (Japanese or English), **category** and **price range**.
- ✅ **Prices in JPY**: current price and buy-now (即決) price, tax included, plus the flat shipping fee when there is one.
- ✅ **Auction status**: bids, watchers, start and end time, fixed-price flag.
- ✅ **Condition** as Yahoo's code (`NEW`, `USED10` ... `USED80`) and in English.
- ✅ **Seller**: user ID, store flag and rating; with item details also the seller name, rating count and prefecture.
- ✅ **Item details (optional)**: all full-size images, description text, brand, start price and quantity.
- ✅ Fast and light: plain HTTP requests, no browser. Pay only for items written to your dataset.

Live listings only: Yahoo's robots.txt disallows closed-auction (sold price) searches and seller pages, so this actor doesn't fetch them.

## Start in one minute

Click **Start** with the prefilled input:

```json
{
  "keyword": "nintendo switch",
  "maxItems": 20,
  "proxyConfiguration": {
    "useApifyProxy": true
  }
}
```

You get: 20 live auctions for "nintendo switch" with `title`, `currentPrice`, `buyNowPrice`, `bids`, `endTime`, `conditionLabel` and `url`.

**Cost:** $0.06: 20 items × $0.003, plus the $0.00005 actor-start fee.

## Use with an AI assistant

Connect the [Apify MCP server](https://mcp.apify.com) to Claude, ChatGPT, Cursor or any MCP client (`https://mcp.apify.com?tools=cprussin/yahoo-auctions-jp` loads only this actor), then paste:

```text
Use the Apify actor cprussin/yahoo-auctions-jp to find 30 live Yahoo! Auctions Japan listings for "seiko 5" under 20,000 yen, and list title, current price, buy-now price, bids and end time.
```

## Recipes

### Price check for a product

Live auctions for a model, with buy-now prices to compare.

```json
{
  "keyword": "PS5 本体",
  "maxItems": 100
}
```

### Deals in a price range

Auctions in one category between 5,000 and 30,000 yen.

```json
{
  "category": "2084315794",
  "minPrice": 5000,
  "maxPrice": 30000,
  "maxItems": 200
}
```

### Full listings for proxy buying

Item details with all images, description and seller name.

```json
{
  "keyword": "ポケモンカード 未開封",
  "maxItems": 50,
  "includeDetails": true
}
```

## Who uses Yahoo! Auctions Japan data?

- **Resellers and proxy-buying services**: find underpriced items and track auctions that end soon.
- **Collectors**: watch trading cards, watches, cameras and games across thousands of listings.
- **Price researchers**: compare current bids and buy-now prices for a product on Japan's largest auction site.
- **AI agents**: give an LLM live Yahoo! Auctions listings through the Apify API or MCP server.

## How does the Yahoo! Auctions scraper work?

1. It checks auctions.yahoo.co.jp/robots.txt and only fetches allowed URLs.
2. It loads the search page, e.g. `auctions.yahoo.co.jp/search/search?p=nintendo+switch`, and reads the listing data embedded in it (50 per page).
3. With **Include item details** on, it also opens each auction page.
4. It follows the next pages until `maxItems` items.

## How do I choose which auctions to scrape?

| Field                | Description                                         | Example                     |
| -------------------- | --------------------------------------------------- | --------------------------- |
| `keyword`            | Search keyword (Japanese or English)                | `"seiko 5"`                 |
| `category`           | Category ID or category page URL                    | `"2084315794"`              |
| `minPrice`           | Min current price in yen                            | `1000`                      |
| `maxPrice`           | Max current price in yen                            | `20000`                     |
| `maxItems`           | Max items (up to 5,000)                             | `200`                       |
| `includeDetails`     | Open each auction page for images, description etc. | `true`                      |
| `proxyConfiguration` | Apify Proxy (on by default; datacenter is enough)   | `{ "useApifyProxy": true }` |

- **Category IDs** are the number in a category URL: `auctions.yahoo.co.jp/category/list/`**`2084315794`**`/`.
- Results come in Yahoo's default order; sort and condition filters aren't offered because robots.txt disallows those parameters.

## What data do you get for each auction?

```json
{
  "auctionId": "w1249333440",
  "title": "Ft650631 任天堂 ゲームハード ニンテンドースイッチ スプラトゥーン3 エディション HEG-S-KCAAA マルチカラー Nintendo 中古",
  "url": "https://auctions.yahoo.co.jp/jp/auction/w1249333440",
  "currentPrice": 23001,
  "buyNowPrice": null,
  "currency": "JPY",
  "shippingFee": 800,
  "isFreeShipping": false,
  "bids": 1,
  "watchCount": 2,
  "startTime": "2026-10-22T18:40:54+09:00",
  "endTime": "2026-10-29T23:37:48+09:00",
  "isFixedPrice": false,
  "condition": "USED40",
  "conditionLabel": "Some scratches or stains",
  "categoryId": "2084315794",
  "categoryName": "ニンテンドースイッチ本体",
  "categoryPath": "おもちゃ、ゲーム > ゲーム > テレビゲーム > ニンテンドースイッチ > ニンテンドースイッチ本体",
  "sellerId": "4sYV79fRqU8RozMKKLkAkd6XoMnQ5",
  "sellerIsStore": true,
  "sellerRating": "99.5%",
  "imageUrl": "https://auctions.c.yimg.jp/images.auctions.yahoo.co.jp/image/dr000/auc0210/user/d40fb44b.../i-img1000x1000-17926620522924kqid0u34.jpg",
  "searchUrl": "https://auctions.yahoo.co.jp/search/search?p=nintendo",
  "scrapedAt": "2026-10-29T14:30:00.000Z"
}
```

With **Include item details** you also get `startPrice`, `quantity`, `brand`, `sellerName`, `sellerRatingCount`, `sellerLocation`, `images` and `description`.

## How much does it cost to scrape Yahoo! Auctions?

Pay per event: **$0.003 per item** ($3 per 1,000), plus $0.00005 per run start. Item details cost nothing extra. Platform compute is included.

## FAQ

**Can I get sold prices?** No. Yahoo's robots.txt disallows closed-auction searches, so this actor returns live listings only.

**Are prices tax-included?** Yes: `currentPrice` and `buyNowPrice` are what a bidder pays, before shipping.

**Why is the seller name masked?** Yahoo itself shows only the first letters of individual sellers' names; store names are shown in full.

**Is it legal?** The actor reads public listing pages that robots.txt allows, without login. Check Yahoo's terms for your use case.

## Related actors

- [AliExpress Scraper](https://apify.com/cprussin/aliexpress-scraper?fpr=to54nm): products, prices and reviews from AliExpress.
- [Google Trends](https://apify.com/cprussin/google-trends?fpr=to54nm): search interest over time for products and brands.
