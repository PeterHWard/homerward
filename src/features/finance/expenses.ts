import type {
  AccountSummary,
  CreditCardSummary,
  CreditCardTransactionRecord,
  TransactionRecord,
} from "./domain.js";

export const UNCATEGORIZED_FILTER_VALUE = "__uncategorized__";

export type PriceBucketId = "0-20" | "20-100" | "100-500" | "500+";

export interface PriceBucketDef {
  readonly id: PriceBucketId;
  readonly label: string;
  readonly minCentsInclusive: number;
  readonly maxCentsExclusive: number | null;
}

export const PRICE_BUCKETS: ReadonlyArray<PriceBucketDef> = [
  { id: "0-20", label: "$0 – $20", minCentsInclusive: 0, maxCentsExclusive: 2000 },
  {
    id: "20-100",
    label: "$20 – $100",
    minCentsInclusive: 2000,
    maxCentsExclusive: 10000,
  },
  {
    id: "100-500",
    label: "$100 – $500",
    minCentsInclusive: 10000,
    maxCentsExclusive: 50000,
  },
  {
    id: "500+",
    label: "$500+",
    minCentsInclusive: 50000,
    maxCentsExclusive: null,
  },
];

export type ExpenseSortField = "date" | "amount";
export type SortDirection = "desc" | "asc";

export interface ExpensesReportFilter {
  readonly from: string;
  readonly to: string;
  readonly isCustomDateRange: boolean;
  readonly search: string;
  readonly priceBuckets: ReadonlyArray<PriceBucketId>;
  readonly categories: ReadonlyArray<string>;
  readonly sort: ExpenseSortField;
  readonly dir: SortDirection;
}

export interface UnifiedExpenseItem {
  readonly transactionId: number;
  readonly date: string; // YYYY-MM-DD
  readonly description: string;
  readonly amountCents: number; // positive expense amount
  readonly category: string | null;
  readonly sourceType: "bank" | "credit_card";
  readonly sourceId: number;
  readonly sourceName: string;
}

export interface CategoryBreakdownItem {
  readonly category: string | null;
  readonly label: string;
  readonly totalCents: number;
  readonly count: number;
  readonly percent: number;
}

export interface ExpensesReportData {
  readonly filter: ExpensesReportFilter;
  readonly defaultFrom: string;
  readonly defaultTo: string;
  readonly items: ReadonlyArray<UnifiedExpenseItem>;
  readonly availableCategories: ReadonlyArray<string>;
  readonly totalExpenseCents: number;
  readonly bankExpenseCents: number;
  readonly creditCardExpenseCents: number;
  readonly averageExpenseCents: number;
  readonly categoryBreakdown: ReadonlyArray<CategoryBreakdownItem>;
}

export interface WeeklyExpensesVsBalancePoint {
  readonly weekStart: string; // YYYY-MM-DD (inclusive)
  readonly weekEnd: string; // YYYY-MM-DD (inclusive)
  readonly expenseCents: number;
  readonly bankBalanceCents: number;
}

export interface WeeklyExpensesVsBalanceSeries {
  readonly weeks: number;
  readonly points: ReadonlyArray<WeeklyExpensesVsBalancePoint>;
  readonly totalExpenseCents: number;
  readonly averageWeeklyExpenseCents: number;
  readonly latestBankBalanceCents: number;
  readonly maxExpenseCents: number;
  readonly minBankBalanceCents: number;
  readonly maxBankBalanceCents: number;
}

