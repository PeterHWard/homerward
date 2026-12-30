import { Data } from "effect";

export type AccountType = "checking" | "savings";

export const STALE_THRESHOLD_DAYS = 7;
export const STALE_THRESHOLD_MS = STALE_THRESHOLD_DAYS * 24 * 60 * 60 * 1000;

export interface InstitutionRecord {
  readonly id: number;
  readonly name: string;
  readonly loginUrl: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface InstitutionSummary extends InstitutionRecord {
  readonly accountCount: number;
  readonly creditCardCount: number;
}

export interface CreateInstitutionInput {
  readonly name: string;
  readonly loginUrl?: string;
}

export interface UpdateInstitutionInput {
  readonly name: string;
  readonly loginUrl?: string;
}

export interface AccountRecord {
  readonly id: number;
  readonly name: string;
  readonly institutionId: number | null;
  readonly institutionName: string;
  readonly institutionLoginUrl: string;
  readonly lastFour: string;
  readonly accountType: AccountType;
  readonly openingBalanceCents: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface AccountSummary extends AccountRecord {
  readonly currentBalanceCents: number;
  readonly lastTransactionAt: string | null;
  readonly lastSyncedAt: string | null;
  readonly transactionCount: number;
}

export interface AccountViewModel extends AccountSummary {
  readonly isStale: boolean;
  readonly daysSinceLastTransaction: number | null;
}

export interface BankCardGroup {
  readonly institutionId: number | null;
  readonly institutionName: string;
  readonly loginUrl: string;
  readonly accounts: ReadonlyArray<AccountViewModel>;
  readonly totalBalanceCents: number;
  readonly latestBalanceAt: string | null;
  readonly staleAccountCount: number;
}

export interface DashboardSummary {
  readonly totalBalanceCents: number;
  readonly checkingBalanceCents: number;
  readonly savingsBalanceCents: number;
  readonly totalAccounts: number;
  readonly staleAccounts: number;
  readonly bankCards: ReadonlyArray<BankCardGroup>;
  readonly totalCreditCardBalanceCents: number;
  readonly totalCreditCards: number;
  readonly staleCreditCards: number;
  readonly issuerCards: ReadonlyArray<IssuerCardGroup>;
}

export type BankTransactionType = "credit" | "payment" | "self-transfer";

export interface SelfTransferRecord {
  readonly id: number;
  readonly fromTransactionId: number;
  readonly toTransactionId: number;
  readonly description: string;
  readonly createdAt: string;
}

export interface SelfTransferCandidate {
  readonly transactionId: number;
  readonly sourceType: "bank" | "credit_card";
  readonly sourceId: number;
  readonly sourceName: string;
  readonly date: string;
  readonly amountCents: number;
  readonly description: string;
}

export interface TransactionRecord {
  readonly id: number;
  readonly transactionId: number;
  readonly accountId: number;
  readonly occurredAt: string;
  readonly amountCents: number;
  readonly balanceCents: number | null;
  readonly sortOrder?: number;
  readonly description: string;
  readonly notes: string;
  readonly expensePrimaryCategory: string | null;
  readonly transactionType: BankTransactionType;
  readonly isCreditCardPayment: boolean;
  readonly datasource: string;
  readonly institutionId: number | null;
  readonly importId: string | null;
  readonly createdAt: string;
}

export interface TransactionImportRecord {
  readonly importId: string;
  readonly accountId: number;
  readonly filename: string;
  readonly importedAt: string;
  readonly transactionCount: number;
}

export interface TransactionWithRunningBalance extends TransactionRecord {
  readonly runningBalanceCents: number;
}

export interface CreateAccountInput {
  readonly name: string;
  readonly institutionId?: number;
  readonly institutionName?: string;
  readonly lastFour: string;
  readonly accountType: string;
}

export interface UpdateAccountInput {
  readonly name: string;
  readonly institutionId?: number;
  readonly institutionName?: string;
  readonly lastFour: string;
  readonly accountType: string;
}

export interface CreateTransactionInput {
  readonly accountId: number;
  readonly occurredAt: string;
  readonly amountDollars: string;
  readonly direction?: "credit" | "debit" | "signed";
  readonly transactionType?: BankTransactionType;
  readonly description: string;
  readonly notes?: string;
  readonly expensePrimaryCategory?: string | null;
}

export interface ImportCsvInput {
  readonly accountId: number;
  readonly csvText: string;
  readonly filename?: string;
  readonly includePending?: boolean;
  readonly seedOpeningBalance?: boolean;
  readonly isCurrent?: boolean;
}

export interface ImportCsvResult {
  readonly importId: string | null;
  readonly importedCount: number;
  readonly skippedDuplicateCount: number;
  readonly skippedPendingCount: number;
  readonly skippedOtherStatusCount: number;
  readonly seededOpeningBalanceCents: number | null;
}

export type StagingRowDecision = "pending" | "keep" | "drop";

export interface StagedImportRecord {
  readonly stagingId: string;
  readonly accountId: number;
  readonly filename: string;
  readonly seedOpeningBalance: boolean;
  readonly isCurrent: boolean;
  readonly skippedPendingCount: number;
  readonly skippedOtherStatusCount: number;
  readonly expectedBalanceCents: number | null;
  readonly expectedBalanceAt: string | null;
  readonly createdAt: string;
}

export interface StagedImportRowRecord {
  readonly id: number;
  readonly stagingId: string;
  readonly rowOrder: number;
  readonly csvRowNumber: number;
  readonly occurredAt: string;
  readonly amountCents: number;
  readonly description: string;
  readonly notes: string;
  readonly expensePrimaryCategory: string | null;
  readonly transactionType: BankTransactionType;
  readonly currentBalanceCents: number | null;
  readonly isSuspectedDuplicate: boolean;
  readonly isSuspectedSelfTransfer: boolean;
  readonly linkedTransactionId: number | null;
  readonly decision: StagingRowDecision;
}

export interface StagedDuplicateReviewItem {
  readonly row: StagedImportRowRecord;
  readonly matchingExisting: ReadonlyArray<TransactionRecord>;
}

export interface StagedSelfTransferReviewItem {
  readonly row: StagedImportRowRecord;
  readonly candidates: ReadonlyArray<SelfTransferCandidate>;
}

export interface ExistingBalanceWarning {
  readonly existingSumCents: number;
  readonly expectedExistingBalanceCents: number;
  readonly discrepancyCents: number;
  readonly referenceDate: string;
  readonly message: string;
}

export interface MisalignedTransactionInfo {
  readonly csvRowNumber: number;
  readonly occurredAt: string;
  readonly description: string;
  readonly amountCents: number;
  readonly computedBalanceCents: number;
  readonly csvCurrentBalanceCents: number;
  readonly discrepancyCents: number;
}

export interface BalanceValidationSummary {
  readonly existingBalanceCents: number;
  readonly existingBalanceWarning: ExistingBalanceWarning | null;
  readonly seededOpeningBalanceCents: number | null;
  readonly keptCsvSumCents: number;
  readonly projectedBalanceCents: number;
  readonly expectedCsvBalanceCents: number | null;
  readonly expectedCsvBalanceAt: string | null;
  readonly discrepancyCents: number | null;
  readonly isBalanced: boolean;
  readonly oldestMisalignedTransaction: MisalignedTransactionInfo | null;
  readonly internalBalanceMismatches: ReadonlyArray<{
    readonly csvRowNumber: number;
    readonly occurredAt: string;
    readonly expectedCents: number;
    readonly actualCents: number;
  }>;
}

export interface StagedImportReviewData {
  readonly staging: StagedImportRecord;
  readonly account: AccountViewModel;
  readonly rows: ReadonlyArray<StagedImportRowRecord>;
  readonly duplicates: ReadonlyArray<StagedDuplicateReviewItem>;
  readonly selfTransfers: ReadonlyArray<StagedSelfTransferReviewItem>;
  readonly pendingDuplicateCount: number;
  readonly keptRowCount: number;
  readonly droppedRowCount: number;
  readonly balanceValidation: BalanceValidationSummary;
}

// --- Credit Cards ---

export interface CreditCardRecord {
  readonly id: number;
  readonly name: string;
  readonly institutionId: number | null;
  readonly issuer: string;
  readonly issuerLoginUrl: string;
  readonly lastFourDigits: string;
  readonly openingBalanceCents: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreditCardSummary extends CreditCardRecord {
  readonly currentBalanceCents: number;
  readonly lastTransactionAt: string | null;
  readonly lastSyncedAt: string | null;
  readonly transactionCount: number;
}

export interface CreditCardViewModel extends CreditCardSummary {
  readonly isStale: boolean;
  readonly daysSinceLastTransaction: number | null;
}

export interface IssuerCardGroup {
  readonly institutionId: number | null;
  readonly issuer: string;
  readonly loginUrl: string;
  readonly cards: ReadonlyArray<CreditCardViewModel>;
  readonly totalBalanceCents: number;
  readonly latestBalanceAt: string | null;
  readonly staleCardCount: number;
}

export interface CreditCardTransactionRecord {
  readonly id: number;
  readonly creditCardId: number;
  readonly transactionId: number;
  readonly amountCents: number;
  readonly balanceCents: number | null;
  readonly sortOrder?: number;
  readonly expensePrimaryCategory: string | null;
  readonly description: string;
  readonly date: string;
  readonly postedDate: string | null;
  readonly datasource: string;
  readonly institutionId: number | null;
  readonly importId: string | null;
  readonly createdAt: string;
}

export interface AdjustmentTransactionRecord {
  readonly id: number;
  readonly transactionId: number;
  readonly accountType: "bank" | "credit_card";
  readonly accountId: number;
  readonly occurredAt: string;
  readonly isInitial: boolean;
  readonly description: string;
  readonly amountCents: number;
  readonly balanceCents: number;
  readonly sortOrder?: number;
  readonly datasource: string;
  readonly institutionId: number | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface RepairTimelineEntry {
  readonly kind: "bank" | "credit_card" | "adjustment";
  readonly isInitial: boolean;
  readonly id: number;
  readonly transactionId: number;
  readonly date: string; // YYYY-MM-DD
  readonly sortOrder: number;
  readonly description: string;
  readonly amountCents: number;
  readonly balanceCents: number | null;
}

export interface BalanceDiscrepancyPair {
  readonly prev: RepairTimelineEntry;
  readonly next: RepairTimelineEntry;
  readonly expectedNextBalanceCents: number;
  readonly actualNextBalanceCents: number;
  readonly gapCents: number;
  readonly sameDate: boolean;
}

export interface AccountRepairIssue {
  readonly type: "unreconciled_balance";
  readonly title: string;
  readonly summary: string;
  readonly deltaCents: number;
  readonly discrepancyPairCount: number;
}

export interface AccountRepairCard {
  readonly accountType: "bank" | "credit_card";
  readonly accountId: number;
  readonly name: string;
  readonly institutionName: string;
  readonly lastFour: string;
  readonly currentBalanceCents: number;
  readonly computedBalanceCents: number;
  readonly latestStoredBalanceCents: number;
  readonly deltaCents: number;
  readonly transactionCount: number;
  readonly issues: ReadonlyArray<AccountRepairIssue>;
}

export interface AccountDiagnosisResult {
  readonly card: AccountRepairCard;
  readonly timeline: ReadonlyArray<RepairTimelineEntry>;
  readonly discrepancyPairs: ReadonlyArray<BalanceDiscrepancyPair>;
}

export const dayBeforeYmd = (dateStr: string): string => {
  const ymd = dateStr.slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!match) return ymd;
  const d = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) - 1),
  );
  return d.toISOString().slice(0, 10);
};

