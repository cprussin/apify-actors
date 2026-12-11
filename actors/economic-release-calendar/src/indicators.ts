/** Countries, agencies and the normalized indicator catalog. */

/** EA (euro area) and EU are Eurostat aggregates, not ISO 3166-1 countries. */
export const COUNTRIES = ["US", "GB", "CA", "AU", "EA", "EU"] as const;
export type Country = (typeof COUNTRIES)[number];

export const AGENCIES = {
  BLS: { country: "US", name: "Bureau of Labor Statistics" },
  CENSUS: { country: "US", name: "U.S. Census Bureau" },
  BEA: { country: "US", name: "Bureau of Economic Analysis" },
  FED: { country: "US", name: "Federal Reserve" },
  ONS: { country: "GB", name: "Office for National Statistics" },
  STATCAN: { country: "CA", name: "Statistics Canada" },
  ABS: { country: "AU", name: "Australian Bureau of Statistics" },
  EUROSTAT: { country: "EA", name: "Eurostat" },
} as const satisfies Record<string, { country: Country; name: string }>;
export type Agency = keyof typeof AGENCIES;
export const AGENCY_CODES = Object.keys(AGENCIES) as Agency[];

export const TIMEZONES: Record<Country, string> = {
  US: "America/New_York",
  GB: "Europe/London",
  CA: "America/Toronto",
  AU: "Australia/Sydney",
  // Eurostat publishes at 11:00 Luxembourg time.
  EA: "Europe/Luxembourg",
  EU: "Europe/Luxembourg",
};

/** Countries an agency publishes for (Eurostat: euro area and EU). */
export const agencyCountries = (a: Agency): Country[] =>
  a === "EUROSTAT" ? ["EA", "EU"] : [AGENCIES[a].country];