const formatLocalYmd = (d: Date): string => {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export const normalizeToYmd = (raw: string): string => {
  const trimmed = raw.trim();
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
  if (match) return match[1]!;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return trimmed;
  return formatLocalYmd(parsed);
};

export const getDefaultExpensesDateRange = (
  now: Date = new Date(),
): { readonly from: string; readonly to: string } => {
  const to = formatLocalYmd(now);
  const fromDate = new Date(
    now.getFullYear() - 1,
    now.getMonth(),
    now.getDate(),
  );
  return { from: formatLocalYmd(fromDate), to };
};

export const isSyntheticOpeningBalance = (
  txn: Pick<TransactionRecord, "description">,
): boolean => {
  const desc = txn.description.trim().toLowerCase();
  return desc === "opening balance" || desc === "opening balance (csv)";
};

const CC_PAYMENT_CATEGORY_REGEX =
  /^(?:credit\s*card\s*payments?|cc\s*payments?|card\s*payments?|debt\s*payments?)$/i;

const CC_PAYMENT_DESC_REGEX =
  /(?:credit\s*card\s*(?:pay|pmt|autopay|epay|bill)|card\s*(?:autopay|payment|pmt|epay)|(?:chase\s*credit|capital\s*one|amex|american\s*express|citi\s*card|discover\s*(?:card|e-?payment)|barclaycard|apple\s*card|sofi\s*credit)\b.*(?:pay|pmt|autopay|epay|bill|ach)|(?:autopay|online\s*payment|bill\s*pay).*(?:credit\s*card|amex|capital\s*one|chase\s*card|citi\s*card|discover))/i;

const CC_PAYMENT_NOTES_REGEX =
  /\b(?:credit\s*card\s*payments?|cc\s*payments?|card\s*payments?)\b/i;

const PAYMENT_WORD_REGEX = /\b(?:pay|payment|pmt|autopay|epay|billpay|ach)\b/i;

export const isBankCreditCardPayment = (
  txn: Pick<
    TransactionRecord,
    "amountCents" | "description" | "expensePrimaryCategory" | "isCreditCardPayment"
  > & { readonly notes?: string },
  trackedIssuers: ReadonlyArray<string> = [],
): boolean => {
  if (txn.amountCents >= 0) return false;
  if (txn.isCreditCardPayment) return true;
  if (
    txn.expensePrimaryCategory &&
    CC_PAYMENT_CATEGORY_REGEX.test(txn.expensePrimaryCategory.trim())
  ) {
    return true;
  }
  if (txn.notes && CC_PAYMENT_NOTES_REGEX.test(txn.notes)) {
    return true;
  }
  const desc = txn.description.trim();
  if (!desc) return false;
  if (CC_PAYMENT_DESC_REGEX.test(desc)) {
    return true;
  }
  if (trackedIssuers.length > 0 && PAYMENT_WORD_REGEX.test(desc)) {
    const lowerDesc = desc.toLowerCase();
    for (const issuer of trackedIssuers) {
      const normalizedIssuer = issuer.trim().toLowerCase();
      if (normalizedIssuer.length >= 3 && lowerDesc.includes(normalizedIssuer)) {
        return true;
      }
    }
  }
  return false;
};

const SELF_TRANSFER_CATEGORY_REGEX =
  /^(?:transfers?|internal\s*transfers?|account\s*transfers?|debt\s*payments?|credit\s*card\s*payments?)$/i;

const SELF_TRANSFER_DESC_REGEX =
  /\b(?:transfer|xfer|internal\s*transfer|online\s*transfer|ach\s*transfer|savings\s*transfer|checking\s*transfer|vault\s*transfer|to\s*savings|to\s*checking|from\s*savings|from\s*checking)\b/i;

export const isSuspectedBankSelfTransferText = (
  txn: Pick<
    TransactionRecord,
    "amountCents" | "description" | "expensePrimaryCategory" | "isCreditCardPayment"
  > & { readonly notes?: string },
  trackedIssuers: ReadonlyArray<string> = [],
): boolean => {
  if (txn.amountCents >= 0) return false;
  if (isBankCreditCardPayment(txn, trackedIssuers)) return true;
  if (
    txn.expensePrimaryCategory &&
    SELF_TRANSFER_CATEGORY_REGEX.test(txn.expensePrimaryCategory.trim())
  ) {
    return true;
  }
  if (SELF_TRANSFER_DESC_REGEX.test(txn.description.trim())) return true;
  if (
    txn.notes &&
    (/\bTRANSFER\b/i.test(txn.notes) || CC_PAYMENT_NOTES_REGEX.test(txn.notes))
  ) {
    return true;
  }
  return false;
};

export const isBankExpense = (
  txn: Pick<
    TransactionRecord,
    "amountCents" | "description" | "expensePrimaryCategory" | "isCreditCardPayment"
  > & { readonly transactionType?: TransactionRecord["transactionType"] },
  trackedIssuers: ReadonlyArray<string> = [],
): boolean =>
  txn.amountCents < 0 &&
  txn.transactionType !== "self-transfer" &&
  txn.transactionType !== "credit" &&
  !isSyntheticOpeningBalance(txn) &&
  !isBankCreditCardPayment(txn, trackedIssuers);

export const computeWeeklyExpensesVsBalance = (
  bankTransactions: ReadonlyArray<TransactionRecord>,
  creditCardTransactions: ReadonlyArray<CreditCardTransactionRecord>,
  trackedIssuers: ReadonlyArray<string>,
  options?: {
    readonly weeks?: number;
    readonly now?: Date;
    readonly initialBankBalanceCents?: number;
  },
): WeeklyExpensesVsBalanceSeries => {
  const weeks = Math.max(1, options?.weeks ?? 52);
  const now = options?.now ?? new Date();
  const anchorEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const buckets: Array<{
    readonly weekStart: string;
    readonly weekEnd: string;
    expenseCents: number;
    bankBalanceCents: number;
  }> = [];

  for (let i = weeks - 1; i >= 0; i -= 1) {
    const end = new Date(anchorEnd);
    end.setDate(end.getDate() - i * 7);
    const start = new Date(end);
    start.setDate(start.getDate() - 6);
    buckets.push({
      weekStart: formatLocalYmd(start),
      weekEnd: formatLocalYmd(end),
      expenseCents: 0,
      bankBalanceCents: 0,
    });
  }

  // Sort bank transactions by YYYY-MM-DD ascending for O(N + W) running balance scan
  const sortedBank = bankTransactions
    .map((t) => ({
      ymd: normalizeToYmd(t.occurredAt),
      amountCents: t.amountCents,
      expenseCents: isBankExpense(t, trackedIssuers)
        ? Math.abs(t.amountCents)
        : 0,
    }))
    .sort((a, b) => a.ymd.localeCompare(b.ymd));

  let bankIdx = 0;
  let runningBankBalance = options?.initialBankBalanceCents ?? 0;
  for (const bucket of buckets) {
    while (bankIdx < sortedBank.length && sortedBank[bankIdx]!.ymd <= bucket.weekEnd) {
      runningBankBalance += sortedBank[bankIdx]!.amountCents;
      bankIdx += 1;
    }
    bucket.bankBalanceCents = runningBankBalance;
  }

  // Accumulate weekly expenses from bank debits (excluding CC payments) and CC charges
  const firstStart = buckets[0]!.weekStart;
  const lastEnd = buckets[buckets.length - 1]!.weekEnd;

  const addExpenseToBucket = (ymd: string, expenseCents: number): void => {
    if (expenseCents <= 0 || ymd < firstStart || ymd > lastEnd) return;
    // Binary search for the bucket where weekStart <= ymd <= weekEnd
    let lo = 0;
    let hi = buckets.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const b = buckets[mid]!;
      if (ymd < b.weekStart) {
        hi = mid - 1;
      } else if (ymd > b.weekEnd) {
        lo = mid + 1;
      } else {
        b.expenseCents += expenseCents;
        return;
      }
    }
  };

  for (const bt of sortedBank) {
    if (bt.expenseCents > 0) {
      addExpenseToBucket(bt.ymd, bt.expenseCents);
    }
  }

  for (const ct of creditCardTransactions) {
    if (ct.amountCents > 0) {
      addExpenseToBucket(normalizeToYmd(ct.date), ct.amountCents);
    }
  }

  let totalExpenseCents = 0;
  let maxExpenseCents = 0;
  let minBankBalanceCents = Number.POSITIVE_INFINITY;
  let maxBankBalanceCents = Number.NEGATIVE_INFINITY;

  for (const b of buckets) {
    totalExpenseCents += b.expenseCents;
    if (b.expenseCents > maxExpenseCents) maxExpenseCents = b.expenseCents;
    if (b.bankBalanceCents < minBankBalanceCents) {
      minBankBalanceCents = b.bankBalanceCents;
    }
    if (b.bankBalanceCents > maxBankBalanceCents) {
      maxBankBalanceCents = b.bankBalanceCents;
    }
  }

  if (!Number.isFinite(minBankBalanceCents)) minBankBalanceCents = 0;
  if (!Number.isFinite(maxBankBalanceCents)) maxBankBalanceCents = 0;

  return {
    weeks,
    points: buckets,
    totalExpenseCents,
    averageWeeklyExpenseCents: Math.round(totalExpenseCents / weeks),
    latestBankBalanceCents: buckets[buckets.length - 1]?.bankBalanceCents ?? 0,
    maxExpenseCents,
    minBankBalanceCents,
    maxBankBalanceCents,
  };
};