export interface CreditCardTransactionWithRunningBalance
  extends CreditCardTransactionRecord {
  readonly runningBalanceCents: number;
}

export interface CreditCardImportRecord {
  readonly importId: string;
  readonly creditCardId: number;
  readonly filename: string;
  readonly importedAt: string;
  readonly transactionCount: number;
}

export interface CreateCreditCardInput {
  readonly name: string;
  readonly institutionId?: number;
  readonly issuer?: string;
  readonly lastFourDigits: string;
}

export interface UpdateCreditCardInput {
  readonly name: string;
  readonly institutionId?: number;
  readonly issuer?: string;
  readonly lastFourDigits: string;
}

export interface CreateCreditCardTransactionInput {
  readonly creditCardId: number;
  readonly date: string;
  readonly postedDate?: string | null;
  readonly amountDollars: string;
  readonly direction?: "debit" | "credit" | "signed";
  readonly description: string;
  readonly expensePrimaryCategory?: string | null;
}

export interface ImportCreditCardCsvInput {
  readonly creditCardId: number;
  readonly csvText: string;
  readonly filename?: string;
  readonly expectedBalanceDollars?: string;
  readonly isCurrent?: boolean;
}

export interface ImportCreditCardCsvResult {
  readonly importId: string | null;
  readonly importedCount: number;
  readonly skippedDuplicateCount: number;
}

