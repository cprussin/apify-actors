# Şikayetvar Complaints Scraper: Turkish brand complaints, replies and ratings

**Şikayetvar Complaints Scraper** exports complaints from [Şikayetvar](https://www.sikayetvar.com), Turkey's largest consumer complaint site, as clean JSON, CSV or Excel. Give it brand slugs (like `turkcell`) or brand page URLs, and each complaint comes back with its **title, full text, date, view count, resolved status, the brand's reply and reply time**, plus the brand's **Şikayetvar satisfaction rating**. Complainant names and usernames are never returned.

- ✅ **Complaint plus brand reply in one row.** First reply, all replies and minutes to first reply.
- ✅ **Daily monitoring.** `newSince` mode returns only complaints published in the last 24 hours (or since a date you set); schedule it daily.
- ✅ **History.** Up to 4,800 complaints per brand, newest first.
- ✅ **Privacy by default.** No complainant names, usernames or profile links; names, e-mails and phone numbers in the text are masked.
- ✅ **Pay per complaint.** $0.002 per complaint ($2 per 1,000). No monthly rental.
- ✅ Plain HTTP, no browser, polite pacing. robots.txt is checked on every run.

## Start in one minute

Click **Start** with the prefilled input:

```json
{
  "brands": ["turkcell"],
  "maxComplaintsPerBrand": 20,
  "mode": "history",
  "includeDetails": true
}
```

You get: the 20 newest Turkcell complaints with full `text`, `views`, `resolved`, `brandReply`, `replyTimeMinutes` and the brand's `brandRating`.

**Cost:** $0.04: 20 complaints × $0.002, plus the $0.00005 actor-start fee.

## Use with an AI assistant

Connect the [Apify MCP server](https://mcp.apify.com) to Claude, ChatGPT, Cursor or any MCP client (`https://mcp.apify.com?tools=cprussin/sikayetvar-complaints` loads only this actor), then paste:

```text
Use the Apify actor cprussin/sikayetvar-complaints to get the 100 newest Şikayetvar complaints about trendyol, then summarize the main complaint topics in English and how fast Trendyol replies.
```

## Recipes

### Daily new-complaint monitor

Schedule this daily: each run returns only complaints published in the previous 24 hours.

```json
{
  "brands": ["turkcell", "vodafone", "turk-telekom"],
  "mode": "newSince",
  "maxComplaintsPerBrand": 500
}
```

### Complaints since a date

Everything about two brands since 1 November, with full text and replies.

```json
{
  "brands": ["https://www.sikayetvar.com/trendyol", "hepsiburada"],
  "mode": "newSince",
  "sinceDate": "2026-11-01",
  "maxComplaintsPerBrand": 2000
}
```

### Fast listing export

Titles, snippets, views and resolved status only: about 24x fewer requests.

```json
{
  "brands": ["getir"],
  "maxComplaintsPerBrand": 500,
  "includeDetails": false
}
```

## What can you do with Şikayetvar complaints?

- **Brand and reputation monitoring:** route new complaints about your brand to Slack, e-mail or your helpdesk every morning.
- **Competitor benchmarking:** compare complaint volume, resolution rate, reply time and satisfaction scores across Turkish telecoms, banks, retailers or delivery apps.
- **Customer experience and product teams:** feed complaint text into sentiment analysis, topic modelling or an LLM to find recurring problems.
- **Market research:** track how a brand's complaints and ratings move over time.

## How does it work?

1. Enter brand slugs (the first part of the brand page URL, e.g. `turkcell` for `https://www.sikayetvar.com/turkcell`) or brand URLs.
2. The actor reads the brand's public listing pages (`/<brand>?page=N`, 24 complaints each) and the schema.org JSON-LD embedded in them (`DiscussionForumPosting`, brand `AggregateRating`).
3. With **Open complaint pages** on, it reads each complaint's own page (`/<brand>/<complaint>`) for the full text, view count and the brand's replies.
4. Each complaint is saved to the dataset and billed as one `complaint` event.

## Input

| Field                   | Description                                                                     | Example        |
| ----------------------- | ------------------------------------------------------------------------------- | -------------- |
| `brands`                | Brand slugs or sikayetvar.com brand URLs                                        | `["turkcell"]` |
| `maxComplaintsPerBrand` | Max complaints per brand, newest first (1–4,800)                                | `100`          |
| `mode`                  | `history` (newest first) or `newSince` (only complaints since `sinceDate`)      | `"newSince"`   |
| `sinceDate`             | `newSince`: YYYY-MM-DD (Turkey time) or ISO date-time; empty = last 24 hours    | `"2026-11-01"` |
| `includeDetails`        | Open each complaint page for full text, replies and reply time (default `true`) | `false`        |

## What data do you get for each complaint?

```json
{
  "brand": "turkcell",
  "brandName": "Turkcell",
  "complaintUrl": "https://www.sikayetvar.com/turkcell/amazon-prime-aktif-olmadigi-icin-500-tl-cayma-bedeli-iadesi-talebi",
  "title": "Amazon Prime Aktif Olmadığı İçin 500 TL Cayma Bedeli İadesi Talebi",
  "text": "Turkcell The One paketi kapsamında sunulan Amazon Prime hizmetini kullanmak için...",
  "textComplete": true,
  "date": "2026-08-31T00:53:43+03:00",
  "views": 328,
  "resolved": false,
  "satisfactionRating": null,
  "tags": ["Cayma Bedeli"],
  "brandReply": "Değerli Müşterimiz,\n\nTalebinizle ilgili inceleme yaparak en kısa sürede size bilgi vereceğiz.\n\nSaygılarımızla,\nTurkcell",
  "brandReplyDate": "2026-08-31T00:50:54+03:00",
  "replyTimeMinutes": 2,
  "brandReplyCount": 2,
  "brandReplies": [
    {
      "text": "Değerli Müşterimiz,\n\nTalebinizle ilgili inceleme yaparak en kısa sürede size bilgi vereceğiz.\n\nSaygılarımızla,\nTurkcell",
      "date": "2026-08-31T00:50:54+03:00"
    },
    {
      "text": "Değerli Müşterimiz,\n\nTalebinizin incelemesi tamamlanarak 29.08.2026 tarihinde konuyla ilgili size bilgi verilmiştir...",
      "date": "2026-09-01T10:26:06+03:00"
    }
  ],
  "brandRating": 32,
  "brandRatingCount": 12652,
  "scrapedAt": "2026-11-08T12:00:00.000Z"
}
```

**Field notes**

- `date` is when Şikayetvar published the complaint. `replyTimeMinutes` counts from when it was written, so brands that answer before publication show small numbers.
- `resolved` is Şikayetvar's "Çözüldü" badge, set by the complainant. `satisfactionRating` (1–5) is the rating they gave the brand's handling, when given.
- `brandRating` is Şikayetvar's brand satisfaction score (0–100) with `brandRatingCount` ratings; `null` for brands without one.
- With `includeDetails` off, `text` is the listing snippet (`textComplete: false`) and the reply fields are `null`.

## How much does it cost to scrape Şikayetvar?

Pay per event:

| Event       | Price               | When                                |
| ----------- | ------------------- | ----------------------------------- |
| `complaint` | $0.002 ($2 / 1,000) | Each complaint saved to the dataset |

- 1,000 complaints cost $2. A daily monitor of a big brand (20–60 new complaints a day) costs about $0.04–0.12 a day.
- Apify's standard small actor-start fee applies. The actor stops cleanly at your run's maximum charge.
- Complaints filtered out by `newSince` are free.

## FAQ

**What about personal data (KVKK)?**
Complaints are written by individuals, so the actor minimizes personal data: it never returns complainant names, usernames, avatars or profile links, and it masks the complainant's name, e-mail addresses and Turkish phone numbers inside titles, complaint text and brand replies. Masking is automatic and may miss unusual cases. You are responsible for processing the data lawfully under KVKK and GDPR; if in doubt, ask a lawyer.

**Is it allowed to scrape Şikayetvar?**
The actor only reads public pages any visitor sees without logging in. On every run it first reads `robots.txt` and stops if the file cannot be verified, if it disallows a page the actor needs, or if it has a rule for Anthropic's crawlers. It only requests brand listing pages (`/<brand>`, `/<brand>?page=N`) and two-part complaint pages (`/<brand>/<complaint>`), never `/sikayet/detay/`, deeper paths or search URLs. Requests are sequential, about one every 1.5–2.5 seconds, with the actor's own user agent.

**How do I monitor new complaints?**
Save a task with `"mode": "newSince"` and schedule it daily. Without `sinceDate` each run returns complaints published in the previous 24 hours. Add a Slack, e-mail or webhook integration to get them as alerts.

**How do I find a brand's slug?**
Open the brand on sikayetvar.com: the slug is the first part of the URL, e.g. `vodafone` for `https://www.sikayetvar.com/vodafone`. You can also paste the URL.

**What if a brand doesn't exist?**
Şikayetvar redirects unknown brands to its search page. The actor doesn't follow it; the brand is logged as "no Şikayetvar brand page found" and the run continues.

**Do I need a proxy?**
No. Requests go out directly. If Şikayetvar blocks them (HTTP 403 or a Cloudflare challenge), the actor switches to Apify's datacenter proxy; if that is blocked too, the run fails with a clear message. It never uses browsers or residential proxies to get around blocks.

## Limits

- Şikayetvar lists at most 200 pages (4,800 complaints) per brand, newest first.
- View counts are those shown at the time of the run. Comments by other members are not collected.
- "Thank you" posts on brand pages are not complaints and are skipped.
- Şikayetvar can change its site at any time. If something breaks, open an issue on the actor's Issues tab.

## Related actors

- [Trustpilot Reviews Scraper](https://apify.com/cprussin/trustpilot-reviews?fpr=to54nm): Trustpilot reviews, TrustScore and company replies for any company.
- [App Store & Google Play Reviews Scraper](https://apify.com/cprussin/app-store-reviews?fpr=to54nm): iOS and Android app reviews in one schema, with new-review alerts.