/** [key, title regex] per country; first match wins. */
const CATALOG: Record<Country, [string, RegExp][]> = {
  US: [
    ["fomc-decision", /^FOMC (meeting|decision|statement)/i],
    ["cpi", /^Consumer Price Index/i],
    ["ppi", /^Producer Price Index/i],
    ["employment-situation", /Employment Situation/i],
    ["real-earnings", /^Real Earnings/i],
    ["productivity-costs", /^Productivity and Costs/i],
    ["eci", /^Employment Cost Index/i],
    ["import-export-prices", /Import and Export Price/i],
    ["gdp", /^(GDP|Gross Domestic Product)(?! by (County|State))\b/i],
    ["personal-income", /^Personal Income and Outlays/i],
    ["corporate-profits", /^Corporate Profits/i],
    ["trade", /International Trade in Goods and Services/i],
    ["international-transactions", /^U\.S\. International Transactions/i],
    ["advance-indicators", /^Advance Economic Indicators/i],
    ["retail-sales", /Monthly Sales for Retail/i],
    ["housing-starts", /^New Residential Construction/i],
    ["new-home-sales", /^New Residential Sales/i],
    ["construction-spending", /^Construction (Spending|Put in Place)/i],
    ["durable-goods", /^Advance Report on Durable Goods/i],
    ["factory-orders", /Manufacturers' Shipments, Inventories,? and Orders/i],
    [
      "business-inventories",
      /^Manufacturing and Trade: Inventories and Sales/i,
    ],
    ["wholesale-trade", /^Monthly Wholesale Trade/i],
    ["business-formation", /^Business Formation Statistics/i],
    ["housing-vacancies", /^Housing Vacanc/i],
    ["quarterly-services", /^Quarterly Services/i],
    ["qfr-manufacturing", /^Quarterly Financial Report\W+Manufacturing/i],
    ["qfr-retail", /^Quarterly Financial Report\W+Retail/i],
    ["industrial-production", /^Industrial Production/i],
    ["consumer-credit", /^Consumer Credit/i],
  ],
  GB: [
    ["cpi", /^Consumer price inflation, UK/i],
    ["ppi", /^Producer price inflation, UK/i],
    ["labour-market", /^(UK )?Labour market: /i],
    ["gdp-monthly", /^GDP monthly estimate/i],
    ["gdp", /^(GDP (first|second|quarterly)|Quarterly national accounts)/i],
    ["retail-sales", /^Retail sales, Great Britain/i],
    ["trade", /^UK trade: /i],
    ["public-finances", /^Public sector finances, UK/i],
    ["index-of-production", /^Index of Production/i],
    ["index-of-services", /^Index of Services/i],
    ["construction-output", /^Construction output in Great Britain/i],
    ["business-investment", /^Business investment in the UK/i],
    ["house-prices", /^Private rent and house prices/i],
    ["productivity", /^Productivity (flash|overview|quarterly)/i],
  ],
  CA: [
    ["cpi", /^Consumer Price Index/i],
    ["labour-force-survey", /^Labour Force Survey/i],
    ["gdp-monthly", /^(Real )?gross domestic product by industry/i],
    [
      "gdp",
      /^(National economic accounts|Gross domestic product, income and expenditure)/i,
    ],
    ["retail-sales", /^Retail trade/i],
    ["trade", /^Canadian international merchandise trade(?! by)/i],
    ["manufacturing-sales", /^Monthly Survey of Manufacturing/i],
    ["wholesale-trade", /^Wholesale trade/i],
    ["building-permits", /^Building permits/i],
    ["payroll-employment", /^Payroll employment/i],
    ["industrial-prices", /^Industrial product and raw materials price/i],
    ["new-housing-prices", /^New Housing Price Index/i],
    ["balance-of-payments", /^Canada's balance of international payments/i],
    [
      "international-securities",
      /^Canada's international transactions in securities/i,
    ],
    ["job-vacancies", /^Job vacancies/i],
    ["business-conditions", /^Canadian Survey on Business Conditions/i],
  ],
  AU: [
    ["cpi", /^Consumer Price Index, Australia/i],
    ["labour-force", /^Labour Force, Australia$/i],
    ["labour-force-detailed", /^Labour Force, Australia, Detailed/i],
    ["gdp", /^Australian National Accounts: National Income/i],
    ["retail-sales", /^Retail Trade, Australia/i],
    ["household-spending", /^Monthly Household Spending Indicator/i],
    ["trade", /^International Trade in Goods( and Services)?, Australia/i],
    [
      "balance-of-payments",
      /^Balance of Payments and International Investment/i,
    ],
    ["wage-price-index", /^Wage Price Index/i],
    ["building-approvals", /^Building Approvals/i],
    ["job-vacancies", /^Job Vacancies/i],
    ["ppi", /^Producer Price Indexes/i],
    ["business-indicators", /^Business Indicators/i],
    ["construction-work-done", /^Construction Work Done/i],
    ["capex", /^Private New Capital Expenditure/i],
  ],
  // Eurostat euro indicators (titles of the release-calendar feed).
  EA: [
    ["hicp-flash", /^Flash estimate (euro area )?inflation/i],
    ["hicp", /^Inflation \(HICP\)/i],
    ["unemployment", /^Unemployment$/i],
    ["gdp-flash", /flash estimate (euro area )?GDP/i],
    ["gdp", /^GDP main aggregates and employment/i],
    ["industrial-production", /^Industrial production$/i],
    ["retail-sales", /^Retail trade$/i],
    ["ppi", /^Industrial producer prices, domestic market/i],
    ["import-prices", /^Industrial import prices/i],
    ["building-permits", /^Building permits/i],
    ["services-production", /^Services production/i],
    ["construction-output", /^Production in construction/i],
    ["international-trade", /^International trade in goods$/i],
    ["job-vacancies", /^Job vacanc/i],
    ["labour-cost-index", /^Labour cost index/i],
    ["interest-rates-3m", /^Interest rates \(3 months\)/i],
    ["govt-bond-yields", /^Long[- ]term (gvt|government) bond yield/i],
  ],
  // Other Eurostat releases (includeOtherReleases) carry no indicator key.
  EU: [],
};

export const INDICATOR_KEYS: string[] = [
  ...new Set(Object.values(CATALOG).flatMap((c) => c.map(([k]) => k))),
].sort();

/** Normalized indicator key of a release title, or null. */
export function indicatorKey(country: Country, title: string): string | null {
  const t = title.replace(/\s+/g, " ").trim();
  return CATALOG[country].find(([, re]) => re.test(t))?.[0] ?? null;
}

/** Indicators released several times for one reference period (advance, second, third...). */
export const MULTI_ESTIMATE = new Set([
  "gdp",
  "gdp-flash",
  "productivity-costs",
]);