export interface StagedCreditCardImportRecord {
  readonly stagingId: string;
  readonly creditCardId: number;
  readonly filename: string;
  readonly isCurrent: boolean;
  readonly expectedBalanceCents: number | null;
  readonly createdAt: string;
}

export interface StagedCreditCardImportRowRecord {
  readonly id: number;
  readonly stagingId: string;
  readonly rowOrder: number;
  readonly csvRowNumber: number;
  readonly date: string;
  readonly postedDate: string | null;
  readonly cardNo: string;
  readonly amountCents: number;
  readonly description: string;
  readonly expensePrimaryCategory: string | null;
  readonly isSuspectedDuplicate: boolean;
  readonly isSuspectedSelfTransfer: boolean;
  readonly linkedTransactionId: number | null;
  readonly decision: StagingRowDecision;
}

export interface StagedCreditCardDuplicateReviewItem {
  readonly row: StagedCreditCardImportRowRecord;
  readonly matchingExisting: ReadonlyArray<CreditCardTransactionRecord>;
}

export interface StagedCreditCardSelfTransferReviewItem {
  readonly row: StagedCreditCardImportRowRecord;
  readonly candidates: ReadonlyArray<SelfTransferCandidate>;
}

export interface CreditCardBalanceValidationSummary {
  readonly existingBalanceCents: number;
  readonly keptCsvSumCents: number;
  readonly projectedBalanceCents: number;
  readonly expectedBalanceCents: number | null;
  readonly discrepancyCents: number | null;
  readonly isBalanced: boolean;
  readonly mismatchedCardNoCount: number;
}

