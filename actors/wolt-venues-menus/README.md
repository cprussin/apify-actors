# Wolt Scraper: Restaurants, Stores & Menus with Prices

**Wolt Scraper** exports restaurants and stores from [Wolt](https://wolt.com) for any Wolt city, with their full menus and prices, as clean JSON, CSV or Excel. No login, no API key, no address needed:

- ✅ **30 countries**: Finland, Sweden, Norway, Denmark, Estonia, Latvia, Lithuania, Germany, Poland, Czechia, Slovakia, Hungary, Austria, Croatia, Slovenia, Serbia, Greece, Cyprus, Malta, Israel, Kazakhstan, Georgia, Azerbaijan, ...
- ✅ **Every venue of a city**: discovered from Wolt's sitemaps, not just the ~100 shown on the city page.
- ✅ **Venue data**: name, address, postal code, coordinates, phone, website, rating and rating count, price range, cuisines, categories, base delivery fee, order minimum, service fee, delivery methods, opening hours.
- ✅ **Menus**: every item with name, description, price, original (pre-discount) price, section, image, dietary tags and availability.
- ✅ Restaurants, stores (groceries, shops, pharmacies), or both.
- ✅ Respects wolt.com's robots.txt and identifies itself honestly. Plain HTTP requests, no browser.

## Start in one minute

Click **Start** with the prefilled input:

```json
{
  "country": "fin",
  "city": "helsinki",
  "maxVenues": 5,
  "maxMenuItemsPerVenue": 20,
  "proxyConfiguration": {
    "useApifyProxy": true
  }
}
```

You get: 5 Helsinki restaurants, each with address, coordinates, rating, fees, opening hours and its first 20 menu items with prices.

**Cost:** about $0.11: 5 venues × $0.002 + 100 menu items × $0.001, plus the $0.00005 actor-start fee.

## Use with an AI assistant

Connect the [Apify MCP server](https://mcp.apify.com) to Claude, ChatGPT, Cursor or any MCP client (`https://mcp.apify.com?tools=cprussin/wolt-venues-menus` loads only this actor), then paste:

```text
Use the Apify actor cprussin/wolt-venues-menus to get 10 restaurants in Tallinn (country est) with menus, and tell me the average price of a pizza.
```

## Recipes

### Restaurant list without menus (cheapest)

```json
{
  "country": "swe",
  "city": "stockholm",
  "includeMenu": false,
  "maxVenues": 500
}
```

### Grocery and shop assortments

```json
{
  "country": "deu",
  "city": "berlin",
  "venueTypes": "venue",
  "maxVenues": 20
}
```

### Specific venues

```json
{
  "venueUrls": ["https://wolt.com/en/fin/helsinki/restaurant/sushinroll"]
}
```

## Who uses Wolt data?

- **Restaurant groups and food brands**: benchmark menu prices, delivery fees and ratings against competitors.
- **Market researchers**: count and map restaurants per cuisine, district and price level.
- **FMCG and grocery analysts**: track store assortments and shelf prices on Wolt.
- **Sales teams**: build lead lists of restaurants with phone, website and address.

## How does it work?

1. The actor reads Wolt's sitemap index and the country's venue sitemaps, and keeps the city's restaurants (`/restaurant/`) and/or stores (`/venue/`).
2. It opens each venue page and reads the venue data and menu embedded in it (schema.org JSON-LD plus the page's own data).
3. Large stores' pages show only highlighted items; those rows have `menuComplete: false`.

## Input

| Field                  | Description                                  | Example                                                      |
| ---------------------- | -------------------------------------------- | ------------------------------------------------------------ |
| `country`              | Wolt country code (`fin`, `swe`, `deu`, ...) | `"est"`                                                      |
| `city`                 | City slug or name                            | `"tallinn"`                                                  |
| `venueTypes`           | `restaurant`, `venue` (stores) or `all`      | `"all"`                                                      |
| `venueUrls`            | Venue pages (optional)                       | `["https://wolt.com/en/fin/helsinki/restaurant/sushinroll"]` |
| `includeMenu`          | Add menus (billed per item)                  | `false`                                                      |
| `maxVenues`            | Max venues in total                          | `200`                                                        |
| `maxMenuItemsPerVenue` | Max menu items per venue (0 = all)           | `50`                                                         |
| `proxyConfiguration`   | Apify Proxy (datacenter is enough)           | `{ "useApifyProxy": true }`                                  |

## What data do you get?

```json
{
  "venueId": "68c00aa0a0176418d55abf5b",
  "slug": "sushinroll",
  "name": "SushiNRoll",
  "url": "https://wolt.com/en/fin/helsinki/restaurant/sushinroll",
  "venueType": "restaurant",
  "productLine": "restaurant",
  "address": "Kapteeninkatu 7",
  "postalCode": "00140",
  "city": "Helsinki",
  "country": "FIN",
  "latitude": 60.1571768,
  "longitude": 24.9455299,
  "phone": "+358406733071",
  "website": "http://sushiandroll.com/",
  "rating": 9.4,
  "ratingCount": 100,
  "priceRange": "€€",
  "cuisines": ["fish", "japanese", "sushi", "asian"],
  "currency": "EUR",
  "deliveryBasePrice": 1.49,
  "orderMinimum": 10,
  "deliveryMethods": ["homedelivery", "takeaway"],
  "openingHours": ["Mo 11:00-19:45", "Tu 11:00-19:45", "We 11:00-19:45"],
  "timezone": "Europe/Helsinki",
  "menuLanguage": "fi",
  "menuComplete": true,
  "menuItemCount": 81,
  "menuSections": ["Chopsticks & soy", "Maki", "Nigiri"],
  "menu": [
    {
      "itemId": "0021c6e63371e4b1ce071f0a",
      "name": "Extra Inkivääri",
      "description": null,
      "price": 0.6,
      "originalPrice": null,
      "currency": "EUR",
      "section": "Extras",
      "imageUrl": "https://wolt-menu-images-cdn.wolt.com/menu-images/...",
      "dietaryPreferences": [],
      "isAvailable": true
    }
  ],
  "scrapedAt": "2026-10-29T00:00:00.000Z"
}
```

- Prices and fees are in `currency` units (e.g. 1.49 EUR, 3490 HUF).
- `deliveryBasePrice` is Wolt's base fee; the real fee depends on distance. Delivery time estimates need a delivery address, so they are not included.
- `ratingCount` is rounded by Wolt (e.g. `100` means 100+).
- Menus are in the venue's own language (`menuLanguage`).

## How much does it cost?

Pay-per-event, only for what is written to your dataset:

| Event     | Price      |
| --------- | ---------- |
| Venue     | **$0.002** |
| Menu item | **$0.001** |

That's **$2 per 1,000 venues** plus **$1 per 1,000 menu items**. Turn off `includeMenu` or set `maxMenuItemsPerVenue` to control cost. If you set a **maximum cost per run**, the actor stops cleanly when it reaches it.

## FAQ

**Which cities are supported?** Every city with venues on wolt.com. If a city isn't found, the run's error lists the country's cities with the most venues.

**Is this an official Wolt API?** No. It reads the public venue pages and sitemaps wolt.com shows to logged-out visitors.

**Disclaimer:** This actor is not affiliated with, endorsed by or sponsored by Wolt or DoorDash. Wolt is a trademark of its owner. You are responsible for complying with Wolt's terms and applicable laws when using the data.

## Related actors

- [Glovo Stores & Menus Scraper](https://apify.com/cprussin/glovo-stores-menus?fpr=to54nm): Glovo restaurants, stores and menus by city.
- [German Business Directory Scraper](https://apify.com/cprussin/german-business-directory?fpr=to54nm): Gelbe Seiten and Das Örtliche business listings.
