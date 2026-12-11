/**
 * Normalized metrics and their XBRL tag fallbacks. For each period the first
 * tag (in order) that yields a value wins, so synonyms such as `Revenues`,
 * `RevenueFromContractWithCustomerExcludingAssessedTax` and `SalesRevenueNet`
 * fill one `revenue` column.
 */

/**
 * - `flow`: income/cash-flow amounts over a period (Q4 and TTM are derived
 *   by subtraction and summing).
 * - `perShare`: per-share amounts over a period (Q4 and TTM are approximate).
 * - `average`: weighted-average share counts (reported only).
 * - `instant`: balance-sheet amounts at the period end.
 */
export type MetricKind = "flow" | "perShare" | "average" | "instant";

export interface TagRef {
  taxonomy: "us-gaap" | "dei";
  tag: string;
}

export interface MetricDef {
  key: string;
  label: string;
  kind: MetricKind;
  unit: "USD" | "USD/shares" | "shares";
  tags: TagRef[];
  /** For `instant` dei cover-page facts: match the period's filing, not the end date. */
  coverPage?: boolean;
  /** Internal helper metric, not written to the dataset. */
  hidden?: boolean;
  /** Add the values of every listed tag present (instead of the first one). */
  sumOf?: boolean;
}

const g = (...tags: string[]): TagRef[] =>
  tags.map((tag) => ({ taxonomy: "us-gaap", tag }));

export const METRICS: MetricDef[] = [
  // Income statement
  {
    key: "revenue",
    label: "Revenue",
    kind: "flow",
    unit: "USD",
    tags: g(
      "Revenues",
      "RevenueFromContractWithCustomerExcludingAssessedTax",
      "RevenueFromContractWithCustomerIncludingAssessedTax",
      "SalesRevenueNet",
      "SalesRevenueGoodsNet",
      "SalesRevenueServicesNet",
      "RevenuesNetOfInterestExpense",
    ),
  },
  {
    key: "costOfRevenue",
    label: "Cost of revenue",
    kind: "flow",
    unit: "USD",
    tags: g(
      "CostOfRevenue",
      "CostOfGoodsAndServicesSold",
      "CostOfGoodsSold",
      "CostOfServices",
      "CostOfGoodsAndServiceExcludingDepreciationDepletionAndAmortization",
    ),
  },
  {
    key: "grossProfit",
    label: "Gross profit",
    kind: "flow",
    unit: "USD",
    tags: g("GrossProfit"),
  },
  {
    key: "researchAndDevelopment",
    label: "R&D expense",
    kind: "flow",
    unit: "USD",
    tags: g(
      "ResearchAndDevelopmentExpense",
      "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost",
    ),
  },
  {
    key: "sellingGeneralAdministrative",
    label: "SG&A expense",
    kind: "flow",
    unit: "USD",
    tags: g("SellingGeneralAndAdministrativeExpense"),
  },
  {
    key: "operatingExpenses",
    label: "Operating expenses",
    kind: "flow",
    unit: "USD",
    tags: g("OperatingExpenses"),
  },
  {
    key: "operatingIncome",
    label: "Operating income",
    kind: "flow",
    unit: "USD",
    tags: g("OperatingIncomeLoss"),
  },
  {
    key: "interestExpense",
    label: "Interest expense",
    kind: "flow",
    unit: "USD",
    tags: g(
      "InterestExpense",
      "InterestExpenseNonoperating",
      "InterestExpenseDebt",
    ),
  },
  {
    key: "pretaxIncome",
    label: "Pretax income",
    kind: "flow",
    unit: "USD",
    tags: g(
      "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
      "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",
    ),
  },
  {
    key: "incomeTaxExpense",
    label: "Income tax expense",
    kind: "flow",
    unit: "USD",
    tags: g("IncomeTaxExpenseBenefit"),
  },
  {
    key: "netIncome",
    label: "Net income",
    kind: "flow",
    unit: "USD",
    tags: g(
      "NetIncomeLoss",
      "ProfitLoss",
      "NetIncomeLossAvailableToCommonStockholdersBasic",
    ),
  },
  {
    key: "epsBasic",
    label: "EPS (basic)",
    kind: "perShare",
    unit: "USD/shares",
    tags: g("EarningsPerShareBasic", "EarningsPerShareBasicAndDiluted"),
  },
  {
    key: "epsDiluted",
    label: "EPS (diluted)",
    kind: "perShare",
    unit: "USD/shares",
    tags: g("EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted"),
  },
  {
    key: "weightedSharesBasic",
    label: "Weighted shares (basic)",
    kind: "average",
    unit: "shares",
    tags: g("WeightedAverageNumberOfSharesOutstandingBasic"),
  },
  {
    key: "weightedSharesDiluted",
    label: "Weighted shares (diluted)",
    kind: "average",
    unit: "shares",
    tags: g("WeightedAverageNumberOfDilutedSharesOutstanding"),
  },
  {
    key: "dividendsPerShare",
    label: "Dividends per share",
    kind: "perShare",
    unit: "USD/shares",
    tags: g(
      "CommonStockDividendsPerShareDeclared",
      "CommonStockDividendsPerShareCashPaid",
    ),
  },
  // Balance sheet
  {
    key: "cash",
    label: "Cash and equivalents",
    kind: "instant",
    unit: "USD",
    tags: g(
      "CashAndCashEquivalentsAtCarryingValue",
      "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
      "Cash",
    ),
  },
  {
    key: "shortTermInvestments",
    label: "Short-term investments",
    kind: "instant",
    unit: "USD",
    tags: g(
      "ShortTermInvestments",
      "MarketableSecuritiesCurrent",
      "AvailableForSaleSecuritiesDebtSecuritiesCurrent",
    ),
  },
  {
    key: "accountsReceivable",
    label: "Accounts receivable",
    kind: "instant",
    unit: "USD",
    tags: g("AccountsReceivableNetCurrent", "ReceivablesNetCurrent"),
  },
  {
    key: "inventory",
    label: "Inventory",
    kind: "instant",
    unit: "USD",
    tags: g("InventoryNet"),
  },
  {
    key: "currentAssets",
    label: "Current assets",
    kind: "instant",
    unit: "USD",
    tags: g("AssetsCurrent"),
  },
  {
    key: "totalAssets",
    label: "Total assets",
    kind: "instant",
    unit: "USD",
    tags: g("Assets"),
  },
  {
    key: "currentLiabilities",
    label: "Current liabilities",
    kind: "instant",
    unit: "USD",
    tags: g("LiabilitiesCurrent"),
  },
  {
    key: "totalLiabilities",
    label: "Total liabilities",
    kind: "instant",
    unit: "USD",
    tags: g("Liabilities"),
  },
  {
    key: "stockholdersEquity",
    label: "Stockholders' equity",
    kind: "instant",
    unit: "USD",
    tags: g(
      "StockholdersEquity",
      "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
    ),
  },
  {
    key: "longTermDebt",
    label: "Long-term debt (noncurrent)",
    kind: "instant",
    unit: "USD",
    tags: g("LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations"),
  },
  {
    key: "shortTermDebt",
    label: "Short-term debt",
    kind: "instant",
    unit: "USD",
    tags: g("DebtCurrent"),
  },
  {
    key: "sharesOutstanding",
    label: "Shares outstanding",
    kind: "instant",
    unit: "shares",
    tags: g("CommonStockSharesOutstanding"),
  },
  // Cash flow
  {
    key: "operatingCashFlow",
    label: "Operating cash flow",
    kind: "flow",
    unit: "USD",
    tags: g(
      "NetCashProvidedByUsedInOperatingActivities",
      "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations",
    ),
  },
  {
    key: "capitalExpenditures",
    label: "Capital expenditures",
    kind: "flow",
    unit: "USD",
    tags: g(
      "PaymentsToAcquirePropertyPlantAndEquipment",
      "PaymentsToAcquireProductiveAssets",
      "PaymentsForCapitalImprovements",
    ),
  },
  {
    key: "depreciationAmortization",
    label: "Depreciation and amortization",
    kind: "flow",
    unit: "USD",
    tags: g(
      "DepreciationDepletionAndAmortization",
      "DepreciationAmortizationAndAccretionNet",
      "DepreciationAndAmortization",
      "Depreciation",
    ),
  },
  {
    key: "stockBasedCompensation",
    label: "Stock-based compensation",
    kind: "flow",
    unit: "USD",
    tags: g("ShareBasedCompensation", "AllocatedShareBasedCompensationExpense"),
  },
  {
    key: "dividendsPaid",
    label: "Dividends paid",
    kind: "flow",
    unit: "USD",
    tags: g("PaymentsOfDividends", "PaymentsOfDividendsCommonStock"),
  },
  {
    key: "shareRepurchases",
    label: "Share repurchases",
    kind: "flow",
    unit: "USD",
    tags: g("PaymentsForRepurchaseOfCommonStock"),
  },
  // Internal helpers for computed fallbacks.
  {
    key: "currentDebtParts",
    label: "Current debt components",
    kind: "instant",
    unit: "USD",
    tags: g("LongTermDebtCurrent", "CommercialPaper", "ShortTermBorrowings"),
    sumOf: true,
    hidden: true,
  },
  {
    key: "liabilitiesAndEquity",
    label: "Liabilities and equity",
    kind: "instant",
    unit: "USD",
    tags: g("LiabilitiesAndStockholdersEquity"),
    hidden: true,
  },
  {
    key: "totalEquity",
    label: "Equity incl. noncontrolling interest",
    kind: "instant",
    unit: "USD",
    tags: g(
      "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
      "StockholdersEquity",
    ),
    hidden: true,
  },
  {
    key: "coverShares",
    label: "Cover-page shares outstanding",
    kind: "instant",
    unit: "shares",
    tags: [{ taxonomy: "dei", tag: "EntityCommonStockSharesOutstanding" }],
    coverPage: true,
    hidden: true,
  },
];