export interface StagedCreditCardImportReviewData {
  readonly staging: StagedCreditCardImportRecord;
  readonly card: CreditCardViewModel;
  readonly rows: ReadonlyArray<StagedCreditCardImportRowRecord>;
  readonly duplicates: ReadonlyArray<StagedCreditCardDuplicateReviewItem>;
  readonly selfTransfers: ReadonlyArray<StagedCreditCardSelfTransferReviewItem>;
  readonly pendingDuplicateCount: number;
  readonly keptRowCount: number;
  readonly droppedRowCount: number;
  readonly balanceValidation: CreditCardBalanceValidationSummary;
}

export class FinanceValidationError extends Data.TaggedError(
  "FinanceValidationError",
)<{
  readonly message: string;
}> {}

export class FinanceNotFoundError extends Data.TaggedError(
  "FinanceNotFoundError",
)<{
  readonly message: string;
}> {}

export class FinanceConflictError extends Data.TaggedError(
  "FinanceConflictError",
)<{
  readonly message: string;
}> {}

export class FinanceRepositoryError extends Data.TaggedError(
  "FinanceRepositoryError",
)<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export type FinanceError =
  | FinanceValidationError
  | FinanceNotFoundError
  | FinanceConflictError
  | FinanceRepositoryError;

export const parseAccountType = (raw: string): AccountType | null => {
  const normalized = raw.trim().toLowerCase();
  if (normalized === "checking" || normalized === "savings") {
    return normalized;
  }
  return null;
};

export const normalizeLastFour = (raw: string): string | null => {
  const trimmed = raw.trim();
  return /^\d{4}$/.test(trimmed) ? trimmed : null;
};

/**
 * Parses a currency string like "1250.50", "-42.10", "$1,200.00" into integer cents.
 */
export const parseDollarsToCents = (raw: string): number | null => {
  const cleaned = raw.trim().replace(/[$,\s]/g, "");
  if (!cleaned) return null;
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(cleaned)) {
    return null;
  }
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;
  const cents = Math.round(num * 100);
  if (!Number.isSafeInteger(cents)) return null;
  return cents;
};

export const normalizeIsoTimestamp = (
  raw: string | undefined,
  fallbackNow: Date = new Date(),
): string | null => {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) {
    return fallbackNow.toISOString();
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed.toISOString();
};

const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export const parseTimestampMs = (value: string): number => {
  const trimmed = value.trim();
  const match = DATE_ONLY_REGEX.exec(trimmed);
  if (match) {
    return new Date(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
    ).getTime();
  }
  return Date.parse(trimmed);
};