const VALID_PRICE_BUCKET_IDS = new Set<string>(PRICE_BUCKETS.map((b) => b.id));

const isValidYmd = (raw: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(raw);

export const parseExpensesReportQuery = (
  searchParams: URLSearchParams,
  now: Date = new Date(),
): ExpensesReportFilter => {
  const defaults = getDefaultExpensesDateRange(now);
  const rawFrom = (searchParams.get("from") ?? "").trim();
  const rawTo = (searchParams.get("to") ?? "").trim();

  const from = isValidYmd(rawFrom) ? rawFrom : defaults.from;
  const to = isValidYmd(rawTo) ? rawTo : defaults.to;
  const isCustomDateRange = from !== defaults.from || to !== defaults.to;

  const search = (searchParams.get("q") ?? "").trim();

  const rawPrices = searchParams
    .getAll("price")
    .flatMap((v) => v.split(","))
    .map((v) => v.trim())
    .filter((v): v is PriceBucketId => VALID_PRICE_BUCKET_IDS.has(v));
  const priceBuckets = Array.from(new Set(rawPrices));

  const rawCategories = searchParams
    .getAll("category")
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
  const categories = Array.from(new Set(rawCategories));

  const rawSort = (searchParams.get("sort") ?? "").trim().toLowerCase();
  const sort: ExpenseSortField = rawSort === "amount" ? "amount" : "date";

  const rawDir = (searchParams.get("dir") ?? "").trim().toLowerCase();
  const dir: SortDirection = rawDir === "asc" ? "asc" : "desc";

  return {
    from,
    to,
    isCustomDateRange,
    search,
    priceBuckets,
    categories,
    sort,
    dir,
  };
};

/**
 * Builds the canonical URL for /finance/expenses, omitting all default values
 * so only active filters, search terms, custom date ranges, and non-default
 * sorts appear in the URL.
 */
export const buildExpensesReportUrl = (
  filter: ExpensesReportFilter,
  defaultFrom: string,
  defaultTo: string,
  overrides?: Partial<ExpensesReportFilter>,
): string => {
  const merged: ExpensesReportFilter = {
    ...filter,
    ...overrides,
  };
  const params = new URLSearchParams();

  if (merged.search.trim().length > 0) {
    params.set("q", merged.search.trim());
  }
  if (merged.from !== defaultFrom || merged.to !== defaultTo) {
    if (merged.from !== defaultFrom) params.set("from", merged.from);
    if (merged.to !== defaultTo) params.set("to", merged.to);
  }
  for (const bucket of merged.priceBuckets) {
    params.append("price", bucket);
  }
  for (const cat of merged.categories) {
    params.append("category", cat);
  }
  if (merged.sort !== "date") {
    params.set("sort", merged.sort);
  }
  if (merged.dir !== "desc") {
    params.set("dir", merged.dir);
  }

  const qs = params.toString();
  return qs ? `/finance/expenses?${qs}` : "/finance/expenses";
};

const matchesPriceBuckets = (
  amountCents: number,
  selected: ReadonlyArray<PriceBucketId>,
): boolean => {
  if (selected.length === 0) return true;
  return selected.some((id) => {
    const def = PRICE_BUCKETS.find((b) => b.id === id);
    if (!def) return false;
    if (amountCents < def.minCentsInclusive) return false;
    if (def.maxCentsExclusive !== null && amountCents >= def.maxCentsExclusive) {
      return false;
    }
    return true;
  });
};

const matchesCategories = (
  category: string | null,
  selected: ReadonlyArray<string>,
): boolean => {
  if (selected.length === 0) return true;
  if (!category || category.trim().length === 0) {
    return selected.includes(UNCATEGORIZED_FILTER_VALUE);
  }
  const lower = category.trim().toLowerCase();
  return selected.some((s) => s.toLowerCase() === lower);
};

export const buildExpensesReport = (params: {
  readonly bankTransactions: ReadonlyArray<TransactionRecord>;
  readonly creditCardTransactions: ReadonlyArray<CreditCardTransactionRecord>;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly creditCards: ReadonlyArray<CreditCardSummary>;
  readonly filter: ExpensesReportFilter;
  readonly now?: Date;
}): ExpensesReportData => {
  const now = params.now ?? new Date();
  const defaults = getDefaultExpensesDateRange(now);
  const { filter } = params;

  const accountMap = new Map(params.accounts.map((a) => [a.id, a]));
  const cardMap = new Map(params.creditCards.map((c) => [c.id, c]));
  const trackedIssuers = params.creditCards.map((c) => c.issuer);

  const allExpenses: UnifiedExpenseItem[] = [];
  const categorySet = new Set<string>();

  for (const bt of params.bankTransactions) {
    if (!isBankExpense(bt, trackedIssuers)) continue;
    const acct = accountMap.get(bt.accountId);
    const cat = bt.expensePrimaryCategory?.trim() || null;
    if (cat) categorySet.add(cat);
    allExpenses.push({
      transactionId: bt.transactionId,
      date: normalizeToYmd(bt.occurredAt),
      description: bt.description,
      amountCents: Math.abs(bt.amountCents),
      category: cat,
      sourceType: "bank",
      sourceId: bt.accountId,
      sourceName: acct
        ? `${acct.institutionName} — ${acct.name} (•••• ${acct.lastFour})`
        : `Account #${bt.accountId}`,
    });
  }

  for (const ct of params.creditCardTransactions) {
    if (ct.amountCents <= 0) continue;
    const card = cardMap.get(ct.creditCardId);
    const cat = ct.expensePrimaryCategory?.trim() || null;
    if (cat) categorySet.add(cat);
    allExpenses.push({
      transactionId: ct.transactionId,
      date: normalizeToYmd(ct.date),
      description: ct.description,
      amountCents: ct.amountCents,
      category: cat,
      sourceType: "credit_card",
      sourceId: ct.creditCardId,
      sourceName: card
        ? `${card.issuer} — ${card.name} (•••• ${card.lastFourDigits})`
        : `Card #${ct.creditCardId}`,
    });
  }

  const lowerSearch = filter.search.trim().toLowerCase();

  const filtered = allExpenses.filter((item) => {
    if (item.date < filter.from || item.date > filter.to) return false;
    if (lowerSearch && !item.description.toLowerCase().includes(lowerSearch)) {
      return false;
    }
    if (!matchesPriceBuckets(item.amountCents, filter.priceBuckets)) {
      return false;
    }
    if (!matchesCategories(item.category, filter.categories)) {
      return false;
    }
    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    if (filter.sort === "amount") {
      const diff =
        filter.dir === "asc"
          ? a.amountCents - b.amountCents
          : b.amountCents - a.amountCents;
      if (diff !== 0) return diff;
      const dateDiff = b.date.localeCompare(a.date);
      if (dateDiff !== 0) return dateDiff;
      return b.transactionId - a.transactionId;
    }

    const dateDiff =
      filter.dir === "asc"
        ? a.date.localeCompare(b.date)
        : b.date.localeCompare(a.date);
    if (dateDiff !== 0) return dateDiff;
    // Secondary sort: transaction ID descending
    return b.transactionId - a.transactionId;
  });

  let totalExpenseCents = 0;
  let bankExpenseCents = 0;
  let creditCardExpenseCents = 0;
  const breakdownMap = new Map<
    string,
    { category: string | null; label: string; totalCents: number; count: number }
  >();

  for (const item of sorted) {
    totalExpenseCents += item.amountCents;
    if (item.sourceType === "bank") {
      bankExpenseCents += item.amountCents;
    } else {
      creditCardExpenseCents += item.amountCents;
    }
    const key = item.category ? item.category.toLowerCase() : UNCATEGORIZED_FILTER_VALUE;
    const entry = breakdownMap.get(key);
    if (entry) {
      entry.totalCents += item.amountCents;
      entry.count += 1;
    } else {
      breakdownMap.set(key, {
        category: item.category,
        label: item.category ?? "Uncategorized",
        totalCents: item.amountCents,
        count: 1,
      });
    }
  }

  const categoryBreakdown: CategoryBreakdownItem[] = Array.from(
    breakdownMap.values(),
  )
    .sort((a, b) => b.totalCents - a.totalCents)
    .map((entry) => ({
      ...entry,
      percent:
        totalExpenseCents > 0
          ? Math.round((entry.totalCents / totalExpenseCents) * 1000) / 10
          : 0,
    }));

  const availableCategories = Array.from(categorySet).sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: "base" }),
  );

  return {
    filter,
    defaultFrom: defaults.from,
    defaultTo: defaults.to,
    items: sorted,
    availableCategories,
    totalExpenseCents,
    bankExpenseCents,
    creditCardExpenseCents,
    averageExpenseCents:
      sorted.length > 0 ? Math.round(totalExpenseCents / sorted.length) : 0,
    categoryBreakdown,
  };
};