/** Metrics written to the dataset, in output order (computed ones included). */
export const OUTPUT_METRICS: string[] = [
  "revenue",
  "costOfRevenue",
  "grossProfit",
  "researchAndDevelopment",
  "sellingGeneralAdministrative",
  "operatingExpenses",
  "operatingIncome",
  "interestExpense",
  "pretaxIncome",
  "incomeTaxExpense",
  "netIncome",
  "epsBasic",
  "epsDiluted",
  "weightedSharesBasic",
  "weightedSharesDiluted",
  "dividendsPerShare",
  "cash",
  "shortTermInvestments",
  "accountsReceivable",
  "inventory",
  "currentAssets",
  "totalAssets",
  "currentLiabilities",
  "totalLiabilities",
  "stockholdersEquity",
  "shortTermDebt",
  "longTermDebt",
  "totalDebt",
  "sharesOutstanding",
  "operatingCashFlow",
  "capitalExpenditures",
  "freeCashFlow",
  "depreciationAmortization",
  "stockBasedCompensation",
  "dividendsPaid",
  "shareRepurchases",
];

export const METRIC_BY_KEY = new Map(METRICS.map((m) => [m.key, m]));

/** Metrics the screener can query (one or more frames per metric). */
export const SCREENER_METRICS = METRICS.filter(
  (m) => !m.hidden && m.tags.every((t) => t.taxonomy === "us-gaap"),
);