export const computeAccountStaleness = (
  lastTransactionAt: string | null,
  now: Date = new Date(),
): { readonly isStale: boolean; readonly daysSinceLastTransaction: number | null } => {
  if (!lastTransactionAt) {
    return { isStale: false, daysSinceLastTransaction: null };
  }
  const parsed = parseTimestampMs(lastTransactionAt);
  if (Number.isNaN(parsed)) {
    return { isStale: false, daysSinceLastTransaction: null };
  }
  const diffMs = now.getTime() - parsed;
  const days = Math.max(0, Math.floor(diffMs / (24 * 60 * 60 * 1000)));
  return {
    isStale: diffMs > STALE_THRESHOLD_MS,
    daysSinceLastTransaction: days,
  };
};

export const toAccountViewModel = (
  account: AccountSummary,
  now: Date = new Date(),
): AccountViewModel => {
  const staleness = computeAccountStaleness(
    account.lastSyncedAt ?? account.lastTransactionAt,
    now,
  );
  return {
    ...account,
    isStale: staleness.isStale,
    daysSinceLastTransaction: staleness.daysSinceLastTransaction,
  };
};

export const toCreditCardViewModel = (
  card: CreditCardSummary,
  now: Date = new Date(),
): CreditCardViewModel => {
  const staleness = computeAccountStaleness(
    card.lastSyncedAt ?? card.lastTransactionAt,
    now,
  );
  return {
    ...card,
    isStale: staleness.isStale,
    daysSinceLastTransaction: staleness.daysSinceLastTransaction,
  };
};

export const buildDashboardSummary = (
  accounts: ReadonlyArray<AccountSummary>,
  options?: {
    readonly creditCards?: ReadonlyArray<CreditCardSummary>;
    readonly now?: Date;
    readonly search?: string;
    readonly staleOnly?: boolean;
  },
): DashboardSummary => {
  const now = options?.now ?? new Date();
  const query = (options?.search ?? "").trim().toLowerCase();
  const staleOnly = options?.staleOnly === true;

  const allViews = accounts.map((a) => toAccountViewModel(a, now));

  const filtered = allViews.filter((a) => {
    if (staleOnly && !a.isStale) return false;
    if (!query) return true;
    return (
      a.name.toLowerCase().includes(query) ||
      a.institutionName.toLowerCase().includes(query) ||
      a.lastFour.includes(query) ||
      a.accountType.includes(query)
    );
  });

  const groupMap = new Map<
    string,
    {
      institutionId: number | null;
      institutionName: string;
      loginUrl: string;
      accounts: AccountViewModel[];
      totalBalanceCents: number;
      latestBalanceAt: string | null;
      staleAccountCount: number;
    }
  >();

  for (const acc of filtered) {
    const key = acc.institutionName.toLowerCase();
    let group = groupMap.get(key);
    if (!group) {
      group = {
        institutionId: acc.institutionId,
        institutionName: acc.institutionName,
        loginUrl: acc.institutionLoginUrl,
        accounts: [],
        totalBalanceCents: 0,
        latestBalanceAt: null,
        staleAccountCount: 0,
      };
      groupMap.set(key, group);
    }
    group.accounts.push(acc);
    group.totalBalanceCents += acc.currentBalanceCents;
    if (acc.isStale) {
      group.staleAccountCount += 1;
    }
    const effectiveTimestamp = acc.lastSyncedAt ?? acc.lastTransactionAt;
    if (effectiveTimestamp) {
      if (
        !group.latestBalanceAt ||
        parseTimestampMs(effectiveTimestamp) >
          parseTimestampMs(group.latestBalanceAt)
      ) {
        group.latestBalanceAt = effectiveTimestamp;
      }
    }
  }

  const bankCards: BankCardGroup[] = Array.from(groupMap.values())
    .sort((a, b) =>
      a.institutionName.localeCompare(b.institutionName, undefined, {
        sensitivity: "base",
      }),
    )
    .map((g) => ({
      ...g,
      accounts: [...g.accounts].sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
      ),
    }));

  let totalBalanceCents = 0;
  let checkingBalanceCents = 0;
  let savingsBalanceCents = 0;
  let staleAccounts = 0;

  for (const acc of allViews) {
    totalBalanceCents += acc.currentBalanceCents;
    if (acc.accountType === "checking") {
      checkingBalanceCents += acc.currentBalanceCents;
    } else {
      savingsBalanceCents += acc.currentBalanceCents;
    }
    if (acc.isStale) {
      staleAccounts += 1;
    }
  }

  const allCardViews = (options?.creditCards ?? []).map((c) =>
    toCreditCardViewModel(c, now),
  );
  const filteredCards = allCardViews.filter((c) => {
    if (staleOnly && !c.isStale) return false;
    if (!query) return true;
    return (
      c.name.toLowerCase().includes(query) ||
      c.issuer.toLowerCase().includes(query) ||
      c.lastFourDigits.includes(query) ||
      "credit card".includes(query)
    );
  });

  const issuerMap = new Map<
    string,
    {
      institutionId: number | null;
      issuer: string;
      loginUrl: string;
      cards: CreditCardViewModel[];
      totalBalanceCents: number;
      latestBalanceAt: string | null;
      staleCardCount: number;
    }
  >();

  for (const card of filteredCards) {
    const key = card.issuer.toLowerCase();
    let group = issuerMap.get(key);
    if (!group) {
      group = {
        institutionId: card.institutionId,
        issuer: card.issuer,
        loginUrl: card.issuerLoginUrl,
        cards: [],
        totalBalanceCents: 0,
        latestBalanceAt: null,
        staleCardCount: 0,
      };
      issuerMap.set(key, group);
    }
    group.cards.push(card);
    group.totalBalanceCents += card.currentBalanceCents;
    if (card.isStale) {
      group.staleCardCount += 1;
    }
    const effectiveTimestamp = card.lastSyncedAt ?? card.lastTransactionAt;
    if (effectiveTimestamp) {
      if (
        !group.latestBalanceAt ||
        parseTimestampMs(effectiveTimestamp) >
          parseTimestampMs(group.latestBalanceAt)
      ) {
        group.latestBalanceAt = effectiveTimestamp;
      }
    }
  }

  const issuerCards: IssuerCardGroup[] = Array.from(issuerMap.values())
    .sort((a, b) =>
      a.issuer.localeCompare(b.issuer, undefined, { sensitivity: "base" }),
    )
    .map((g) => ({
      ...g,
      cards: [...g.cards].sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
      ),
    }));

  let totalCreditCardBalanceCents = 0;
  let staleCreditCards = 0;
  for (const card of allCardViews) {
    totalCreditCardBalanceCents += card.currentBalanceCents;
    if (card.isStale) {
      staleCreditCards += 1;
    }
  }

  return {
    totalBalanceCents,
    checkingBalanceCents,
    savingsBalanceCents,
    totalAccounts: allViews.length,
    staleAccounts,
    bankCards,
    totalCreditCardBalanceCents,
    totalCreditCards: allCardViews.length,
    staleCreditCards,
    issuerCards,
  };
};

/**
 * Computes running balance from oldest -> newest, then returns transactions newest -> oldest.
 */
export const withRunningBalances = (
  transactions: ReadonlyArray<TransactionRecord>,
  openingBalanceCents = 0,
): ReadonlyArray<TransactionWithRunningBalance> => {
  const ascending = [...transactions].sort((a, b) => {
    const tDiff =
      parseTimestampMs(a.occurredAt) - parseTimestampMs(b.occurredAt);
    if (tDiff !== 0) return tDiff;
    return a.id - b.id;
  });

  let running = openingBalanceCents;
  const computed: TransactionWithRunningBalance[] = ascending.map((txn) => {
    running += txn.amountCents;
    return { ...txn, runningBalanceCents: running };
  });

  return computed.reverse();
};

export const withCreditCardRunningBalances = (
  transactions: ReadonlyArray<CreditCardTransactionRecord>,
  openingBalanceCents = 0,
): ReadonlyArray<CreditCardTransactionWithRunningBalance> => {
  const ascending = [...transactions].sort((a, b) => {
    const tDiff = parseTimestampMs(a.date) - parseTimestampMs(b.date);
    if (tDiff !== 0) return tDiff;
    return a.id - b.id;
  });

  let running = openingBalanceCents;
  const computed: CreditCardTransactionWithRunningBalance[] = ascending.map(
    (txn) => {
      running += txn.amountCents;
      return { ...txn, runningBalanceCents: running };
    },
  );

  return computed.reverse();
};
