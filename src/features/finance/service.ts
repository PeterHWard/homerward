import { randomUUID } from "node:crypto";
import { Context, Effect, Layer } from "effect";
import {
  CsvParseError,
  parseBankCsv,
  parseCreditCardCsv,
  type ParsedCreditCardCsvTransaction,
  type ParsedCsvTransaction,
} from "./csv.js";
import {
  type AccountDiagnosisResult,
  type AccountRepairCard,
  type AccountRepairIssue,
  type AccountSummary,
  type AccountViewModel,
  type AdjustmentTransactionRecord,
  type BalanceDiscrepancyPair,
  type BalanceValidationSummary,
  type BankTransactionType,
  buildDashboardSummary,
  type CreateAccountInput,
  type CreateCreditCardInput,
  type CreateCreditCardTransactionInput,
  type CreateInstitutionInput,
  type CreateTransactionInput,
  type CreditCardBalanceValidationSummary,
  type CreditCardImportRecord,
  type CreditCardSummary,
  type CreditCardTransactionRecord,
  type CreditCardTransactionWithRunningBalance,
  type CreditCardViewModel,
  type DashboardSummary,
  type ExistingBalanceWarning,
  type FinanceError,
  FinanceNotFoundError,
  FinanceValidationError,
  type ImportCreditCardCsvInput,
  type ImportCreditCardCsvResult,
  type ImportCsvInput,
  type ImportCsvResult,
  type InstitutionRecord,
  type InstitutionSummary,
  type MisalignedTransactionInfo,
  normalizeIsoTimestamp,
  normalizeLastFour,
  type RepairTimelineEntry,
  parseAccountType,
  parseDollarsToCents,
  parseTimestampMs,
  type SelfTransferCandidate,
  type SelfTransferRecord,
  type StagedCreditCardDuplicateReviewItem,
  type StagedCreditCardImportRecord,
  type StagedCreditCardImportReviewData,
  type StagedCreditCardImportRowRecord,
  type StagedCreditCardSelfTransferReviewItem,
  type StagedDuplicateReviewItem,
  type StagedImportRecord,
  type StagedImportReviewData,
  type StagedImportRowRecord,
  type StagedSelfTransferReviewItem,
  toAccountViewModel,
  toCreditCardViewModel,
  type TransactionImportRecord,
  type TransactionRecord,
  type TransactionWithRunningBalance,
  type UpdateAccountInput,
  type UpdateCreditCardInput,
  type UpdateInstitutionInput,
  withCreditCardRunningBalances,
  withRunningBalances,
} from "./domain.js";
import {
  buildExpensesReport,
  computeWeeklyExpensesVsBalance,
  type ExpensesReportData,
  type ExpensesReportFilter,
  isSuspectedBankSelfTransferText,
  type WeeklyExpensesVsBalanceSeries,
} from "./expenses.js";
import {
  buildDefaultIncomeSources,
  computeQuarterlyProjection,
  deriveLookbackBaseline,
  type LookbackBaseline,
  normalizeHorizonYears,
  normalizeLookbackMonths,
  type ProjectionConfig,
  type ProjectionHorizonYears,
  type ProjectionIncomeSourceConfig,
  type ProjectionOneOff,
  type ProjectionResult,
  type ProjectionUserOption,
  type SavedProjectionRecord,
} from "./projections.js";
import { FinanceRepository } from "./repository.js";

export interface AccountDetailData {
  readonly account: AccountViewModel;
  readonly transactions: ReadonlyArray<TransactionWithRunningBalance>;
  readonly imports: ReadonlyArray<TransactionImportRecord>;
  readonly categories: ReadonlyArray<string>;
  readonly linkedTransactionIds: ReadonlySet<number>;
  readonly institutions: ReadonlyArray<InstitutionSummary>;
}

export interface CreditCardDetailData {
  readonly card: CreditCardViewModel;
  readonly transactions: ReadonlyArray<CreditCardTransactionWithRunningBalance>;
  readonly imports: ReadonlyArray<CreditCardImportRecord>;
  readonly categories: ReadonlyArray<string>;
  readonly linkedTransactionIds: ReadonlySet<number>;
  readonly institutions: ReadonlyArray<InstitutionSummary>;
}

export interface UnifiedTransactionGridItem {
  readonly transactionId: number;
  readonly rowId: number;
  readonly sourceType: "bank" | "credit_card";
  readonly sourceId: number;
  readonly sourceName: string;
  readonly date: string; // YYYY-MM-DD
  readonly rawOccurredAt: string;
  readonly postedDate: string | null;
  readonly description: string;
  readonly notes: string;
  readonly amountCents: number;
  readonly category: string | null;
  readonly transactionType: BankTransactionType | "charge" | "adjustment";
  readonly canEditType: boolean;
  readonly canEditCategory: boolean;
  readonly isLinked: boolean;
  readonly linkedTransactionId: number | null;
  readonly datasource: string;
  readonly runningBalanceCents: number;
}

export interface UnifiedTransactionsGridData {
  readonly items: ReadonlyArray<UnifiedTransactionGridItem>;
  readonly startingBalanceCents: number;
  readonly computedEndingBalanceCents: number;
  readonly postRangeBalanceCents: number;
  readonly balanceDeltaCents: number;
}

export interface TransactionDetailModalData {
  readonly item: UnifiedTransactionGridItem;
  readonly linkedTransfer: SelfTransferRecord | null;
  readonly linkedCounterpart: SelfTransferCandidate | null;
  readonly candidates: ReadonlyArray<SelfTransferCandidate>;
  readonly categories: ReadonlyArray<string>;
}

export interface StagedAutoLinkPairView {
  readonly id: number;
  readonly from: SelfTransferCandidate;
  readonly to: SelfTransferCandidate;
  readonly description: string;
  readonly dateDiffDays: number;
  readonly vetoed: boolean;
}

export interface StagedAutoLinkReviewData {
  readonly stagingId: string;
  readonly pairs: ReadonlyArray<StagedAutoLinkPairView>;
  readonly approvedCount: number;
  readonly vetoedCount: number;
}

export interface FinanceServiceApi {
  readonly listInstitutions: () => Effect.Effect<
    ReadonlyArray<InstitutionSummary>,
    FinanceError
  >;
  readonly createInstitution: (
    input: CreateInstitutionInput,
  ) => Effect.Effect<InstitutionRecord, FinanceError>;
  readonly updateInstitution: (
    id: number,
    input: UpdateInstitutionInput,
  ) => Effect.Effect<InstitutionRecord, FinanceError>;
  readonly deleteInstitution: (id: number) => Effect.Effect<void, FinanceError>;
  readonly getDashboard: (options?: {
    readonly search?: string;
    readonly staleOnly?: boolean;
    readonly now?: Date;
  }) => Effect.Effect<DashboardSummary, FinanceError>;
  readonly listAccounts: () => Effect.Effect<
    ReadonlyArray<AccountSummary>,
    FinanceError
  >;
  readonly listExpenseCategories: () => Effect.Effect<
    ReadonlyArray<string>,
    FinanceError
  >;
  readonly getAccountDetail: (
    id: number,
    now?: Date,
  ) => Effect.Effect<AccountDetailData, FinanceError>;
  readonly createAccount: (
    input: CreateAccountInput,
  ) => Effect.Effect<AccountSummary, FinanceError>;
  readonly updateAccount: (
    id: number,
    input: UpdateAccountInput,
  ) => Effect.Effect<AccountSummary, FinanceError>;
  readonly deleteAccount: (id: number) => Effect.Effect<void, FinanceError>;
  readonly createTransaction: (
    input: CreateTransactionInput,
  ) => Effect.Effect<TransactionRecord, FinanceError>;
  readonly updateBankTransactionCategory: (
    accountId: number,
    transactionRowId: number,
    category: string | null,
  ) => Effect.Effect<TransactionRecord, FinanceError>;
  readonly updateBankTransactionType: (
    accountId: number,
    transactionRowId: number,
    transactionType: BankTransactionType,
  ) => Effect.Effect<TransactionRecord, FinanceError>;
  readonly listSelfTransfers: () => Effect.Effect<
    ReadonlyArray<SelfTransferRecord>,
    FinanceError
  >;
  readonly importTransactionsCsv: (
    input: ImportCsvInput,
  ) => Effect.Effect<ImportCsvResult, FinanceError>;
  readonly stageTransactionsCsv: (
    input: ImportCsvInput,
    now?: Date,
  ) => Effect.Effect<StagedImportReviewData, FinanceError>;
  readonly getStagedImportReview: (
    accountId: number,
    stagingId: string,
    now?: Date,
  ) => Effect.Effect<StagedImportReviewData, FinanceError>;
  readonly setStagedRowDecision: (
    accountId: number,
    stagingId: string,
    rowId: number,
    decision: "keep" | "drop",
    now?: Date,
  ) => Effect.Effect<StagedImportReviewData, FinanceError>;
  readonly setStagedRowSelfTransfer: (
    accountId: number,
    stagingId: string,
    rowId: number,
    params: {
      readonly transactionType: BankTransactionType;
      readonly linkedTransactionId: number | null;
    },
    now?: Date,
  ) => Effect.Effect<StagedImportReviewData, FinanceError>;
  readonly commitStagedImport: (
    accountId: number,
    stagingId: string,
    options?: {
      readonly allowBalanceMismatch?: boolean;
      readonly forceUpload?: boolean;
      readonly isCurrent?: boolean;
    },
  ) => Effect.Effect<ImportCsvResult, FinanceError>;
  readonly markAccountSynced: (
    accountId: number,
    now?: Date,
  ) => Effect.Effect<AccountViewModel, FinanceError>;
  readonly reconcileAccountBalance: (
    accountId: number,
    targetBalanceDollars: string,
    now?: Date,
  ) => Effect.Effect<AccountViewModel, FinanceError>;
  readonly cancelStagedImport: (
    accountId: number,
    stagingId: string,
  ) => Effect.Effect<void, FinanceError>;
  readonly undoImport: (
    accountId: number,
    importId: string,
  ) => Effect.Effect<{ readonly deletedTransactionCount: number }, FinanceError>;
  readonly deleteTransaction: (
    accountId: number,
    transactionId: number,
  ) => Effect.Effect<void, FinanceError>;

  // --- Credit Cards ---
  readonly listCreditCards: () => Effect.Effect<
    ReadonlyArray<CreditCardSummary>,
    FinanceError
  >;
  readonly getCreditCardDetail: (
    id: number,
    now?: Date,
  ) => Effect.Effect<CreditCardDetailData, FinanceError>;
  readonly createCreditCard: (
    input: CreateCreditCardInput,
  ) => Effect.Effect<CreditCardSummary, FinanceError>;
  readonly updateCreditCard: (
    id: number,
    input: UpdateCreditCardInput,
  ) => Effect.Effect<CreditCardSummary, FinanceError>;
  readonly deleteCreditCard: (id: number) => Effect.Effect<void, FinanceError>;
  readonly createCreditCardTransaction: (
    input: CreateCreditCardTransactionInput,
  ) => Effect.Effect<CreditCardTransactionRecord, FinanceError>;
  readonly updateCreditCardTransactionCategory: (
    creditCardId: number,
    transactionRowId: number,
    category: string | null,
  ) => Effect.Effect<CreditCardTransactionRecord, FinanceError>;
  readonly deleteCreditCardTransaction: (
    creditCardId: number,
    transactionId: number,
  ) => Effect.Effect<void, FinanceError>;
  readonly stageCreditCardCsv: (
    input: ImportCreditCardCsvInput,
    now?: Date,
  ) => Effect.Effect<StagedCreditCardImportReviewData, FinanceError>;
  readonly getStagedCreditCardImportReview: (
    creditCardId: number,
    stagingId: string,
    now?: Date,
  ) => Effect.Effect<StagedCreditCardImportReviewData, FinanceError>;
  readonly setStagedCreditCardRowDecision: (
    creditCardId: number,
    stagingId: string,
    rowId: number,
    decision: "keep" | "drop",
    now?: Date,
  ) => Effect.Effect<StagedCreditCardImportReviewData, FinanceError>;
  readonly setStagedCreditCardRowSelfTransfer: (
    creditCardId: number,
    stagingId: string,
    rowId: number,
    linkedTransactionId: number | null,
    now?: Date,
  ) => Effect.Effect<StagedCreditCardImportReviewData, FinanceError>;
  readonly commitStagedCreditCardImport: (
    creditCardId: number,
    stagingId: string,
    options?: {
      readonly allowBalanceMismatch?: boolean;
      readonly forceUpload?: boolean;
      readonly isCurrent?: boolean;
    },
  ) => Effect.Effect<ImportCreditCardCsvResult, FinanceError>;
  readonly markCreditCardSynced: (
    creditCardId: number,
    now?: Date,
  ) => Effect.Effect<CreditCardViewModel, FinanceError>;
  readonly reconcileCreditCardBalance: (
    creditCardId: number,
    targetBalanceDollars: string,
    now?: Date,
  ) => Effect.Effect<CreditCardViewModel, FinanceError>;
  readonly cancelStagedCreditCardImport: (
    creditCardId: number,
    stagingId: string,
  ) => Effect.Effect<void, FinanceError>;
  readonly undoCreditCardImport: (
    creditCardId: number,
    importId: string,
  ) => Effect.Effect<{ readonly deletedTransactionCount: number }, FinanceError>;

  // --- Expense Analytics & Reports ---
  readonly getWeeklyExpensesVsBalance: (options?: {
    readonly weeks?: number;
    readonly now?: Date;
  }) => Effect.Effect<WeeklyExpensesVsBalanceSeries, FinanceError>;
  readonly getExpensesReport: (
    filter: ExpensesReportFilter,
    now?: Date,
  ) => Effect.Effect<ExpensesReportData, FinanceError>;

  // --- Unified Transactions Grid & Modal ---
  readonly getUnifiedTransactionsGrid: (options?: {
    readonly search?: string;
    readonly from?: string;
    readonly to?: string;
  }) => Effect.Effect<UnifiedTransactionsGridData, FinanceError>;
  readonly listAllUnifiedTransactions: (options?: {
    readonly search?: string;
    readonly from?: string;
    readonly to?: string;
  }) => Effect.Effect<ReadonlyArray<UnifiedTransactionGridItem>, FinanceError>;
  readonly getTransactionModalDetail: (
    transactionId: number,
  ) => Effect.Effect<TransactionDetailModalData, FinanceError>;
  readonly updateTransactionFromModal: (
    transactionId: number,
    params: {
      readonly transactionType?: BankTransactionType;
      readonly expensePrimaryCategory?: string | null;
      readonly linkedTransactionId?: number | null;
      readonly transferDescription?: string;
    },
  ) => Effect.Effect<TransactionDetailModalData, FinanceError>;

  // --- Retroactive Auto-Link Self-Transfers ---
  readonly stageAutoLinkSelfTransfers: () => Effect.Effect<
    StagedAutoLinkReviewData,
    FinanceError
  >;
  readonly getStagedAutoLinkReview: (
    stagingId: string,
  ) => Effect.Effect<StagedAutoLinkReviewData, FinanceError>;
  readonly setStagedAutoLinkVeto: (
    stagingId: string,
    rowId: number,
    vetoed: boolean,
  ) => Effect.Effect<StagedAutoLinkReviewData, FinanceError>;
  readonly commitStagedAutoLinks: (
    stagingId: string,
  ) => Effect.Effect<
    { readonly linkedCount: number; readonly vetoedCount: number },
    FinanceError
  >;
  readonly cancelStagedAutoLinks: (
    stagingId: string,
  ) => Effect.Effect<void, FinanceError>;
  readonly listImportedFilenames: () => Effect.Effect<
    ReadonlyArray<{ readonly filename: string; readonly count: number }>,
    FinanceError
  >;
  readonly deleteTransactionsByFilename: (
    filename: string,
  ) => Effect.Effect<{ readonly deletedCount: number }, FinanceError>;
  readonly bulkCategorizeTransactions: (
    transactionIds: ReadonlyArray<number>,
    category: string | null,
  ) => Effect.Effect<{ readonly updatedCount: number }, FinanceError>;

  // --- Transaction Repair ---
  readonly getTransactionRepairOverview: () => Effect.Effect<
    ReadonlyArray<AccountRepairCard>,
    FinanceError
  >;
  readonly diagnoseAccountBalance: (
    accountType: "bank" | "credit_card",
    accountId: number,
  ) => Effect.Effect<AccountDiagnosisResult, FinanceError>;
  readonly insertCorrectiveTransaction: (params: {
    readonly kind: "adjustment" | "bank" | "credit_card";
    readonly accountType: "bank" | "credit_card";
    readonly accountId: number;
    readonly date: string;
    readonly amountDollars: string;
    readonly description: string;
    readonly expensePrimaryCategory?: string | null;
    readonly afterTransactionId?: number | null;
    readonly beforeTransactionId?: number | null;
  }) => Effect.Effect<{ readonly transactionId: number }, FinanceError>;
  readonly swapTransactionSortOrder: (params: {
    readonly accountType: "bank" | "credit_card";
    readonly accountId: number;
    readonly firstTransactionId: number;
    readonly secondTransactionId: number;
  }) => Effect.Effect<boolean, FinanceError>;

  // --- Financial Projections ---
  readonly getProjectionWorkspace: (params: {
    readonly currentUserId: number;
    readonly savedProjectionId?: number | null;
    readonly lookbackMonths?: number;
    readonly now?: Date;
  }) => Effect.Effect<
    {
      readonly result: ProjectionResult;
      readonly savedProjections: ReadonlyArray<SavedProjectionRecord>;
      readonly users: ReadonlyArray<ProjectionUserOption>;
    },
    FinanceError
  >;
  readonly getProjectionBaseline: (
    lookbackMonths: number,
    now?: Date,
  ) => Effect.Effect<
    {
      readonly baseline: LookbackBaseline;
      readonly users: ReadonlyArray<ProjectionUserOption>;
    },
    FinanceError
  >;
  readonly computeProjection: (
    config: ProjectionConfig,
    now?: Date,
  ) => Effect.Effect<ProjectionResult, FinanceError>;
  readonly saveProjection: (params: {
    readonly mode: "create" | "update";
    readonly existingId: number | null;
    readonly userId: number;
    readonly name: string;
    readonly horizonYears: ProjectionHorizonYears;
    readonly lookbackMonths: number;
    readonly inflationPercent: number;
    readonly quarterlyExpenseCents: number;
    readonly incomeSources: ReadonlyArray<ProjectionIncomeSourceConfig>;
    readonly oneOffs: ReadonlyArray<ProjectionOneOff>;
  }) => Effect.Effect<SavedProjectionRecord, FinanceError>;
  readonly deleteSavedProjection: (
    id: number,
  ) => Effect.Effect<boolean, FinanceError>;
}

export class FinanceService extends Context.Tag("FinanceService")<
  FinanceService,
  FinanceServiceApi
>() {}

const orderCsvChronologically = (
  rows: ReadonlyArray<ParsedCsvTransaction>,
): ReadonlyArray<ParsedCsvTransaction> => {
  if (rows.length <= 1) return rows;

  const first = rows[0]!;
  const last = rows[rows.length - 1]!;
  const firstMs = parseTimestampMs(first.occurredAt);
  const lastMs = parseTimestampMs(last.occurredAt);

  let isNewestFirst = firstMs > lastMs;
  if (!isNewestFirst && firstMs === lastMs) {
    const second = rows[1]!;
    if (
      first.currentBalanceCents !== null &&
      second.currentBalanceCents !== null &&
      second.currentBalanceCents + first.amountCents ===
        first.currentBalanceCents
    ) {
      isNewestFirst = true;
    }
  }

  const ordered = isNewestFirst ? [...rows].reverse() : [...rows];
  return ordered.sort(
    (a, b) => parseTimestampMs(a.occurredAt) - parseTimestampMs(b.occurredAt),
  );
};

const dedupeKeyForTransaction = (txn: {
  readonly occurredAt: string;
  readonly amountCents: number;
  readonly description: string;
}): string =>
  `${txn.occurredAt.trim()}|${txn.amountCents}|${txn.description.trim().toLowerCase()}`;

const toDateKey = (occurredAt: string): string => {
  const trimmed = occurredAt.trim();
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
  if (match) return match[1]!;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return trimmed;
  return parsed.toISOString().slice(0, 10);
};

const dateAmountKey = (txn: {
  readonly occurredAt: string;
  readonly amountCents: number;
}): string => `${toDateKey(txn.occurredAt)}|${txn.amountCents}`;

const normalizeCategory = (raw: string | null | undefined): string | null => {
  const trimmed = raw?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
};

const orderCreditCardCsvChronologically = (
  rows: ReadonlyArray<ParsedCreditCardCsvTransaction>,
): ReadonlyArray<ParsedCreditCardCsvTransaction> => {
  if (rows.length <= 1) return rows;
  const firstMs = parseTimestampMs(rows[0]!.date);
  const lastMs = parseTimestampMs(rows[rows.length - 1]!.date);
  const ordered = firstMs > lastMs ? [...rows].reverse() : [...rows];
  return ordered.sort(
    (a, b) => parseTimestampMs(a.date) - parseTimestampMs(b.date),
  );
};

const formatDollarsSimple = (cents: number): string => {
  const sign = cents < 0 ? "-" : "";
  return `${sign}$${(Math.abs(cents) / 100).toFixed(2)}`;
};

const computeExistingBalanceWarning = (
  existingTransactions: ReadonlyArray<TransactionRecord>,
  rows: ReadonlyArray<StagedImportRowRecord>,
  existingBalanceCents: number,
  openingBalanceCents: number,
): ExistingBalanceWarning | null => {
  if (existingTransactions.length === 0) return null;
  const rowsWithBal = rows.filter((r) => r.currentBalanceCents !== null);
  if (rowsWithBal.length === 0) return null;

  let latestExistingMs = -Infinity;
  for (const txn of existingTransactions) {
    const ms = parseTimestampMs(txn.occurredAt);
    if (ms > latestExistingMs) latestExistingMs = ms;
  }

  const oldestCsv = rowsWithBal[0]!;
  const oldestCsvMs = parseTimestampMs(oldestCsv.occurredAt);

  if (oldestCsvMs > latestExistingMs) {
    // Non-overlapping newer CSV: existing balance should equal the balance right before the oldest CSV row
    const expectedExisting =
      oldestCsv.currentBalanceCents! - oldestCsv.amountCents;
    const diff = existingBalanceCents - expectedExisting;
    if (diff !== 0) {
      return {
        existingSumCents: existingBalanceCents,
        expectedExistingBalanceCents: expectedExisting,
        discrepancyCents: diff,
        referenceDate: oldestCsv.occurredAt,
        message: `Existing records sum to ${formatDollarsSimple(existingBalanceCents)}, which does not match the CSV starting balance of ${formatDollarsSimple(expectedExisting)} before ${oldestCsv.occurredAt} (difference: ${diff > 0 ? "+" : ""}${formatDollarsSimple(diff)}).`,
      };
    }
    return null;
  }

  // Overlapping CSV: find the latest CSV row on or before latestExistingMs that has a currentBalanceCents
  let refRow: StagedImportRowRecord | null = null;
  for (let i = rowsWithBal.length - 1; i >= 0; i -= 1) {
    const r = rowsWithBal[i]!;
    if (parseTimestampMs(r.occurredAt) <= latestExistingMs) {
      refRow = r;
      break;
    }
  }
  if (!refRow || refRow.currentBalanceCents === null) return null;

  const refMs = parseTimestampMs(refRow.occurredAt);
  let existingSumAtRef = openingBalanceCents;
  for (const txn of existingTransactions) {
    if (parseTimestampMs(txn.occurredAt) <= refMs) {
      existingSumAtRef += txn.amountCents;
    }
  }

  const diff = existingSumAtRef - refRow.currentBalanceCents;
  if (diff !== 0) {
    return {
      existingSumCents: existingSumAtRef,
      expectedExistingBalanceCents: refRow.currentBalanceCents,
      discrepancyCents: diff,
      referenceDate: refRow.occurredAt,
      message: `Existing records through ${refRow.occurredAt} sum to ${formatDollarsSimple(existingSumAtRef)}, which does not match the CSV Current balance of ${formatDollarsSimple(refRow.currentBalanceCents)} (difference: ${diff > 0 ? "+" : ""}${formatDollarsSimple(diff)}).`,
    };
  }
  return null;
};

const findOldestMisalignedTransaction = (params: {
  readonly existingTransactions: ReadonlyArray<TransactionRecord>;
  readonly rows: ReadonlyArray<StagedImportRowRecord>;
  readonly openingBalanceCents: number;
  readonly seededOpeningBalanceCents: number | null;
}): MisalignedTransactionInfo | null => {
  type LedgerEntry = {
    readonly dateMs: number;
    readonly sourceOrder: number; // 1 = existing, 2 = csv
    readonly tieBreaker: number;
    readonly amountCents: number;
    readonly csvRow: StagedImportRowRecord | null;
  };

  const keptRows = params.rows.filter((r) => r.decision === "keep");
  const entries: LedgerEntry[] = [];

  for (const txn of params.existingTransactions) {
    entries.push({
      dateMs: parseTimestampMs(txn.occurredAt),
      sourceOrder: 1,
      tieBreaker: txn.id,
      amountCents: txn.amountCents,
      csvRow: null,
    });
  }

  for (const row of keptRows) {
    entries.push({
      dateMs: parseTimestampMs(row.occurredAt),
      sourceOrder: 2,
      tieBreaker: row.rowOrder,
      amountCents: row.amountCents,
      csvRow: row,
    });
  }

  entries.sort((a, b) => {
    if (a.dateMs !== b.dateMs) return a.dateMs - b.dateMs;
    if (a.sourceOrder !== b.sourceOrder) return a.sourceOrder - b.sourceOrder;
    return a.tieBreaker - b.tieBreaker;
  });

  let running =
    params.openingBalanceCents + (params.seededOpeningBalanceCents ?? 0);
  for (const entry of entries) {
    running += entry.amountCents;
    if (entry.csvRow && entry.csvRow.currentBalanceCents !== null) {
      if (running !== entry.csvRow.currentBalanceCents) {
        return {
          csvRowNumber: entry.csvRow.csvRowNumber,
          occurredAt: entry.csvRow.occurredAt,
          description: entry.csvRow.description,
          amountCents: entry.csvRow.amountCents,
          computedBalanceCents: running,
          csvCurrentBalanceCents: entry.csvRow.currentBalanceCents,
          discrepancyCents: running - entry.csvRow.currentBalanceCents,
        };
      }
    }
  }

  return null;
};

const SELF_TRANSFER_DATE_WINDOW_DAYS = 3;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const dateDiffDays = (ymdA: string, ymdB: string): number => {
  const a = parseTimestampMs(ymdA);
  const b = parseTimestampMs(ymdB);
  if (Number.isNaN(a) || Number.isNaN(b)) return Number.POSITIVE_INFINITY;
  return Math.round(Math.abs(a - b) / MS_PER_DAY);
};

const findBankSelfTransferCandidates = (params: {
  readonly accountId: number;
  readonly occurredAt: string;
  readonly amountCents: number;
  readonly allBankTransactions: ReadonlyArray<TransactionRecord>;
  readonly allCreditCardTransactions: ReadonlyArray<CreditCardTransactionRecord>;
  readonly accountMap: ReadonlyMap<number, AccountSummary>;
  readonly cardMap: ReadonlyMap<number, CreditCardSummary>;
}): ReadonlyArray<SelfTransferCandidate> => {
  const targetDate = toDateKey(params.occurredAt);
  const absAmount = Math.abs(params.amountCents);
  if (absAmount === 0) return [];

  const scored: Array<{
    readonly diffDays: number;
    readonly candidate: SelfTransferCandidate;
  }> = [];

  if (params.amountCents < 0) {
    // Bank debit: can match a credit in another bank account OR a payment credit on a credit card
    for (const bt of params.allBankTransactions) {
      if (bt.accountId === params.accountId) continue;
      if (bt.amountCents !== absAmount) continue;
      const d = toDateKey(bt.occurredAt);
      const diff = dateDiffDays(d, targetDate);
      if (diff > SELF_TRANSFER_DATE_WINDOW_DAYS) continue;
      const acct = params.accountMap.get(bt.accountId);
      scored.push({
        diffDays: diff,
        candidate: {
          transactionId: bt.transactionId,
          sourceType: "bank",
          sourceId: bt.accountId,
          sourceName: acct
            ? `${acct.institutionName} — ${acct.name} (•••• ${acct.lastFour})`
            : `Account #${bt.accountId}`,
          date: d,
          amountCents: bt.amountCents,
          description: bt.description,
        },
      });
    }
    for (const ct of params.allCreditCardTransactions) {
      // Credit card payment/credit is negative amountCents (money transferred TO a credit card)
      if (ct.amountCents !== -absAmount) continue;
      const d = toDateKey(ct.date);
      const diff = dateDiffDays(d, targetDate);
      if (diff > SELF_TRANSFER_DATE_WINDOW_DAYS) continue;
      const card = params.cardMap.get(ct.creditCardId);
      scored.push({
        diffDays: diff,
        candidate: {
          transactionId: ct.transactionId,
          sourceType: "credit_card",
          sourceId: ct.creditCardId,
          sourceName: card
            ? `${card.issuer} — ${card.name} (•••• ${card.lastFourDigits})`
            : `Card #${ct.creditCardId}`,
          date: d,
          amountCents: ct.amountCents,
          description: ct.description,
        },
      });
    }
  } else if (params.amountCents > 0) {
    // Bank credit: can match a debit in another bank account (money never transfers FROM a credit card)
    for (const bt of params.allBankTransactions) {
      if (bt.accountId === params.accountId) continue;
      if (bt.amountCents !== -absAmount) continue;
      const d = toDateKey(bt.occurredAt);
      const diff = dateDiffDays(d, targetDate);
      if (diff > SELF_TRANSFER_DATE_WINDOW_DAYS) continue;
      const acct = params.accountMap.get(bt.accountId);
      scored.push({
        diffDays: diff,
        candidate: {
          transactionId: bt.transactionId,
          sourceType: "bank",
          sourceId: bt.accountId,
          sourceName: acct
            ? `${acct.institutionName} — ${acct.name} (•••• ${acct.lastFour})`
            : `Account #${bt.accountId}`,
          date: d,
          amountCents: bt.amountCents,
          description: bt.description,
        },
      });
    }
  }

  return scored
    .sort((a, b) => a.diffDays - b.diffDays)
    .map((s) => s.candidate);
};

const findCreditCardSelfTransferCandidates = (params: {
  readonly date: string;
  readonly amountCents: number;
  readonly allBankTransactions: ReadonlyArray<TransactionRecord>;
  readonly accountMap: ReadonlyMap<number, AccountSummary>;
}): ReadonlyArray<SelfTransferCandidate> => {
  // Money can only be transferred TO a credit card (i.e. credit card payment/credit, amountCents < 0)
  if (params.amountCents >= 0) return [];
  const targetDate = toDateKey(params.date);
  const scored: Array<{
    readonly diffDays: number;
    readonly candidate: SelfTransferCandidate;
  }> = [];

  for (const bt of params.allBankTransactions) {
    if (bt.amountCents !== params.amountCents) continue; // both negative, same absolute amount
    const d = toDateKey(bt.occurredAt);
    const diff = dateDiffDays(d, targetDate);
    if (diff > SELF_TRANSFER_DATE_WINDOW_DAYS) continue;
    const acct = params.accountMap.get(bt.accountId);
    scored.push({
      diffDays: diff,
      candidate: {
        transactionId: bt.transactionId,
        sourceType: "bank",
        sourceId: bt.accountId,
        sourceName: acct
          ? `${acct.institutionName} — ${acct.name} (•••• ${acct.lastFour})`
          : `Account #${bt.accountId}`,
        date: d,
        amountCents: bt.amountCents,
        description: bt.description,
      },
    });
  }

  return scored
    .sort((a, b) => a.diffDays - b.diffDays)
    .map((s) => s.candidate);
};

const creditCardRowDateKeys = (txn: {
  readonly date: string;
  readonly postedDate?: string | null;
  readonly amountCents: number;
}): ReadonlyArray<string> => {
  const keys = [
    dateAmountKey({ occurredAt: txn.date, amountCents: txn.amountCents }),
  ];
  if (txn.postedDate) {
    const postedKey = dateAmountKey({
      occurredAt: txn.postedDate,
      amountCents: txn.amountCents,
    });
    if (postedKey !== keys[0]) {
      keys.push(postedKey);
    }
  }
  return keys;
};

const buildStagedCreditCardReviewData = (params: {
  readonly staging: StagedCreditCardImportRecord;
  readonly rows: ReadonlyArray<StagedCreditCardImportRowRecord>;
  readonly cardSummary: CreditCardSummary;
  readonly existingTransactions: ReadonlyArray<CreditCardTransactionRecord>;
  readonly allBankTransactions: ReadonlyArray<TransactionRecord>;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly now: Date;
}): StagedCreditCardImportReviewData => {
  const {
    staging,
    rows,
    cardSummary,
    existingTransactions,
    allBankTransactions,
    accounts,
    now,
  } = params;

  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const existingByKey = new Map<string, CreditCardTransactionRecord[]>();
  let existingBalanceCents = cardSummary.openingBalanceCents;
  for (const txn of existingTransactions) {
    existingBalanceCents += txn.amountCents;
    for (const key of creditCardRowDateKeys(txn)) {
      const list = existingByKey.get(key);
      if (list) {
        list.push(txn);
      } else {
        existingByKey.set(key, [txn]);
      }
    }
  }

  const duplicates: StagedCreditCardDuplicateReviewItem[] = [];
  const selfTransfers: StagedCreditCardSelfTransferReviewItem[] = [];
  let pendingDuplicateCount = 0;
  let keptRowCount = 0;
  let droppedRowCount = 0;
  let keptCsvSumCents = 0;
  let mismatchedCardNoCount = 0;

  for (const row of rows) {
    if (
      row.cardNo.length > 0 &&
      row.cardNo !== cardSummary.lastFourDigits
    ) {
      mismatchedCardNoCount += 1;
    }
    if (row.isSuspectedDuplicate) {
      const seenIds = new Set<number>();
      const matchingExisting: CreditCardTransactionRecord[] = [];
      for (const key of creditCardRowDateKeys(row)) {
        for (const match of existingByKey.get(key) ?? []) {
          if (!seenIds.has(match.id)) {
            seenIds.add(match.id);
            matchingExisting.push(match);
          }
        }
      }
      duplicates.push({
        row,
        matchingExisting,
      });
      if (row.decision === "pending") {
        pendingDuplicateCount += 1;
      }
    }
    if (row.amountCents < 0) {
      const candidates = findCreditCardSelfTransferCandidates({
        date: row.date,
        amountCents: row.amountCents,
        allBankTransactions,
        accountMap,
      });
      if (row.isSuspectedSelfTransfer || candidates.length > 0) {
        selfTransfers.push({ row, candidates });
      }
    }
    if (row.decision === "keep") {
      keptRowCount += 1;
      keptCsvSumCents += row.amountCents;
    } else if (row.decision === "drop") {
      droppedRowCount += 1;
    }
  }

  const projectedBalanceCents = existingBalanceCents + keptCsvSumCents;
  const discrepancyCents =
    staging.expectedBalanceCents !== null
      ? projectedBalanceCents - staging.expectedBalanceCents
      : null;

  const balanceValidation: CreditCardBalanceValidationSummary = {
    existingBalanceCents,
    keptCsvSumCents,
    projectedBalanceCents,
    expectedBalanceCents: staging.expectedBalanceCents,
    discrepancyCents,
    isBalanced: discrepancyCents === null || discrepancyCents === 0,
    mismatchedCardNoCount,
  };

  return {
    staging,
    card: toCreditCardViewModel(cardSummary, now),
    rows,
    duplicates,
    selfTransfers,
    pendingDuplicateCount,
    keptRowCount,
    droppedRowCount,
    balanceValidation,
  };
};

const validateInstitutionInput = (input: {
  readonly name: string;
  readonly loginUrl?: string;
}) =>
  Effect.gen(function* () {
    const name = input.name.trim();
    if (!name) {
      return yield* Effect.fail(
        new FinanceValidationError({ message: "Institution name is required." }),
      );
    }
    const loginUrl = (input.loginUrl ?? "").trim();
    if (loginUrl.length > 0) {
      if (!/^https?:\/\/\S+$/i.test(loginUrl)) {
        return yield* Effect.fail(
          new FinanceValidationError({
            message: "Login URL must start with http:// or https://.",
          }),
        );
      }
    }
    return { name, loginUrl };
  });

const validateCreditCardBaseFields = (input: {
  readonly name: string;
  readonly lastFourDigits: string;
}) =>
  Effect.gen(function* () {
    const name = input.name.trim();
    if (!name) {
      return yield* Effect.fail(
        new FinanceValidationError({ message: "Credit card name is required." }),
      );
    }
    const lastFourDigits = normalizeLastFour(input.lastFourDigits);
    if (!lastFourDigits) {
      return yield* Effect.fail(
        new FinanceValidationError({
          message: "Last four digits must be exactly 4 numeric digits.",
        }),
      );
    }
    return { name, lastFourDigits };
  });

const buildStagedReviewData = (params: {
  readonly staging: StagedImportRecord;
  readonly rows: ReadonlyArray<StagedImportRowRecord>;
  readonly accountSummary: AccountSummary;
  readonly existingTransactions: ReadonlyArray<TransactionRecord>;
  readonly allBankTransactions: ReadonlyArray<TransactionRecord>;
  readonly allCreditCardTransactions: ReadonlyArray<CreditCardTransactionRecord>;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly creditCards: ReadonlyArray<CreditCardSummary>;
  readonly now: Date;
}): StagedImportReviewData => {
  const {
    staging,
    rows,
    accountSummary,
    existingTransactions,
    allBankTransactions,
    allCreditCardTransactions,
    accounts,
    creditCards,
    now,
  } = params;

  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const cardMap = new Map(creditCards.map((c) => [c.id, c]));

  const existingByKey = new Map<string, TransactionRecord[]>();
  let existingBalanceCents = accountSummary.openingBalanceCents;
  for (const txn of existingTransactions) {
    existingBalanceCents += txn.amountCents;
    const key = dateAmountKey(txn);
    const list = existingByKey.get(key);
    if (list) {
      list.push(txn);
    } else {
      existingByKey.set(key, [txn]);
    }
  }

  const duplicates: StagedDuplicateReviewItem[] = [];
  const selfTransfers: StagedSelfTransferReviewItem[] = [];
  let pendingDuplicateCount = 0;
  let keptRowCount = 0;
  let droppedRowCount = 0;
  let keptCsvSumCents = 0;

  for (const row of rows) {
    if (row.isSuspectedDuplicate) {
      duplicates.push({
        row,
        matchingExisting: existingByKey.get(dateAmountKey(row)) ?? [],
      });
      if (row.decision === "pending") {
        pendingDuplicateCount += 1;
      }
    }
    const candidates = findBankSelfTransferCandidates({
      accountId: staging.accountId,
      occurredAt: row.occurredAt,
      amountCents: row.amountCents,
      allBankTransactions,
      allCreditCardTransactions,
      accountMap,
      cardMap,
    });
    if (row.isSuspectedSelfTransfer || candidates.length > 0) {
      selfTransfers.push({ row, candidates });
    }
    if (row.decision === "keep") {
      keptRowCount += 1;
      keptCsvSumCents += row.amountCents;
    } else if (row.decision === "drop") {
      droppedRowCount += 1;
    }
  }

  let seededOpeningBalanceCents: number | null = null;
  if (
    staging.seedOpeningBalance &&
    existingTransactions.length === 0 &&
    accountSummary.openingBalanceCents === 0 &&
    keptRowCount > 0
  ) {
    const oldestKept = rows.find((r) => r.decision === "keep");
    if (oldestKept && oldestKept.currentBalanceCents !== null) {
      const prior = oldestKept.currentBalanceCents - oldestKept.amountCents;
      if (prior !== 0) {
        seededOpeningBalanceCents = prior;
      }
    }
  }

  const projectedBalanceCents =
    existingBalanceCents + (seededOpeningBalanceCents ?? 0) + keptCsvSumCents;
  const discrepancyCents =
    staging.expectedBalanceCents !== null
      ? projectedBalanceCents - staging.expectedBalanceCents
      : null;

  const internalBalanceMismatches: Array<{
    readonly csvRowNumber: number;
    readonly occurredAt: string;
    readonly expectedCents: number;
    readonly actualCents: number;
  }> = [];

  for (let i = 1; i < rows.length; i += 1) {
    const prev = rows[i - 1]!;
    const curr = rows[i]!;
    if (
      prev.currentBalanceCents !== null &&
      curr.currentBalanceCents !== null
    ) {
      const expected = prev.currentBalanceCents + curr.amountCents;
      if (expected !== curr.currentBalanceCents) {
        internalBalanceMismatches.push({
          csvRowNumber: curr.csvRowNumber,
          occurredAt: curr.occurredAt,
          expectedCents: expected,
          actualCents: curr.currentBalanceCents,
        });
      }
    }
  }

  const existingBalanceWarning = computeExistingBalanceWarning(
    existingTransactions,
    rows,
    existingBalanceCents,
    accountSummary.openingBalanceCents,
  );

  const oldestMisalignedTransaction = findOldestMisalignedTransaction({
    existingTransactions,
    rows,
    openingBalanceCents: accountSummary.openingBalanceCents,
    seededOpeningBalanceCents,
  });

  const balanceValidation: BalanceValidationSummary = {
    existingBalanceCents,
    existingBalanceWarning,
    seededOpeningBalanceCents,
    keptCsvSumCents,
    projectedBalanceCents,
    expectedCsvBalanceCents: staging.expectedBalanceCents,
    expectedCsvBalanceAt: staging.expectedBalanceAt,
    discrepancyCents,
    isBalanced: discrepancyCents === null || discrepancyCents === 0,
    oldestMisalignedTransaction,
    internalBalanceMismatches,
  };

  return {
    staging,
    account: toAccountViewModel(accountSummary, now),
    rows,
    duplicates,
    selfTransfers,
    pendingDuplicateCount,
    keptRowCount,
    droppedRowCount,
    balanceValidation,
  };
};

const validateAccountBaseFields = (input: {
  readonly name: string;
  readonly lastFour: string;
  readonly accountType: string;
}) =>
  Effect.gen(function* () {
    const name = input.name.trim();
    if (!name) {
      return yield* Effect.fail(
        new FinanceValidationError({ message: "Account name is required." }),
      );
    }
    const lastFour = normalizeLastFour(input.lastFour);
    if (!lastFour) {
      return yield* Effect.fail(
        new FinanceValidationError({
          message: "Last four digits must be exactly 4 numeric digits.",
        }),
      );
    }
    const accountType = parseAccountType(input.accountType);
    if (!accountType) {
      return yield* Effect.fail(
        new FinanceValidationError({
          message: 'Account type must be "checking" or "savings".',
        }),
      );
    }
    return { name, lastFour, accountType };
  });

const buildAccountDiagnosis = (
  accountType: "bank" | "credit_card",
  accountId: number,
  name: string,
  institutionName: string,
  lastFour: string,
  openingBalanceCents: number,
  currentBalanceCents: number,
  bankTxns: ReadonlyArray<TransactionRecord>,
  ccTxns: ReadonlyArray<CreditCardTransactionRecord>,
  adjs: ReadonlyArray<AdjustmentTransactionRecord>,
): AccountDiagnosisResult => {
  const timeline: RepairTimelineEntry[] = [
    ...adjs.map((a) => ({
      kind: "adjustment" as const,
      isInitial: a.isInitial,
      id: a.id,
      transactionId: a.transactionId,
      date: toDateKey(a.occurredAt),
      sortOrder: a.sortOrder ?? 0,
      description: a.description || (a.isInitial ? "Initial Balance Adjustment" : "Adjustment"),
      amountCents: a.amountCents,
      balanceCents: a.balanceCents,
    })),
    ...bankTxns.map((bt) => ({
      kind: "bank" as const,
      isInitial: false,
      id: bt.id,
      transactionId: bt.transactionId,
      date: toDateKey(bt.occurredAt),
      sortOrder: bt.sortOrder ?? 0,
      description: bt.description,
      amountCents: bt.amountCents,
      balanceCents: bt.balanceCents,
    })),
    ...ccTxns.map((ct) => ({
      kind: "credit_card" as const,
      isInitial: false,
      id: ct.id,
      transactionId: ct.transactionId,
      date: toDateKey(ct.date),
      sortOrder: ct.sortOrder ?? 0,
      description: ct.description,
      amountCents: ct.amountCents,
      balanceCents: ct.balanceCents,
    })),
  ].sort((a, b) => {
    if (a.isInitial !== b.isInitial) return a.isInitial ? -1 : 1;
    const d = a.date.localeCompare(b.date);
    if (d !== 0) return d;
    const s = a.sortOrder - b.sortOrder;
    if (s !== 0) return s;
    return a.transactionId - b.transactionId;
  });

  // Compute total from initial adjustment + all transactions (or openingBalanceCents if no initial row)
  const hasInitialRow = timeline.some((e) => e.isInitial);
  const computedBalanceCents =
    (hasInitialRow ? 0 : openingBalanceCents) +
    timeline.reduce((sum, e) => sum + e.amountCents, 0);

  let latestStoredBalanceCents = openingBalanceCents;
  for (let i = timeline.length - 1; i >= 0; i -= 1) {
    const bal = timeline[i]!.balanceCents;
    if (bal !== null) {
      latestStoredBalanceCents = bal;
      break;
    }
  }

  const discrepancyPairs: BalanceDiscrepancyPair[] = [];
  for (let i = 1; i < timeline.length; i += 1) {
    const prev = timeline[i - 1]!;
    const next = timeline[i]!;
    if (prev.balanceCents === null || next.balanceCents === null) continue;
    const expectedNextBalanceCents = prev.balanceCents + next.amountCents;
    const gapCents = next.balanceCents - expectedNextBalanceCents;
    if (gapCents !== 0) {
      discrepancyPairs.push({
        prev,
        next,
        expectedNextBalanceCents,
        actualNextBalanceCents: next.balanceCents,
        gapCents,
        sameDate: !prev.isInitial && prev.date === next.date,
      });
    }
  }

  const deltaCents = latestStoredBalanceCents - computedBalanceCents;
  const issues: AccountRepairIssue[] = [];
  if (deltaCents !== 0 || discrepancyPairs.length > 0) {
    const absDelta = (Math.abs(deltaCents) / 100).toFixed(2);
    const sign = deltaCents >= 0 ? "+" : "-";
    const summary =
      deltaCents !== 0
        ? `Computed transaction total differs from latest balance by ${sign}$${absDelta} (${discrepancyPairs.length} discontinuous pair${discrepancyPairs.length === 1 ? "" : "s"}).`
        : `${discrepancyPairs.length} discontinuous transaction pair${discrepancyPairs.length === 1 ? "" : "s"} detected (net delta $0.00).`;
    issues.push({
      type: "unreconciled_balance",
      title: "Unreconciled Balance",
      summary,
      deltaCents,
      discrepancyPairCount: discrepancyPairs.length,
    });
  }

  const card: AccountRepairCard = {
    accountType,
    accountId,
    name,
    institutionName,
    lastFour,
    currentBalanceCents,
    computedBalanceCents,
    latestStoredBalanceCents,
    deltaCents,
    transactionCount: bankTxns.length + ccTxns.length,
    issues,
  };

  return {
    card,
    timeline,
    discrepancyPairs,
  };
};

export const FinanceServiceLive = Layer.effect(
  FinanceService,
  Effect.gen(function* () {
    const repo = yield* FinanceRepository;

    const resolveInstitution = (params: {
      readonly institutionId?: number;
      readonly fallbackName?: string;
    }) =>
      Effect.gen(function* () {
        if (
          params.institutionId !== undefined &&
          Number.isInteger(params.institutionId) &&
          params.institutionId > 0
        ) {
          const inst = yield* repo.getInstitutionById(params.institutionId);
          if (!inst) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message: "Selected institution was not found.",
              }),
            );
          }
          return inst;
        }
        const trimmedName = (params.fallbackName ?? "").trim();
        if (!trimmedName) {
          return yield* Effect.fail(
            new FinanceValidationError({
              message: "Please select an institution.",
            }),
          );
        }
        return yield* repo.findOrCreateInstitutionByName(trimmedName);
      });

    return {
      listInstitutions: () => repo.listInstitutions(),

      createInstitution: (input) =>
        Effect.gen(function* () {
          const validated = yield* validateInstitutionInput(input);
          return yield* repo.createInstitution(validated);
        }),

      updateInstitution: (id, input) =>
        Effect.gen(function* () {
          const validated = yield* validateInstitutionInput(input);
          return yield* repo.updateInstitution(id, validated);
        }),

      deleteInstitution: (id) =>
        Effect.gen(function* () {
          const deleted = yield* repo.deleteInstitution(id);
          if (!deleted) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Institution #${id} not found.`,
              }),
            );
          }
        }),

      getDashboard: (options) =>
        Effect.gen(function* () {
          const accounts = yield* repo.listAccountSummaries();
          const creditCards = yield* repo.listCreditCardSummaries();
          return buildDashboardSummary(accounts, {
            ...options,
            creditCards,
          });
        }),

      listAccounts: () => repo.listAccountSummaries(),

      listExpenseCategories: () => repo.listDistinctExpenseCategories(),

      getAccountDetail: (id, now = new Date()) =>
        Effect.gen(function* () {
          const summary = yield* repo.getAccountSummaryById(id);
          if (!summary) {
            return yield* Effect.fail(
              new FinanceNotFoundError({ message: `Account #${id} not found.` }),
            );
          }
          const [txns, imports, categories, transfers, institutions] =
            yield* Effect.all([
              repo.listTransactionsForAccount(id),
              repo.listImportsForAccount(id),
              repo.listDistinctExpenseCategories(),
              repo.listSelfTransfers(),
              repo.listInstitutions(),
            ]);
          const linkedTransactionIds = new Set<number>();
          for (const st of transfers) {
            linkedTransactionIds.add(st.fromTransactionId);
            linkedTransactionIds.add(st.toTransactionId);
          }
          return {
            account: toAccountViewModel(summary, now),
            transactions: withRunningBalances(
              txns,
              summary.openingBalanceCents,
            ),
            imports,
            categories,
            linkedTransactionIds,
            institutions,
          };
        }),

      createAccount: (input) =>
        Effect.gen(function* () {
          const base = yield* validateAccountBaseFields(input);
          const inst = yield* resolveInstitution({
            institutionId: input.institutionId,
            fallbackName: input.institutionName,
          });
          return yield* repo.createAccount({
            ...base,
            institutionId: inst.id,
            institutionName: inst.name,
          });
        }),

      updateAccount: (id, input) =>
        Effect.gen(function* () {
          const base = yield* validateAccountBaseFields(input);
          const inst = yield* resolveInstitution({
            institutionId: input.institutionId,
            fallbackName: input.institutionName,
          });
          return yield* repo.updateAccount(id, {
            ...base,
            institutionId: inst.id,
            institutionName: inst.name,
          });
        }),

      deleteAccount: (id) =>
        Effect.gen(function* () {
          const deleted = yield* repo.deleteAccount(id);
          if (!deleted) {
            return yield* Effect.fail(
              new FinanceNotFoundError({ message: `Account #${id} not found.` }),
            );
          }
        }),

      createTransaction: (input) =>
        Effect.gen(function* () {
          if (!Number.isInteger(input.accountId) || input.accountId <= 0) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message: "Please select a valid account.",
              }),
            );
          }
          const occurredAt = normalizeIsoTimestamp(input.occurredAt);
          if (!occurredAt) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message: "Transaction date/time is invalid.",
              }),
            );
          }
          const parsedCents = parseDollarsToCents(input.amountDollars);
          if (parsedCents === null) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message:
                  "Amount must be a valid dollar amount (e.g. 45.25).",
              }),
            );
          }
          let amountCents = parsedCents;
          if (input.direction === "debit") {
            amountCents = -Math.abs(parsedCents);
          } else if (input.direction === "credit") {
            amountCents = Math.abs(parsedCents);
          }
          if (amountCents === 0) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message: "Transaction amount cannot be $0.00.",
              }),
            );
          }
          const description = input.description.trim();
          const notes = (input.notes ?? "").trim();
          // Categories are always null for credits (positive bank amounts)
          const expensePrimaryCategory =
            amountCents <= 0
              ? normalizeCategory(input.expensePrimaryCategory)
              : null;
          const transactionType: BankTransactionType =
            amountCents > 0
              ? "credit"
              : input.transactionType === "self-transfer"
                ? "self-transfer"
                : "payment";

          return yield* repo.createTransaction({
            accountId: input.accountId,
            occurredAt,
            amountCents,
            description,
            notes,
            expensePrimaryCategory,
            transactionType,
          });
        }),

      updateBankTransactionCategory: (accountId, transactionRowId, category) =>
        Effect.gen(function* () {
          const updated = yield* repo.updateBankTransactionCategory(
            accountId,
            transactionRowId,
            normalizeCategory(category),
          );
          if (!updated) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Transaction #${transactionRowId} not found.`,
              }),
            );
          }
          return updated;
        }),

      updateBankTransactionType: (accountId, transactionRowId, transactionType) =>
        Effect.gen(function* () {
          const updated = yield* repo.updateBankTransactionType(
            accountId,
            transactionRowId,
            transactionType,
          );
          if (!updated) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Transaction #${transactionRowId} not found.`,
              }),
            );
          }
          return updated;
        }),

      listSelfTransfers: () => repo.listSelfTransfers(),

      importTransactionsCsv: (input) =>
        Effect.gen(function* () {
          const account = yield* repo.getAccountSummaryById(input.accountId);
          if (!account) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Account #${input.accountId} not found.`,
              }),
            );
          }

          const parsed = yield* Effect.try({
            try: () =>
              parseBankCsv(input.csvText, {
                includePending: input.includePending === true,
              }),
            catch: (err) =>
              new FinanceValidationError({
                message:
                  err instanceof CsvParseError ? err.message : String(err),
              }),
          });

          const chronological = orderCsvChronologically(parsed.transactions);
          const existing = yield* repo.listTransactionsForAccount(
            input.accountId,
          );

          const existingCounts = new Map<string, number>();
          for (const txn of existing) {
            const key = dedupeKeyForTransaction(txn);
            existingCounts.set(key, (existingCounts.get(key) ?? 0) + 1);
          }

          const toInsert: Array<{
            readonly occurredAt: string;
            readonly amountCents: number;
            readonly description: string;
            readonly notes: string;
            readonly expensePrimaryCategory: string | null;
            readonly transactionType: BankTransactionType;
          }> = [];
          let skippedDuplicateCount = 0;

          const remainingSkips = new Map(existingCounts);
          for (const row of chronological) {
            const key = dedupeKeyForTransaction(row);
            const skipRemaining = remainingSkips.get(key) ?? 0;
            if (skipRemaining > 0) {
              remainingSkips.set(key, skipRemaining - 1);
              skippedDuplicateCount += 1;
              continue;
            }
            toInsert.push({
              occurredAt: row.occurredAt,
              amountCents: row.amountCents,
              description: row.description,
              notes: row.notes,
              expensePrimaryCategory: null,
              transactionType: row.amountCents > 0 ? "credit" : "payment",
            });
          }

          let seededOpeningBalanceCents: number | null = null;
          const shouldSeedOpening =
            input.seedOpeningBalance !== false &&
            existing.length === 0 &&
            chronological.length > 0 &&
            toInsert.length > 0;

          if (shouldSeedOpening) {
            const oldest = chronological[0]!;
            if (oldest.currentBalanceCents !== null) {
              const priorBalanceCents =
                oldest.currentBalanceCents - oldest.amountCents;
              if (priorBalanceCents !== 0) {
                seededOpeningBalanceCents = priorBalanceCents;
                toInsert.unshift({
                  occurredAt: oldest.occurredAt,
                  amountCents: priorBalanceCents,
                  description: "Opening Balance (CSV)",
                  notes: "Seeded from CSV Current balance",
                  expensePrimaryCategory: null,
                  transactionType: priorBalanceCents > 0 ? "credit" : "payment",
                });
              }
            }
          }

          let importId: string | null = null;
          if (toInsert.length > 0) {
            importId = randomUUID();
            yield* repo.createTransactionsBatch(input.accountId, toInsert, {
              importId,
              filename: (input.filename ?? "").trim(),
              importedAt: new Date().toISOString(),
            });
          }
          const importedCount =
            seededOpeningBalanceCents !== null
              ? toInsert.length - 1
              : toInsert.length;

          return {
            importId,
            importedCount,
            skippedDuplicateCount,
            skippedPendingCount: parsed.skippedPendingCount,
            skippedOtherStatusCount: parsed.skippedOtherStatusCount,
            seededOpeningBalanceCents,
          };
        }),

      stageTransactionsCsv: (input, now = new Date()) =>
        Effect.gen(function* () {
          const accountSummary = yield* repo.getAccountSummaryById(
            input.accountId,
          );
          if (!accountSummary) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Account #${input.accountId} not found.`,
              }),
            );
          }

          const parsed = yield* Effect.try({
            try: () =>
              parseBankCsv(input.csvText, {
                includePending: input.includePending === true,
              }),
            catch: (err) =>
              new FinanceValidationError({
                message:
                  err instanceof CsvParseError ? err.message : String(err),
              }),
          });

          const chronological = orderCsvChronologically(parsed.transactions);
          const [
            existing,
            allBankTransactions,
            allCreditCardTransactions,
            accounts,
            creditCards,
          ] = yield* Effect.all([
            repo.listTransactionsForAccount(input.accountId),
            repo.listAllBankTransactions(),
            repo.listAllCreditCardTransactions(),
            repo.listAccountSummaries(),
            repo.listCreditCardSummaries(),
          ]);
          const existingKeys = new Set(existing.map(dateAmountKey));
          const accountMap = new Map(accounts.map((a) => [a.id, a]));
          const cardMap = new Map(creditCards.map((c) => [c.id, c]));
          const trackedIssuers = creditCards.map((c) => c.issuer);

          let expectedBalanceCents: number | null = null;
          let expectedBalanceAt: string | null = null;
          for (let i = chronological.length - 1; i >= 0; i -= 1) {
            const row = chronological[i]!;
            if (row.currentBalanceCents !== null) {
              expectedBalanceCents = row.currentBalanceCents;
              expectedBalanceAt = row.occurredAt;
              break;
            }
          }

          const stagingId = randomUUID();
          const createdAt = now.toISOString();

          const stagedRows = chronological.map((row, idx) => {
            const isSuspectedDuplicate = existingKeys.has(dateAmountKey(row));
            const candidates = findBankSelfTransferCandidates({
              accountId: input.accountId,
              occurredAt: row.occurredAt,
              amountCents: row.amountCents,
              allBankTransactions,
              allCreditCardTransactions,
              accountMap,
              cardMap,
            });
            const looksLikeSelfTransfer =
              row.amountCents < 0 &&
              isSuspectedBankSelfTransferText(
                {
                  amountCents: row.amountCents,
                  description: row.description,
                  notes: row.notes,
                  expensePrimaryCategory: null,
                  isCreditCardPayment: false,
                },
                trackedIssuers,
              );
            const isSuspectedSelfTransfer =
              candidates.length > 0 || looksLikeSelfTransfer;
            const transactionType: BankTransactionType =
              row.amountCents > 0
                ? "credit"
                : isSuspectedSelfTransfer
                  ? "self-transfer"
                  : "payment";
            const linkedTransactionId =
              candidates.length > 0 ? candidates[0]!.transactionId : null;

            return {
              rowOrder: idx,
              csvRowNumber: row.rowNumber,
              occurredAt: row.occurredAt,
              amountCents: row.amountCents,
              description: row.description,
              notes: row.notes,
              expensePrimaryCategory: null,
              transactionType,
              currentBalanceCents: row.currentBalanceCents,
              isSuspectedDuplicate,
              isSuspectedSelfTransfer,
              linkedTransactionId,
              decision: isSuspectedDuplicate
                ? ("pending" as const)
                : ("keep" as const),
            };
          });

          yield* repo.createStagedImport(
            {
              stagingId,
              accountId: input.accountId,
              filename: (input.filename ?? "").trim(),
              seedOpeningBalance: input.seedOpeningBalance !== false,
              isCurrent: input.isCurrent !== false,
              skippedPendingCount: parsed.skippedPendingCount,
              skippedOtherStatusCount: parsed.skippedOtherStatusCount,
              expectedBalanceCents,
              expectedBalanceAt,
              createdAt,
            },
            stagedRows,
          );

          const reloaded = yield* repo.getStagedImport(
            input.accountId,
            stagingId,
          );
          if (!reloaded) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Staged import ${stagingId} could not be loaded.`,
              }),
            );
          }

          return buildStagedReviewData({
            staging: reloaded.staging,
            rows: reloaded.rows,
            accountSummary,
            existingTransactions: existing,
            allBankTransactions,
            allCreditCardTransactions,
            accounts,
            creditCards,
            now,
          });
        }),

      getStagedImportReview: (accountId, stagingId, now = new Date()) =>
        Effect.gen(function* () {
          const accountSummary = yield* repo.getAccountSummaryById(accountId);
          if (!accountSummary) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Account #${accountId} not found.`,
              }),
            );
          }
          const loaded = yield* repo.getStagedImport(accountId, stagingId);
          if (!loaded) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: "Staged import was not found or has already been completed.",
              }),
            );
          }
          const [
            existing,
            allBankTransactions,
            allCreditCardTransactions,
            accounts,
            creditCards,
          ] = yield* Effect.all([
            repo.listTransactionsForAccount(accountId),
            repo.listAllBankTransactions(),
            repo.listAllCreditCardTransactions(),
            repo.listAccountSummaries(),
            repo.listCreditCardSummaries(),
          ]);
          return buildStagedReviewData({
            staging: loaded.staging,
            rows: loaded.rows,
            accountSummary,
            existingTransactions: existing,
            allBankTransactions,
            allCreditCardTransactions,
            accounts,
            creditCards,
            now,
          });
        }),

      setStagedRowDecision: (
        accountId,
        stagingId,
        rowId,
        decision,
        now = new Date(),
      ) =>
        Effect.gen(function* () {
          const accountSummary = yield* repo.getAccountSummaryById(accountId);
          if (!accountSummary) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Account #${accountId} not found.`,
              }),
            );
          }
          const loaded = yield* repo.getStagedImport(accountId, stagingId);
          if (!loaded) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: "Staged import was not found or has already been completed.",
              }),
            );
          }
          const updated = yield* repo.updateStagedRowDecision(
            stagingId,
            rowId,
            decision,
          );
          if (!updated) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Staged row #${rowId} not found.`,
              }),
            );
          }
          const reloaded = yield* repo.getStagedImport(accountId, stagingId);
          if (!reloaded) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: "Staged import was not found.",
              }),
            );
          }
          const [
            existing,
            allBankTransactions,
            allCreditCardTransactions,
            accounts,
            creditCards,
          ] = yield* Effect.all([
            repo.listTransactionsForAccount(accountId),
            repo.listAllBankTransactions(),
            repo.listAllCreditCardTransactions(),
            repo.listAccountSummaries(),
            repo.listCreditCardSummaries(),
          ]);
          return buildStagedReviewData({
            staging: reloaded.staging,
            rows: reloaded.rows,
            accountSummary,
            existingTransactions: existing,
            allBankTransactions,
            allCreditCardTransactions,
            accounts,
            creditCards,
            now,
          });
        }),

      setStagedRowSelfTransfer: (
        accountId,
        stagingId,
        rowId,
        params,
        now = new Date(),
      ) =>
        Effect.gen(function* () {
          const accountSummary = yield* repo.getAccountSummaryById(accountId);
          if (!accountSummary) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Account #${accountId} not found.`,
              }),
            );
          }
          const loaded = yield* repo.getStagedImport(accountId, stagingId);
          if (!loaded) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: "Staged import was not found or has already been completed.",
              }),
            );
          }
          const targetRow = loaded.rows.find((r) => r.id === rowId);
          if (!targetRow) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Staged row #${rowId} not found.`,
              }),
            );
          }
          const enforcedType: BankTransactionType =
            targetRow.amountCents > 0
              ? "credit"
              : params.transactionType === "self-transfer"
                ? "self-transfer"
                : "payment";
          const enforcedLink =
            enforcedType === "payment" ? null : params.linkedTransactionId;

          yield* repo.updateStagedRowSelfTransfer(
            stagingId,
            rowId,
            enforcedType,
            enforcedLink,
          );
          const reloaded = yield* repo.getStagedImport(accountId, stagingId);
          if (!reloaded) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: "Staged import was not found.",
              }),
            );
          }
          const [
            existing,
            allBankTransactions,
            allCreditCardTransactions,
            accounts,
            creditCards,
          ] = yield* Effect.all([
            repo.listTransactionsForAccount(accountId),
            repo.listAllBankTransactions(),
            repo.listAllCreditCardTransactions(),
            repo.listAccountSummaries(),
            repo.listCreditCardSummaries(),
          ]);
          return buildStagedReviewData({
            staging: reloaded.staging,
            rows: reloaded.rows,
            accountSummary,
            existingTransactions: existing,
            allBankTransactions,
            allCreditCardTransactions,
            accounts,
            creditCards,
            now,
          });
        }),

      commitStagedImport: (accountId, stagingId, options) =>
        Effect.gen(function* () {
          const accountSummary = yield* repo.getAccountSummaryById(accountId);
          if (!accountSummary) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Account #${accountId} not found.`,
              }),
            );
          }
          const loaded = yield* repo.getStagedImport(accountId, stagingId);
          if (!loaded) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: "Staged import was not found or has already been completed.",
              }),
            );
          }
          const [
            existing,
            allBankTransactions,
            allCreditCardTransactions,
            accounts,
            creditCards,
          ] = yield* Effect.all([
            repo.listTransactionsForAccount(accountId),
            repo.listAllBankTransactions(),
            repo.listAllCreditCardTransactions(),
            repo.listAccountSummaries(),
            repo.listCreditCardSummaries(),
          ]);
          const review = buildStagedReviewData({
            staging: loaded.staging,
            rows: loaded.rows,
            accountSummary,
            existingTransactions: existing,
            allBankTransactions,
            allCreditCardTransactions,
            accounts,
            creditCards,
            now: new Date(),
          });

          const forceUpload = options?.forceUpload === true;

          if (!forceUpload && review.pendingDuplicateCount > 0) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message: `Please decide whether to keep or drop all ${review.pendingDuplicateCount} remaining suspected duplicate(s) before importing, or use Force Import.`,
              }),
            );
          }

          if (
            !forceUpload &&
            !review.balanceValidation.isBalanced &&
            options?.allowBalanceMismatch !== true
          ) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message:
                  "Projected balance does not match the CSV Current balance. Review suspected duplicates or force upload the file as-is.",
              }),
            );
          }

          const bankByTxnId = new Map(
            allBankTransactions.map((t) => [t.transactionId, t]),
          );

          // When force-uploading, import all rows that were not explicitly dropped
          const keptRows = forceUpload
            ? loaded.rows.filter((r) => r.decision !== "drop")
            : loaded.rows.filter((r) => r.decision === "keep");

          const toInsert: Array<{
            readonly occurredAt: string;
            readonly amountCents: number;
            readonly balanceCents?: number | null;
            readonly sortOrder?: number;
            readonly description: string;
            readonly notes: string;
            readonly expensePrimaryCategory: string | null;
            readonly transactionType: BankTransactionType;
            readonly selfTransferLink?: {
              readonly linkedTransactionId: number;
              readonly direction: "outgoing" | "incoming";
              readonly fromDescription: string;
            };
          }> = keptRows.map((row, idx) => {
            const txnType: BankTransactionType =
              row.amountCents > 0
                ? "credit"
                : row.transactionType === "self-transfer"
                  ? "self-transfer"
                  : "payment";
            let selfTransferLink:
              | {
                  readonly linkedTransactionId: number;
                  readonly direction: "outgoing" | "incoming";
                  readonly fromDescription: string;
                }
              | undefined;
            if (row.linkedTransactionId !== null) {
              if (row.amountCents < 0 && txnType === "self-transfer") {
                selfTransferLink = {
                  linkedTransactionId: row.linkedTransactionId,
                  direction: "outgoing",
                  fromDescription: row.description,
                };
              } else if (row.amountCents > 0) {
                const matchedFrom = bankByTxnId.get(row.linkedTransactionId);
                selfTransferLink = {
                  linkedTransactionId: row.linkedTransactionId,
                  direction: "incoming",
                  fromDescription: matchedFrom?.description ?? row.description,
                };
              }
            }
            return {
              occurredAt: row.occurredAt,
              amountCents: row.amountCents,
              balanceCents: row.currentBalanceCents,
              // stagedRows are already stored in chronological (oldest-first) order
              sortOrder: (idx + 1) * 1000,
              description: row.description,
              notes: row.notes,
              expensePrimaryCategory:
                row.amountCents <= 0 ? row.expensePrimaryCategory : null,
              transactionType: txnType,
              selfTransferLink,
            };
          });

          const seededOpeningBalanceCents =
            review.balanceValidation.seededOpeningBalanceCents;
          if (seededOpeningBalanceCents !== null && keptRows.length > 0) {
            yield* repo.updateAccountOpeningBalance(
              accountId,
              accountSummary.openingBalanceCents + seededOpeningBalanceCents,
            );
          }

          let importId: string | null = null;
          if (toInsert.length > 0) {
            importId = randomUUID();
            yield* repo.createTransactionsBatch(accountId, toInsert, {
              importId,
              filename: loaded.staging.filename,
              importedAt: new Date().toISOString(),
            });
          }

          const shouldMarkCurrent =
            options?.isCurrent !== undefined
              ? options.isCurrent
              : loaded.staging.isCurrent;
          if (shouldMarkCurrent) {
            yield* repo.upsertAccountSyncTimestamp(
              "bank",
              accountId,
              new Date().toISOString(),
            );
          }

          yield* repo.deleteStagedImport(accountId, stagingId);

          return {
            importId,
            importedCount: keptRows.length,
            skippedDuplicateCount: review.droppedRowCount,
            skippedPendingCount: loaded.staging.skippedPendingCount,
            skippedOtherStatusCount: loaded.staging.skippedOtherStatusCount,
            seededOpeningBalanceCents,
          };
        }),

      markAccountSynced: (accountId, now = new Date()) =>
        Effect.gen(function* () {
          const existing = yield* repo.getAccountSummaryById(accountId);
          if (!existing) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Account #${accountId} not found.`,
              }),
            );
          }
          yield* repo.upsertAccountSyncTimestamp(
            "bank",
            accountId,
            now.toISOString(),
          );
          const refreshed = yield* repo.getAccountSummaryById(accountId);
          return toAccountViewModel(refreshed ?? existing, now);
        }),

      reconcileAccountBalance: (
        accountId,
        targetBalanceDollars,
        now = new Date(),
      ) =>
        Effect.gen(function* () {
          const targetCents = parseDollarsToCents(targetBalanceDollars);
          if (targetCents === null) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message:
                  "Current balance must be a valid dollar amount (e.g. 5581.29).",
              }),
            );
          }
          const existing = yield* repo.getAccountSummaryById(accountId);
          if (!existing) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Account #${accountId} not found.`,
              }),
            );
          }
          const txns = yield* repo.listTransactionsForAccount(accountId);
          const adjs = yield* repo.listAdjustmentTransactionsForAccount(
            "bank",
            accountId,
          );
          const txnSum = txns.reduce((sum, t) => sum + t.amountCents, 0);
          const nonInitialAdjSum = adjs
            .filter((a) => !a.isInitial)
            .reduce((sum, a) => sum + a.amountCents, 0);
          const newOpeningBalanceCents = targetCents - txnSum - nonInitialAdjSum;
          const updated = yield* repo.updateAccountOpeningBalance(
            accountId,
            newOpeningBalanceCents,
          );
          return toAccountViewModel(updated, now);
        }),

      cancelStagedImport: (accountId, stagingId) =>
        Effect.gen(function* () {
          yield* repo.deleteStagedImport(accountId, stagingId);
        }),

      undoImport: (accountId, importId) =>
        Effect.gen(function* () {
          const trimmedId = importId.trim();
          if (!trimmedId) {
            return yield* Effect.fail(
              new FinanceValidationError({ message: "Import ID is required." }),
            );
          }
          const result = yield* repo.undoImport(accountId, trimmedId);
          if (!result) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Import ${trimmedId} not found for this account.`,
              }),
            );
          }
          return result;
        }),

      deleteTransaction: (accountId, transactionId) =>
        Effect.gen(function* () {
          const deleted = yield* repo.deleteTransaction(
            transactionId,
            accountId,
          );
          if (!deleted) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Transaction #${transactionId} not found.`,
              }),
            );
          }
        }),

      // --- Credit Cards ---

      listCreditCards: () => repo.listCreditCardSummaries(),

      getCreditCardDetail: (id, now = new Date()) =>
        Effect.gen(function* () {
          const summary = yield* repo.getCreditCardSummaryById(id);
          if (!summary) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Credit card #${id} not found.`,
              }),
            );
          }
          const [txns, imports, categories, transfers, institutions] =
            yield* Effect.all([
              repo.listTransactionsForCreditCard(id),
              repo.listImportsForCreditCard(id),
              repo.listDistinctExpenseCategories(),
              repo.listSelfTransfers(),
              repo.listInstitutions(),
            ]);
          const linkedTransactionIds = new Set<number>();
          for (const st of transfers) {
            linkedTransactionIds.add(st.fromTransactionId);
            linkedTransactionIds.add(st.toTransactionId);
          }
          return {
            card: toCreditCardViewModel(summary, now),
            transactions: withCreditCardRunningBalances(
              txns,
              summary.openingBalanceCents,
            ),
            imports,
            categories,
            linkedTransactionIds,
            institutions,
          };
        }),

      createCreditCard: (input) =>
        Effect.gen(function* () {
          const base = yield* validateCreditCardBaseFields(input);
          const inst = yield* resolveInstitution({
            institutionId: input.institutionId,
            fallbackName: input.issuer,
          });
          return yield* repo.createCreditCard({
            ...base,
            institutionId: inst.id,
            issuer: inst.name,
          });
        }),

      updateCreditCard: (id, input) =>
        Effect.gen(function* () {
          const base = yield* validateCreditCardBaseFields(input);
          const inst = yield* resolveInstitution({
            institutionId: input.institutionId,
            fallbackName: input.issuer,
          });
          return yield* repo.updateCreditCard(id, {
            ...base,
            institutionId: inst.id,
            issuer: inst.name,
          });
        }),

      deleteCreditCard: (id) =>
        Effect.gen(function* () {
          const deleted = yield* repo.deleteCreditCard(id);
          if (!deleted) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Credit card #${id} not found.`,
              }),
            );
          }
        }),

      createCreditCardTransaction: (input) =>
        Effect.gen(function* () {
          if (
            !Number.isInteger(input.creditCardId) ||
            input.creditCardId <= 0
          ) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message: "Please select a valid credit card.",
              }),
            );
          }
          const rawDate = input.date.trim();
          const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
            ? rawDate
            : normalizeIsoTimestamp(rawDate);
          if (!date) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message: "Transaction date is invalid.",
              }),
            );
          }
          const rawPosted = input.postedDate?.trim() ?? "";
          let postedDate: string | null = null;
          if (rawPosted.length > 0) {
            postedDate = /^\d{4}-\d{2}-\d{2}$/.test(rawPosted)
              ? rawPosted
              : normalizeIsoTimestamp(rawPosted);
            if (!postedDate) {
              return yield* Effect.fail(
                new FinanceValidationError({
                  message: "Posted date is invalid.",
                }),
              );
            }
          }
          const parsedCents = parseDollarsToCents(input.amountDollars);
          if (parsedCents === null) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message: "Amount must be a valid dollar amount (e.g. 45.25).",
              }),
            );
          }
          // Credit card sign convention: debit/charge > 0, credit/payment < 0
          let amountCents = parsedCents;
          if (input.direction === "debit") {
            amountCents = Math.abs(parsedCents);
          } else if (input.direction === "credit") {
            amountCents = -Math.abs(parsedCents);
          }
          if (amountCents === 0) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message: "Transaction amount cannot be $0.00.",
              }),
            );
          }
          const description = input.description.trim();
          const expensePrimaryCategory =
            amountCents > 0
              ? normalizeCategory(input.expensePrimaryCategory)
              : null;

          return yield* repo.createCreditCardTransaction({
            creditCardId: input.creditCardId,
            date,
            postedDate,
            amountCents,
            description,
            expensePrimaryCategory,
          });
        }),

      updateCreditCardTransactionCategory: (
        creditCardId,
        transactionRowId,
        category,
      ) =>
        Effect.gen(function* () {
          const updated = yield* repo.updateCreditCardTransactionCategory(
            creditCardId,
            transactionRowId,
            normalizeCategory(category),
          );
          if (!updated) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Credit card transaction #${transactionRowId} not found.`,
              }),
            );
          }
          return updated;
        }),

      deleteCreditCardTransaction: (creditCardId, transactionId) =>
        Effect.gen(function* () {
          const deleted = yield* repo.deleteCreditCardTransaction(
            transactionId,
            creditCardId,
          );
          if (!deleted) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Credit card transaction #${transactionId} not found.`,
              }),
            );
          }
        }),

      stageCreditCardCsv: (input, now = new Date()) =>
        Effect.gen(function* () {
          const cardSummary = yield* repo.getCreditCardSummaryById(
            input.creditCardId,
          );
          if (!cardSummary) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Credit card #${input.creditCardId} not found.`,
              }),
            );
          }

          let expectedBalanceCents: number | null = null;
          const rawExpected = input.expectedBalanceDollars?.trim() ?? "";
          if (rawExpected.length > 0) {
            const parsedBal = parseDollarsToCents(rawExpected);
            if (parsedBal === null) {
              return yield* Effect.fail(
                new FinanceValidationError({
                  message:
                    "Expected Current Balance must be a valid dollar amount (e.g. 245.50).",
                }),
              );
            }
            expectedBalanceCents = parsedBal;
          }

          const parsed = yield* Effect.try({
            try: () => parseCreditCardCsv(input.csvText),
            catch: (err) =>
              new FinanceValidationError({
                message:
                  err instanceof CsvParseError ? err.message : String(err),
              }),
          });

          const chronological = orderCreditCardCsvChronologically(
            parsed.transactions,
          );
          const [existing, allBankTransactions, accounts] = yield* Effect.all([
            repo.listTransactionsForCreditCard(input.creditCardId),
            repo.listAllBankTransactions(),
            repo.listAccountSummaries(),
          ]);
          const accountMap = new Map(accounts.map((a) => [a.id, a]));
          const existingKeys = new Set(
            existing.flatMap((t) => creditCardRowDateKeys(t)),
          );

          const stagingId = randomUUID();
          const createdAt = now.toISOString();

          const stagedRows = chronological.map((row, idx) => {
            const isSuspectedDuplicate = creditCardRowDateKeys(row).some((k) =>
              existingKeys.has(k),
            );
            const candidates = findCreditCardSelfTransferCandidates({
              date: row.date,
              amountCents: row.amountCents,
              allBankTransactions,
              accountMap,
            });
            const isSuspectedSelfTransfer = candidates.length > 0;
            const linkedTransactionId =
              candidates.length > 0 ? candidates[0]!.transactionId : null;

            return {
              rowOrder: idx,
              csvRowNumber: row.rowNumber,
              date: row.date,
              postedDate: row.postedDate,
              cardNo: row.cardNo,
              amountCents: row.amountCents,
              description: row.description,
              expensePrimaryCategory: row.expensePrimaryCategory,
              isSuspectedDuplicate,
              isSuspectedSelfTransfer,
              linkedTransactionId,
              decision: isSuspectedDuplicate
                ? ("pending" as const)
                : ("keep" as const),
            };
          });

          yield* repo.createStagedCreditCardImport(
            {
              stagingId,
              creditCardId: input.creditCardId,
              filename: (input.filename ?? "").trim(),
              isCurrent: input.isCurrent !== false,
              expectedBalanceCents,
              createdAt,
            },
            stagedRows,
          );

          const reloaded = yield* repo.getStagedCreditCardImport(
            input.creditCardId,
            stagingId,
          );
          if (!reloaded) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Staged credit card import ${stagingId} could not be loaded.`,
              }),
            );
          }

          return buildStagedCreditCardReviewData({
            staging: reloaded.staging,
            rows: reloaded.rows,
            cardSummary,
            existingTransactions: existing,
            allBankTransactions,
            accounts,
            now,
          });
        }),

      getStagedCreditCardImportReview: (
        creditCardId,
        stagingId,
        now = new Date(),
      ) =>
        Effect.gen(function* () {
          const cardSummary = yield* repo.getCreditCardSummaryById(creditCardId);
          if (!cardSummary) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Credit card #${creditCardId} not found.`,
              }),
            );
          }
          const loaded = yield* repo.getStagedCreditCardImport(
            creditCardId,
            stagingId,
          );
          if (!loaded) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message:
                  "Staged credit card import was not found or has already been completed.",
              }),
            );
          }
          const [existing, allBankTransactions, accounts] = yield* Effect.all([
            repo.listTransactionsForCreditCard(creditCardId),
            repo.listAllBankTransactions(),
            repo.listAccountSummaries(),
          ]);
          return buildStagedCreditCardReviewData({
            staging: loaded.staging,
            rows: loaded.rows,
            cardSummary,
            existingTransactions: existing,
            allBankTransactions,
            accounts,
            now,
          });
        }),

      setStagedCreditCardRowDecision: (
        creditCardId,
        stagingId,
        rowId,
        decision,
        now = new Date(),
      ) =>
        Effect.gen(function* () {
          const cardSummary = yield* repo.getCreditCardSummaryById(creditCardId);
          if (!cardSummary) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Credit card #${creditCardId} not found.`,
              }),
            );
          }
          const loaded = yield* repo.getStagedCreditCardImport(
            creditCardId,
            stagingId,
          );
          if (!loaded) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message:
                  "Staged credit card import was not found or has already been completed.",
              }),
            );
          }
          const updated = yield* repo.updateStagedCreditCardRowDecision(
            stagingId,
            rowId,
            decision,
          );
          if (!updated) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Staged credit card row #${rowId} not found.`,
              }),
            );
          }
          const reloaded = yield* repo.getStagedCreditCardImport(
            creditCardId,
            stagingId,
          );
          if (!reloaded) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: "Staged credit card import was not found.",
              }),
            );
          }
          const [existing, allBankTransactions, accounts] = yield* Effect.all([
            repo.listTransactionsForCreditCard(creditCardId),
            repo.listAllBankTransactions(),
            repo.listAccountSummaries(),
          ]);
          return buildStagedCreditCardReviewData({
            staging: reloaded.staging,
            rows: reloaded.rows,
            cardSummary,
            existingTransactions: existing,
            allBankTransactions,
            accounts,
            now,
          });
        }),

      setStagedCreditCardRowSelfTransfer: (
        creditCardId,
        stagingId,
        rowId,
        linkedTransactionId,
        now = new Date(),
      ) =>
        Effect.gen(function* () {
          const cardSummary = yield* repo.getCreditCardSummaryById(creditCardId);
          if (!cardSummary) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Credit card #${creditCardId} not found.`,
              }),
            );
          }
          const loaded = yield* repo.getStagedCreditCardImport(
            creditCardId,
            stagingId,
          );
          if (!loaded) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message:
                  "Staged credit card import was not found or has already been completed.",
              }),
            );
          }
          const updated = yield* repo.updateStagedCreditCardRowSelfTransfer(
            stagingId,
            rowId,
            linkedTransactionId,
          );
          if (!updated) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Staged credit card row #${rowId} not found.`,
              }),
            );
          }
          const reloaded = yield* repo.getStagedCreditCardImport(
            creditCardId,
            stagingId,
          );
          if (!reloaded) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: "Staged credit card import was not found.",
              }),
            );
          }
          const [existing, allBankTransactions, accounts] = yield* Effect.all([
            repo.listTransactionsForCreditCard(creditCardId),
            repo.listAllBankTransactions(),
            repo.listAccountSummaries(),
          ]);
          return buildStagedCreditCardReviewData({
            staging: reloaded.staging,
            rows: reloaded.rows,
            cardSummary,
            existingTransactions: existing,
            allBankTransactions,
            accounts,
            now,
          });
        }),

      commitStagedCreditCardImport: (creditCardId, stagingId, options) =>
        Effect.gen(function* () {
          const cardSummary = yield* repo.getCreditCardSummaryById(creditCardId);
          if (!cardSummary) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Credit card #${creditCardId} not found.`,
              }),
            );
          }
          const loaded = yield* repo.getStagedCreditCardImport(
            creditCardId,
            stagingId,
          );
          if (!loaded) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message:
                  "Staged credit card import was not found or has already been completed.",
              }),
            );
          }
          const [existing, allBankTransactions, accounts] = yield* Effect.all([
            repo.listTransactionsForCreditCard(creditCardId),
            repo.listAllBankTransactions(),
            repo.listAccountSummaries(),
          ]);
          const review = buildStagedCreditCardReviewData({
            staging: loaded.staging,
            rows: loaded.rows,
            cardSummary,
            existingTransactions: existing,
            allBankTransactions,
            accounts,
            now: new Date(),
          });

          const forceUpload = options?.forceUpload === true;

          if (!forceUpload && review.pendingDuplicateCount > 0) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message: `Please decide whether to keep or drop all ${review.pendingDuplicateCount} remaining suspected duplicate(s) before importing, or use Force Import.`,
              }),
            );
          }

          if (
            !forceUpload &&
            !review.balanceValidation.isBalanced &&
            options?.allowBalanceMismatch !== true
          ) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message:
                  "Projected credit card balance does not match the expected Current balance. Review suspected duplicates or force upload the file as-is.",
              }),
            );
          }

          const bankByTxnId = new Map(
            allBankTransactions.map((t) => [t.transactionId, t]),
          );

          const keptRows = forceUpload
            ? loaded.rows.filter((r) => r.decision !== "drop")
            : loaded.rows.filter((r) => r.decision === "keep");

          const toInsert = keptRows.map((row) => {
            let linkedFromBankTransaction:
              | {
                  readonly fromTransactionId: number;
                  readonly fromDescription: string;
                }
              | undefined;
            if (row.amountCents < 0 && row.linkedTransactionId !== null) {
              const matchedFrom = bankByTxnId.get(row.linkedTransactionId);
              linkedFromBankTransaction = {
                fromTransactionId: row.linkedTransactionId,
                fromDescription: matchedFrom?.description ?? row.description,
              };
            }
            return {
              date: row.date,
              postedDate: row.postedDate,
              amountCents: row.amountCents,
              description: row.description,
              expensePrimaryCategory:
                row.amountCents > 0 ? row.expensePrimaryCategory : null,
              linkedFromBankTransaction,
            };
          });

          let importId: string | null = null;
          if (toInsert.length > 0) {
            importId = randomUUID();
            yield* repo.createCreditCardTransactionsBatch(
              creditCardId,
              toInsert,
              {
                importId,
                filename: loaded.staging.filename,
                importedAt: new Date().toISOString(),
              },
            );
          }

          const shouldMarkCurrent =
            options?.isCurrent !== undefined
              ? options.isCurrent
              : loaded.staging.isCurrent;
          if (shouldMarkCurrent) {
            yield* repo.upsertAccountSyncTimestamp(
              "credit_card",
              creditCardId,
              new Date().toISOString(),
            );
          }

          yield* repo.deleteStagedCreditCardImport(creditCardId, stagingId);

          return {
            importId,
            importedCount: keptRows.length,
            skippedDuplicateCount: review.droppedRowCount,
          };
        }),

      markCreditCardSynced: (creditCardId, now = new Date()) =>
        Effect.gen(function* () {
          const existing = yield* repo.getCreditCardSummaryById(creditCardId);
          if (!existing) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Credit card #${creditCardId} not found.`,
              }),
            );
          }
          yield* repo.upsertAccountSyncTimestamp(
            "credit_card",
            creditCardId,
            now.toISOString(),
          );
          const refreshed = yield* repo.getCreditCardSummaryById(creditCardId);
          return toCreditCardViewModel(refreshed ?? existing, now);
        }),

      reconcileCreditCardBalance: (
        creditCardId,
        targetBalanceDollars,
        now = new Date(),
      ) =>
        Effect.gen(function* () {
          const targetCents = parseDollarsToCents(targetBalanceDollars);
          if (targetCents === null) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message:
                  "Current balance must be a valid dollar amount (e.g. 245.50).",
              }),
            );
          }
          const existing = yield* repo.getCreditCardSummaryById(creditCardId);
          if (!existing) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Credit card #${creditCardId} not found.`,
              }),
            );
          }
          const txns = yield* repo.listTransactionsForCreditCard(creditCardId);
          const adjs = yield* repo.listAdjustmentTransactionsForAccount(
            "credit_card",
            creditCardId,
          );
          const txnSum = txns.reduce((sum, t) => sum + t.amountCents, 0);
          const nonInitialAdjSum = adjs
            .filter((a) => !a.isInitial)
            .reduce((sum, a) => sum + a.amountCents, 0);
          const newOpeningBalanceCents = targetCents - txnSum - nonInitialAdjSum;
          const updated = yield* repo.updateCreditCardOpeningBalance(
            creditCardId,
            newOpeningBalanceCents,
          );
          return toCreditCardViewModel(updated, now);
        }),

      cancelStagedCreditCardImport: (creditCardId, stagingId) =>
        Effect.gen(function* () {
          yield* repo.deleteStagedCreditCardImport(creditCardId, stagingId);
        }),

      undoCreditCardImport: (creditCardId, importId) =>
        Effect.gen(function* () {
          const trimmedId = importId.trim();
          if (!trimmedId) {
            return yield* Effect.fail(
              new FinanceValidationError({ message: "Import ID is required." }),
            );
          }
          const result = yield* repo.undoCreditCardImport(
            creditCardId,
            trimmedId,
          );
          if (!result) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Import ${trimmedId} not found for this credit card.`,
              }),
            );
          }
          return result;
        }),

      getWeeklyExpensesVsBalance: (options) =>
        Effect.gen(function* () {
          const [bankTxns, ccTxns, accounts, creditCards] = yield* Effect.all([
            repo.listAllBankTransactions(),
            repo.listAllCreditCardTransactions(),
            repo.listAccountSummaries(),
            repo.listCreditCardSummaries(),
          ]);
          const trackedIssuers = creditCards.map((c) => c.issuer);
          const initialBankBalanceCents = accounts.reduce(
            (sum, a) => sum + a.openingBalanceCents,
            0,
          );
          return computeWeeklyExpensesVsBalance(
            bankTxns,
            ccTxns,
            trackedIssuers,
            {
              ...options,
              initialBankBalanceCents,
            },
          );
        }),

      getExpensesReport: (filter, now = new Date()) =>
        Effect.gen(function* () {
          const [bankTxns, ccTxns, accounts, creditCards] = yield* Effect.all([
            repo.listAllBankTransactions(),
            repo.listAllCreditCardTransactions(),
            repo.listAccountSummaries(),
            repo.listCreditCardSummaries(),
          ]);
          return buildExpensesReport({
            bankTransactions: bankTxns,
            creditCardTransactions: ccTxns,
            accounts,
            creditCards,
            filter,
            now,
          });
        }),

      getUnifiedTransactionsGrid: (options) =>
        Effect.gen(function* () {
          const [bankTxns, ccTxns, adjTxns, accounts, creditCards, transfers] =
            yield* Effect.all([
              repo.listAllBankTransactions(),
              repo.listAllCreditCardTransactions(),
              repo.listAllAdjustmentTransactions(),
              repo.listAccountSummaries(),
              repo.listCreditCardSummaries(),
              repo.listSelfTransfers(),
            ]);

          const accountMap = new Map(accounts.map((a) => [a.id, a]));
          const cardMap = new Map(creditCards.map((c) => [c.id, c]));
          const linkMap = new Map<number, number>();
          for (const st of transfers) {
            linkMap.set(st.fromTransactionId, st.toTransactionId);
            linkMap.set(st.toTransactionId, st.fromTransactionId);
          }

          const allItems: Array<Omit<UnifiedTransactionGridItem, "runningBalanceCents">> = [
            ...bankTxns.map((bt) => {
              const acct = accountMap.get(bt.accountId);
              const linkedTo = linkMap.get(bt.transactionId) ?? null;
              return {
                transactionId: bt.transactionId,
                rowId: bt.id,
                sourceType: "bank" as const,
                sourceId: bt.accountId,
                sourceName: acct
                  ? `${acct.institutionName} — ${acct.name} (•••• ${acct.lastFour})`
                  : `Account #${bt.accountId}`,
                date: toDateKey(bt.occurredAt),
                rawOccurredAt: bt.occurredAt,
                postedDate: null,
                description: bt.description,
                notes: bt.notes,
                amountCents: bt.amountCents,
                category: bt.expensePrimaryCategory,
                transactionType:
                  linkedTo !== null ? ("self-transfer" as const) : bt.transactionType,
                canEditType: true,
                canEditCategory: bt.amountCents <= 0,
                isLinked: linkedTo !== null,
                linkedTransactionId: linkedTo,
                datasource: bt.datasource,
              };
            }),
            ...ccTxns.map((ct) => {
              const card = cardMap.get(ct.creditCardId);
              const linkedTo = linkMap.get(ct.transactionId) ?? null;
              return {
                transactionId: ct.transactionId,
                rowId: ct.id,
                sourceType: "credit_card" as const,
                sourceId: ct.creditCardId,
                sourceName: card
                  ? `${card.issuer} — ${card.name} (•••• ${card.lastFourDigits})`
                  : `Card #${ct.creditCardId}`,
                date: toDateKey(ct.date),
                rawOccurredAt: ct.date,
                postedDate: ct.postedDate,
                description: ct.description,
                notes: "",
                amountCents: ct.amountCents,
                category: ct.expensePrimaryCategory,
                transactionType:
                  ct.amountCents > 0
                    ? ("charge" as const)
                    : linkedTo !== null
                      ? ("self-transfer" as const)
                      : ("credit" as const),
                canEditType: false,
                canEditCategory: ct.amountCents > 0,
                isLinked: linkedTo !== null,
                linkedTransactionId: linkedTo,
                datasource: ct.datasource,
              };
            }),
            ...adjTxns
              .filter((adj) => !adj.isInitial)
              .map((adj) => {
                const acct =
                  adj.accountType === "bank"
                    ? accountMap.get(adj.accountId)
                    : undefined;
                const card =
                  adj.accountType === "credit_card"
                    ? cardMap.get(adj.accountId)
                    : undefined;
                return {
                  transactionId: adj.transactionId,
                  rowId: adj.id,
                  sourceType: adj.accountType,
                  sourceId: adj.accountId,
                  sourceName:
                    adj.accountType === "bank"
                      ? acct
                        ? `${acct.institutionName} — ${acct.name} (•••• ${acct.lastFour})`
                        : `Account #${adj.accountId}`
                      : card
                        ? `${card.issuer} — ${card.name} (•••• ${card.lastFourDigits})`
                        : `Card #${adj.accountId}`,
                  date: toDateKey(adj.occurredAt),
                  rawOccurredAt: adj.occurredAt,
                  postedDate: null,
                  description: adj.description,
                  notes: "",
                  amountCents: adj.amountCents,
                  category: null,
                  transactionType: "adjustment" as const,
                  canEditType: false,
                  canEditCategory: false,
                  isLinked: false,
                  linkedTransactionId: null,
                  datasource: adj.datasource,
                };
              }),
          ];

          const netDelta = (it: {
            readonly sourceType: "bank" | "credit_card";
            readonly amountCents: number;
          }): number =>
            it.sourceType === "credit_card" ? -it.amountCents : it.amountCents;

          const baseOpeningNetBalanceCents =
            accounts.reduce((sum, a) => sum + a.openingBalanceCents, 0) -
            creditCards.reduce((sum, c) => sum + c.openingBalanceCents, 0);

          const query = (options?.search ?? "").trim().toLowerCase();
          const from = (options?.from ?? "").trim();
          const to = (options?.to ?? "").trim();

          const filtered = allItems.filter((it) => {
            if (from && it.date < from) return false;
            if (to && it.date > to) return false;
            if (
              query &&
              !(
                it.description.toLowerCase().includes(query) ||
                it.sourceName.toLowerCase().includes(query) ||
                (it.category ?? "").toLowerCase().includes(query) ||
                it.transactionType.toLowerCase().includes(query) ||
                String(it.transactionId).includes(query)
              )
            ) {
              return false;
            }
            return true;
          });

          // Sort filtered items chronologically (oldest first) to compute running balance
          const filteredAsc = [...filtered].sort((a, b) => {
            const dDiff = a.date.localeCompare(b.date);
            if (dDiff !== 0) return dDiff;
            return a.transactionId - b.transactionId;
          });

          const firstFiltered = filteredAsc[0];
          const rangeStart = from || firstFiltered?.date || "";
          const rangeEnd = to || "";

          // Starting balance = total net balance of all accounts/cards strictly before the range start
          let startingBalanceCents = baseOpeningNetBalanceCents;
          let postRangeBalanceCents = baseOpeningNetBalanceCents;

          for (const it of allItems) {
            const delta = netDelta(it);
            if (rangeStart && it.date < rangeStart) {
              startingBalanceCents += delta;
            }
            if (!rangeEnd || it.date <= rangeEnd) {
              postRangeBalanceCents += delta;
            }
          }

          let running = startingBalanceCents;
          const withBalancesAsc: UnifiedTransactionGridItem[] = filteredAsc.map(
            (it) => {
              running += netDelta(it);
              return {
                ...it,
                runningBalanceCents: running,
              };
            },
          );

          const computedEndingBalanceCents = running;
          const balanceDeltaCents =
            computedEndingBalanceCents - postRangeBalanceCents;

          return {
            items: withBalancesAsc.reverse(), // Date DESC, Transaction ID DESC
            startingBalanceCents,
            computedEndingBalanceCents,
            postRangeBalanceCents,
            balanceDeltaCents,
          };
        }),

      listAllUnifiedTransactions: (options) =>
        Effect.gen(function* () {
          // Reuse unified grid calculation and return items
          const [bankTxns, ccTxns, accounts, creditCards, transfers] =
            yield* Effect.all([
              repo.listAllBankTransactions(),
              repo.listAllCreditCardTransactions(),
              repo.listAccountSummaries(),
              repo.listCreditCardSummaries(),
              repo.listSelfTransfers(),
            ]);

          const accountMap = new Map(accounts.map((a) => [a.id, a]));
          const cardMap = new Map(creditCards.map((c) => [c.id, c]));
          const linkMap = new Map<number, number>();
          for (const st of transfers) {
            linkMap.set(st.fromTransactionId, st.toTransactionId);
            linkMap.set(st.toTransactionId, st.fromTransactionId);
          }

          const items: UnifiedTransactionGridItem[] = [
            ...bankTxns.map((bt): UnifiedTransactionGridItem => {
              const acct = accountMap.get(bt.accountId);
              const linkedTo = linkMap.get(bt.transactionId) ?? null;
              return {
                transactionId: bt.transactionId,
                rowId: bt.id,
                sourceType: "bank",
                sourceId: bt.accountId,
                sourceName: acct
                  ? `${acct.institutionName} — ${acct.name} (•••• ${acct.lastFour})`
                  : `Account #${bt.accountId}`,
                date: toDateKey(bt.occurredAt),
                rawOccurredAt: bt.occurredAt,
                postedDate: null,
                description: bt.description,
                notes: bt.notes,
                amountCents: bt.amountCents,
                category: bt.expensePrimaryCategory,
                transactionType:
                  linkedTo !== null ? "self-transfer" : bt.transactionType,
                canEditType: true,
                canEditCategory: bt.amountCents <= 0,
                isLinked: linkedTo !== null,
                linkedTransactionId: linkedTo,
                datasource: bt.datasource,
                runningBalanceCents: 0,
              };
            }),
            ...ccTxns.map((ct): UnifiedTransactionGridItem => {
              const card = cardMap.get(ct.creditCardId);
              const linkedTo = linkMap.get(ct.transactionId) ?? null;
              return {
                transactionId: ct.transactionId,
                rowId: ct.id,
                sourceType: "credit_card",
                sourceId: ct.creditCardId,
                sourceName: card
                  ? `${card.issuer} — ${card.name} (•••• ${card.lastFourDigits})`
                  : `Card #${ct.creditCardId}`,
                date: toDateKey(ct.date),
                rawOccurredAt: ct.date,
                postedDate: ct.postedDate,
                description: ct.description,
                notes: "",
                amountCents: ct.amountCents,
                category: ct.expensePrimaryCategory,
                transactionType:
                  ct.amountCents > 0
                    ? "charge"
                    : linkedTo !== null
                      ? "self-transfer"
                      : "credit",
                canEditType: false,
                canEditCategory: ct.amountCents > 0,
                isLinked: linkedTo !== null,
                linkedTransactionId: linkedTo,
                datasource: ct.datasource,
                runningBalanceCents: 0,
              };
            }),
          ];

          const query = (options?.search ?? "").trim().toLowerCase();
          const from = (options?.from ?? "").trim();
          const to = (options?.to ?? "").trim();
          const filtered = items.filter((it) => {
            if (from && it.date < from) return false;
            if (to && it.date > to) return false;
            if (
              query &&
              !(
                it.description.toLowerCase().includes(query) ||
                it.sourceName.toLowerCase().includes(query) ||
                (it.category ?? "").toLowerCase().includes(query) ||
                it.transactionType.toLowerCase().includes(query) ||
                String(it.transactionId).includes(query)
              )
            ) {
              return false;
            }
            return true;
          });

          return filtered.sort((a, b) => {
            const dDiff = b.date.localeCompare(a.date);
            if (dDiff !== 0) return dDiff;
            return b.transactionId - a.transactionId;
          });
        }),

      getTransactionModalDetail: (transactionId) =>
        Effect.gen(function* () {
          const [
            bankTxns,
            ccTxns,
            accounts,
            creditCards,
            transfers,
            categories,
          ] = yield* Effect.all([
            repo.listAllBankTransactions(),
            repo.listAllCreditCardTransactions(),
            repo.listAccountSummaries(),
            repo.listCreditCardSummaries(),
            repo.listSelfTransfers(),
            repo.listDistinctExpenseCategories(),
          ]);

          const accountMap = new Map(accounts.map((a) => [a.id, a]));
          const cardMap = new Map(creditCards.map((c) => [c.id, c]));

          const toCandidate = (txnId: number): SelfTransferCandidate | null => {
            const bt = bankTxns.find((t) => t.transactionId === txnId);
            if (bt) {
              const acct = accountMap.get(bt.accountId);
              return {
                transactionId: bt.transactionId,
                sourceType: "bank",
                sourceId: bt.accountId,
                sourceName: acct
                  ? `${acct.institutionName} — ${acct.name} (•••• ${acct.lastFour})`
                  : `Account #${bt.accountId}`,
                date: toDateKey(bt.occurredAt),
                amountCents: bt.amountCents,
                description: bt.description,
              };
            }
            const ct = ccTxns.find((t) => t.transactionId === txnId);
            if (ct) {
              const card = cardMap.get(ct.creditCardId);
              return {
                transactionId: ct.transactionId,
                sourceType: "credit_card",
                sourceId: ct.creditCardId,
                sourceName: card
                  ? `${card.issuer} — ${card.name} (•••• ${card.lastFourDigits})`
                  : `Card #${ct.creditCardId}`,
                date: toDateKey(ct.date),
                amountCents: ct.amountCents,
                description: ct.description,
              };
            }
            return null;
          };

          const linkedTransfer =
            transfers.find(
              (st) =>
                st.fromTransactionId === transactionId ||
                st.toTransactionId === transactionId,
            ) ?? null;
          const counterpartId = linkedTransfer
            ? linkedTransfer.fromTransactionId === transactionId
              ? linkedTransfer.toTransactionId
              : linkedTransfer.fromTransactionId
            : null;
          const linkedCounterpart =
            counterpartId !== null ? toCandidate(counterpartId) : null;

          const bt = bankTxns.find((t) => t.transactionId === transactionId);
          if (bt) {
            const acct = accountMap.get(bt.accountId);
            const candidates = findBankSelfTransferCandidates({
              accountId: bt.accountId,
              occurredAt: bt.occurredAt,
              amountCents: bt.amountCents,
              allBankTransactions: bankTxns,
              allCreditCardTransactions: ccTxns,
              accountMap,
              cardMap,
            });
            return {
              item: {
                transactionId: bt.transactionId,
                rowId: bt.id,
                sourceType: "bank",
                sourceId: bt.accountId,
                sourceName: acct
                  ? `${acct.institutionName} — ${acct.name} (•••• ${acct.lastFour})`
                  : `Account #${bt.accountId}`,
                date: toDateKey(bt.occurredAt),
                rawOccurredAt: bt.occurredAt,
                postedDate: null,
                description: bt.description,
                notes: bt.notes,
                amountCents: bt.amountCents,
                category: bt.expensePrimaryCategory,
                transactionType:
                  linkedTransfer !== null
                    ? "self-transfer"
                    : bt.transactionType,
                canEditType: true,
                canEditCategory: bt.amountCents <= 0,
                isLinked: linkedTransfer !== null,
                linkedTransactionId: counterpartId,
                datasource: bt.datasource,
                runningBalanceCents: 0,
              },
              linkedTransfer,
              linkedCounterpart,
              candidates,
              categories,
            };
          }

          const ct = ccTxns.find((t) => t.transactionId === transactionId);
          if (ct) {
            const card = cardMap.get(ct.creditCardId);
            const candidates = findCreditCardSelfTransferCandidates({
              date: ct.date,
              amountCents: ct.amountCents,
              allBankTransactions: bankTxns,
              accountMap,
            });
            return {
              item: {
                transactionId: ct.transactionId,
                rowId: ct.id,
                sourceType: "credit_card",
                sourceId: ct.creditCardId,
                sourceName: card
                  ? `${card.issuer} — ${card.name} (•••• ${card.lastFourDigits})`
                  : `Card #${ct.creditCardId}`,
                date: toDateKey(ct.date),
                rawOccurredAt: ct.date,
                postedDate: ct.postedDate,
                description: ct.description,
                notes: "",
                amountCents: ct.amountCents,
                category: ct.expensePrimaryCategory,
                transactionType:
                  ct.amountCents > 0
                    ? "charge"
                    : linkedTransfer !== null
                      ? "self-transfer"
                      : "credit",
                canEditType: false,
                canEditCategory: ct.amountCents > 0,
                isLinked: linkedTransfer !== null,
                linkedTransactionId: counterpartId,
                datasource: ct.datasource,
                runningBalanceCents: 0,
              },
              linkedTransfer,
              linkedCounterpart,
              candidates,
              categories,
            };
          }

          return yield* Effect.fail(
            new FinanceNotFoundError({
              message: `Transaction #${transactionId} not found.`,
            }),
          );
        }),

      updateTransactionFromModal: (transactionId, params) =>
        Effect.gen(function* () {
          const [bankTxns, ccTxns] = yield* Effect.all([
            repo.listAllBankTransactions(),
            repo.listAllCreditCardTransactions(),
          ]);

          const bt = bankTxns.find((t) => t.transactionId === transactionId);
          const ct = !bt
            ? ccTxns.find((t) => t.transactionId === transactionId)
            : undefined;

          if (!bt && !ct) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Transaction #${transactionId} not found.`,
              }),
            );
          }

          if (bt) {
            if (params.transactionType !== undefined) {
              yield* repo.updateBankTransactionType(
                bt.accountId,
                bt.id,
                params.transactionType,
              );
            }
            if (
              bt.amountCents <= 0 &&
              params.expensePrimaryCategory !== undefined
            ) {
              yield* repo.updateBankTransactionCategory(
                bt.accountId,
                bt.id,
                normalizeCategory(params.expensePrimaryCategory),
              );
            }
          } else if (ct) {
            if (
              ct.amountCents > 0 &&
              params.expensePrimaryCategory !== undefined
            ) {
              yield* repo.updateCreditCardTransactionCategory(
                ct.creditCardId,
                ct.id,
                normalizeCategory(params.expensePrimaryCategory),
              );
            }
          }

          // Update self_transfers link if specified
          if (params.linkedTransactionId !== undefined) {
            const targetId = params.linkedTransactionId;
            if (targetId === null) {
              yield* repo.unlinkSelfTransferForTransaction(transactionId);
            } else {
              if (targetId === transactionId) {
                return yield* Effect.fail(
                  new FinanceValidationError({
                    message: "Cannot link a transaction to itself.",
                  }),
                );
              }
              const otherBank = bankTxns.find(
                (t) => t.transactionId === targetId,
              );
              const otherCc = !otherBank
                ? ccTxns.find((t) => t.transactionId === targetId)
                : undefined;
              if (!otherBank && !otherCc) {
                return yield* Effect.fail(
                  new FinanceNotFoundError({
                    message: `Counter transaction #${targetId} not found.`,
                  }),
                );
              }

              // Determine from -> to direction: bank debit is always "from", bank credit or CC payment is "to"
              let fromId: number;
              let toId: number;
              let defaultDesc: string;

              if (bt && bt.amountCents < 0) {
                fromId = bt.transactionId;
                toId = targetId;
                defaultDesc = bt.description;
              } else if (otherBank && otherBank.amountCents < 0) {
                fromId = otherBank.transactionId;
                toId = transactionId;
                defaultDesc = otherBank.description;
              } else {
                return yield* Effect.fail(
                  new FinanceValidationError({
                    message:
                      "Self-transfer link requires a bank debit as the source transaction.",
                  }),
                );
              }

              const desc =
                (params.transferDescription ?? "").trim() || defaultDesc;
              yield* repo.setSelfTransferLink({
                fromTransactionId: fromId,
                toTransactionId: toId,
                description: desc,
              });
            }
          }

          // Reload updated detail
          return yield* Effect.suspend(() =>
            Effect.gen(function* () {
              const [
                b2,
                c2,
                accounts,
                creditCards,
                transfers,
                categories,
              ] = yield* Effect.all([
                repo.listAllBankTransactions(),
                repo.listAllCreditCardTransactions(),
                repo.listAccountSummaries(),
                repo.listCreditCardSummaries(),
                repo.listSelfTransfers(),
                repo.listDistinctExpenseCategories(),
              ]);

              const accountMap = new Map(accounts.map((a) => [a.id, a]));
              const cardMap = new Map(creditCards.map((c) => [c.id, c]));

              const toCandidate = (
                txnId: number,
              ): SelfTransferCandidate | null => {
                const b = b2.find((t) => t.transactionId === txnId);
                if (b) {
                  const acct = accountMap.get(b.accountId);
                  return {
                    transactionId: b.transactionId,
                    sourceType: "bank",
                    sourceId: b.accountId,
                    sourceName: acct
                      ? `${acct.institutionName} — ${acct.name} (•••• ${acct.lastFour})`
                      : `Account #${b.accountId}`,
                    date: toDateKey(b.occurredAt),
                    amountCents: b.amountCents,
                    description: b.description,
                  };
                }
                const c = c2.find((t) => t.transactionId === txnId);
                if (c) {
                  const card = cardMap.get(c.creditCardId);
                  return {
                    transactionId: c.transactionId,
                    sourceType: "credit_card",
                    sourceId: c.creditCardId,
                    sourceName: card
                      ? `${card.issuer} — ${card.name} (•••• ${card.lastFourDigits})`
                      : `Card #${c.creditCardId}`,
                    date: toDateKey(c.date),
                    amountCents: c.amountCents,
                    description: c.description,
                  };
                }
                return null;
              };

              const linkedTransfer =
                transfers.find(
                  (st) =>
                    st.fromTransactionId === transactionId ||
                    st.toTransactionId === transactionId,
                ) ?? null;
              const counterpartId = linkedTransfer
                ? linkedTransfer.fromTransactionId === transactionId
                  ? linkedTransfer.toTransactionId
                  : linkedTransfer.fromTransactionId
                : null;
              const linkedCounterpart =
                counterpartId !== null ? toCandidate(counterpartId) : null;

              const updatedBt = b2.find(
                (t) => t.transactionId === transactionId,
              );
              if (updatedBt) {
                const acct = accountMap.get(updatedBt.accountId);
                return {
                  item: {
                    transactionId: updatedBt.transactionId,
                    rowId: updatedBt.id,
                    sourceType: "bank" as const,
                    sourceId: updatedBt.accountId,
                    sourceName: acct
                      ? `${acct.institutionName} — ${acct.name} (•••• ${acct.lastFour})`
                      : `Account #${updatedBt.accountId}`,
                    date: toDateKey(updatedBt.occurredAt),
                    rawOccurredAt: updatedBt.occurredAt,
                    postedDate: null,
                    description: updatedBt.description,
                    notes: updatedBt.notes,
                    amountCents: updatedBt.amountCents,
                    category: updatedBt.expensePrimaryCategory,
                    transactionType:
                      linkedTransfer !== null
                        ? ("self-transfer" as const)
                        : updatedBt.transactionType,
                    canEditType: true,
                    canEditCategory: updatedBt.amountCents <= 0,
                    isLinked: linkedTransfer !== null,
                    linkedTransactionId: counterpartId,
                    datasource: updatedBt.datasource,
                    runningBalanceCents: 0,
                  },
                  linkedTransfer,
                  linkedCounterpart,
                  candidates: findBankSelfTransferCandidates({
                    accountId: updatedBt.accountId,
                    occurredAt: updatedBt.occurredAt,
                    amountCents: updatedBt.amountCents,
                    allBankTransactions: b2,
                    allCreditCardTransactions: c2,
                    accountMap,
                    cardMap,
                  }),
                  categories,
                };
              }

              const updatedCt = c2.find(
                (t) => t.transactionId === transactionId,
              )!;
              const card = cardMap.get(updatedCt.creditCardId);
              return {
                item: {
                  transactionId: updatedCt.transactionId,
                  rowId: updatedCt.id,
                  sourceType: "credit_card" as const,
                  sourceId: updatedCt.creditCardId,
                  sourceName: card
                    ? `${card.issuer} — ${card.name} (•••• ${card.lastFourDigits})`
                    : `Card #${updatedCt.creditCardId}`,
                  date: toDateKey(updatedCt.date),
                  rawOccurredAt: updatedCt.date,
                  postedDate: updatedCt.postedDate,
                  description: updatedCt.description,
                  notes: "",
                  amountCents: updatedCt.amountCents,
                  category: updatedCt.expensePrimaryCategory,
                  transactionType:
                    updatedCt.amountCents > 0
                      ? ("charge" as const)
                      : linkedTransfer !== null
                        ? ("self-transfer" as const)
                        : ("credit" as const),
                  canEditType: false,
                  canEditCategory: updatedCt.amountCents > 0,
                  isLinked: linkedTransfer !== null,
                  linkedTransactionId: counterpartId,
                  datasource: updatedCt.datasource,
                  runningBalanceCents: 0,
                },
                linkedTransfer,
                linkedCounterpart,
                candidates: findCreditCardSelfTransferCandidates({
                  date: updatedCt.date,
                  amountCents: updatedCt.amountCents,
                  allBankTransactions: b2,
                  accountMap,
                }),
                categories,
              };
            }),
          );
        }),

      stageAutoLinkSelfTransfers: () =>
        Effect.gen(function* () {
          const [bankTxns, ccTxns, accounts, creditCards, existingLinks] =
            yield* Effect.all([
              repo.listAllBankTransactions(),
              repo.listAllCreditCardTransactions(),
              repo.listAccountSummaries(),
              repo.listCreditCardSummaries(),
              repo.listSelfTransfers(),
            ]);

          const claimedIds = new Set<number>();
          for (const st of existingLinks) {
            claimedIds.add(st.fromTransactionId);
            claimedIds.add(st.toTransactionId);
          }

          const bankDebits = [...bankTxns]
            .filter((t) => t.amountCents < 0)
            .sort((a, b) => {
              const d = toDateKey(a.occurredAt).localeCompare(
                toDateKey(b.occurredAt),
              );
              return d !== 0 ? d : a.transactionId - b.transactionId;
            });

          const bankCredits = bankTxns.filter((t) => t.amountCents > 0);
          const ccPayments = ccTxns.filter((t) => t.amountCents < 0);

          const stagedPairs: Array<{
            readonly fromTransactionId: number;
            readonly toTransactionId: number;
            readonly description: string;
            readonly dateDiffDays: number;
          }> = [];

          for (const debit of bankDebits) {
            if (claimedIds.has(debit.transactionId)) continue;
            const absAmt = Math.abs(debit.amountCents);
            const debitDate = toDateKey(debit.occurredAt);

            let bestToId: number | null = null;
            let bestDiff = Number.POSITIVE_INFINITY;

            // 1) Credit card payment credits (money transferred TO a credit card)
            for (const cp of ccPayments) {
              if (claimedIds.has(cp.transactionId)) continue;
              if (Math.abs(cp.amountCents) !== absAmt) continue;
              const diff = dateDiffDays(debitDate, toDateKey(cp.date));
              if (diff <= SELF_TRANSFER_DATE_WINDOW_DAYS && diff < bestDiff) {
                bestDiff = diff;
                bestToId = cp.transactionId;
              }
            }

            // 2) Credits in other bank accounts
            for (const bc of bankCredits) {
              if (claimedIds.has(bc.transactionId)) continue;
              if (bc.accountId === debit.accountId) continue;
              if (bc.amountCents !== absAmt) continue;
              const diff = dateDiffDays(debitDate, toDateKey(bc.occurredAt));
              if (diff <= SELF_TRANSFER_DATE_WINDOW_DAYS && diff < bestDiff) {
                bestDiff = diff;
                bestToId = bc.transactionId;
              }
            }

            if (bestToId !== null) {
              claimedIds.add(debit.transactionId);
              claimedIds.add(bestToId);
              stagedPairs.push({
                fromTransactionId: debit.transactionId,
                toTransactionId: bestToId,
                description: debit.description,
                dateDiffDays: bestDiff,
              });
            }
          }

          const stagingId = randomUUID();
          yield* repo.createAutoLinkStaging(stagingId, stagedPairs);

          const accountMap = new Map(accounts.map((a) => [a.id, a]));
          const cardMap = new Map(creditCards.map((c) => [c.id, c]));
          const bankById = new Map(bankTxns.map((t) => [t.transactionId, t]));
          const ccById = new Map(ccTxns.map((t) => [t.transactionId, t]));
          const rows = (yield* repo.getAutoLinkStagingRows(stagingId)) ?? [];

          const toCand = (txnId: number): SelfTransferCandidate | null => {
            const b = bankById.get(txnId);
            if (b) {
              const acct = accountMap.get(b.accountId);
              return {
                transactionId: b.transactionId,
                sourceType: "bank",
                sourceId: b.accountId,
                sourceName: acct
                  ? `${acct.institutionName} — ${acct.name} (•••• ${acct.lastFour})`
                  : `Account #${b.accountId}`,
                date: toDateKey(b.occurredAt),
                amountCents: b.amountCents,
                description: b.description,
              };
            }
            const c = ccById.get(txnId);
            if (c) {
              const card = cardMap.get(c.creditCardId);
              return {
                transactionId: c.transactionId,
                sourceType: "credit_card",
                sourceId: c.creditCardId,
                sourceName: card
                  ? `${card.issuer} — ${card.name} (•••• ${card.lastFourDigits})`
                  : `Card #${c.creditCardId}`,
                date: toDateKey(c.date),
                amountCents: c.amountCents,
                description: c.description,
              };
            }
            return null;
          };

          const pairs: StagedAutoLinkPairView[] = [];
          for (const r of rows) {
            const from = toCand(r.fromTransactionId);
            const to = toCand(r.toTransactionId);
            if (from && to) {
              pairs.push({
                id: r.id,
                from,
                to,
                description: r.description,
                dateDiffDays: r.dateDiffDays,
                vetoed: r.vetoed,
              });
            }
          }

          return {
            stagingId,
            pairs,
            approvedCount: pairs.filter((p) => !p.vetoed).length,
            vetoedCount: pairs.filter((p) => p.vetoed).length,
          };
        }),

      getStagedAutoLinkReview: (stagingId) =>
        Effect.gen(function* () {
          const rows = yield* repo.getAutoLinkStagingRows(stagingId);
          if (!rows) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message:
                  "Staged auto-link session was not found or has already been completed.",
              }),
            );
          }
          const [bankTxns, ccTxns, accounts, creditCards] = yield* Effect.all([
            repo.listAllBankTransactions(),
            repo.listAllCreditCardTransactions(),
            repo.listAccountSummaries(),
            repo.listCreditCardSummaries(),
          ]);

          const accountMap = new Map(accounts.map((a) => [a.id, a]));
          const cardMap = new Map(creditCards.map((c) => [c.id, c]));
          const bankById = new Map(bankTxns.map((t) => [t.transactionId, t]));
          const ccById = new Map(ccTxns.map((t) => [t.transactionId, t]));

          const toCand = (txnId: number): SelfTransferCandidate | null => {
            const b = bankById.get(txnId);
            if (b) {
              const acct = accountMap.get(b.accountId);
              return {
                transactionId: b.transactionId,
                sourceType: "bank",
                sourceId: b.accountId,
                sourceName: acct
                  ? `${acct.institutionName} — ${acct.name} (•••• ${acct.lastFour})`
                  : `Account #${b.accountId}`,
                date: toDateKey(b.occurredAt),
                amountCents: b.amountCents,
                description: b.description,
              };
            }
            const c = ccById.get(txnId);
            if (c) {
              const card = cardMap.get(c.creditCardId);
              return {
                transactionId: c.transactionId,
                sourceType: "credit_card",
                sourceId: c.creditCardId,
                sourceName: card
                  ? `${card.issuer} — ${card.name} (•••• ${card.lastFourDigits})`
                  : `Card #${c.creditCardId}`,
                date: toDateKey(c.date),
                amountCents: c.amountCents,
                description: c.description,
              };
            }
            return null;
          };

          const pairs: StagedAutoLinkPairView[] = [];
          for (const r of rows) {
            const from = toCand(r.fromTransactionId);
            const to = toCand(r.toTransactionId);
            if (from && to) {
              pairs.push({
                id: r.id,
                from,
                to,
                description: r.description,
                dateDiffDays: r.dateDiffDays,
                vetoed: r.vetoed,
              });
            }
          }

          return {
            stagingId,
            pairs,
            approvedCount: pairs.filter((p) => !p.vetoed).length,
            vetoedCount: pairs.filter((p) => p.vetoed).length,
          };
        }),

      setStagedAutoLinkVeto: (stagingId, rowId, vetoed) =>
        Effect.gen(function* () {
          const updated = yield* repo.setAutoLinkRowVetoed(
            stagingId,
            rowId,
            vetoed,
          );
          if (!updated) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Staged link #${rowId} not found.`,
              }),
            );
          }
          const rows = yield* repo.getAutoLinkStagingRows(stagingId);
          if (!rows) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: "Staged auto-link session not found.",
              }),
            );
          }
          const [bankTxns, ccTxns, accounts, creditCards] = yield* Effect.all([
            repo.listAllBankTransactions(),
            repo.listAllCreditCardTransactions(),
            repo.listAccountSummaries(),
            repo.listCreditCardSummaries(),
          ]);

          const accountMap = new Map(accounts.map((a) => [a.id, a]));
          const cardMap = new Map(creditCards.map((c) => [c.id, c]));
          const bankById = new Map(bankTxns.map((t) => [t.transactionId, t]));
          const ccById = new Map(ccTxns.map((t) => [t.transactionId, t]));

          const toCand = (txnId: number): SelfTransferCandidate | null => {
            const b = bankById.get(txnId);
            if (b) {
              const acct = accountMap.get(b.accountId);
              return {
                transactionId: b.transactionId,
                sourceType: "bank",
                sourceId: b.accountId,
                sourceName: acct
                  ? `${acct.institutionName} — ${acct.name} (•••• ${acct.lastFour})`
                  : `Account #${b.accountId}`,
                date: toDateKey(b.occurredAt),
                amountCents: b.amountCents,
                description: b.description,
              };
            }
            const c = ccById.get(txnId);
            if (c) {
              const card = cardMap.get(c.creditCardId);
              return {
                transactionId: c.transactionId,
                sourceType: "credit_card",
                sourceId: c.creditCardId,
                sourceName: card
                  ? `${card.issuer} — ${card.name} (•••• ${card.lastFourDigits})`
                  : `Card #${c.creditCardId}`,
                date: toDateKey(c.date),
                amountCents: c.amountCents,
                description: c.description,
              };
            }
            return null;
          };

          const pairs: StagedAutoLinkPairView[] = [];
          for (const r of rows) {
            const from = toCand(r.fromTransactionId);
            const to = toCand(r.toTransactionId);
            if (from && to) {
              pairs.push({
                id: r.id,
                from,
                to,
                description: r.description,
                dateDiffDays: r.dateDiffDays,
                vetoed: r.vetoed,
              });
            }
          }

          return {
            stagingId,
            pairs,
            approvedCount: pairs.filter((p) => !p.vetoed).length,
            vetoedCount: pairs.filter((p) => p.vetoed).length,
          };
        }),

      commitStagedAutoLinks: (stagingId) =>
        Effect.gen(function* () {
          const result = yield* repo.commitAutoLinkStaging(stagingId);
          if (!result) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message:
                  "Staged auto-link session was not found or has already been completed.",
              }),
            );
          }
          return result;
        }),

      cancelStagedAutoLinks: (stagingId) =>
        repo.deleteAutoLinkStaging(stagingId),

      listImportedFilenames: () => repo.listImportedFilenames(),

      deleteTransactionsByFilename: (filename) =>
        Effect.gen(function* () {
          const trimmed = filename.trim();
          if (!trimmed) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message: "Please select a file name to delete.",
              }),
            );
          }
          return yield* repo.deleteTransactionsByFilename(trimmed);
        }),

      bulkCategorizeTransactions: (transactionIds, category) =>
        Effect.gen(function* () {
          const validIds = Array.from(
            new Set(transactionIds.filter((n) => Number.isInteger(n) && n > 0)),
          );
          if (validIds.length === 0) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message: "Select at least one transaction to categorize.",
              }),
            );
          }
          return yield* repo.bulkUpdateExpenseCategory(
            validIds,
            normalizeCategory(category),
          );
        }),

      getTransactionRepairOverview: () =>
        Effect.gen(function* () {
          const [accounts, creditCards, allBankTxns, allCcTxns, allAdjs] =
            yield* Effect.all([
              repo.listAccountSummaries(),
              repo.listCreditCardSummaries(),
              repo.listAllBankTransactions(),
              repo.listAllCreditCardTransactions(),
              repo.listAllAdjustmentTransactions(),
            ]);

          const bankByAcct = new Map<number, TransactionRecord[]>();
          for (const t of allBankTxns) {
            const list = bankByAcct.get(t.accountId) ?? [];
            list.push(t);
            bankByAcct.set(t.accountId, list);
          }
          const ccByCard = new Map<number, CreditCardTransactionRecord[]>();
          for (const t of allCcTxns) {
            const list = ccByCard.get(t.creditCardId) ?? [];
            list.push(t);
            ccByCard.set(t.creditCardId, list);
          }
          const adjByKey = new Map<string, AdjustmentTransactionRecord[]>();
          for (const a of allAdjs) {
            const k = `${a.accountType}:${a.accountId}`;
            const list = adjByKey.get(k) ?? [];
            list.push(a);
            adjByKey.set(k, list);
          }

          const cards: AccountRepairCard[] = [
            ...accounts.map((acct) =>
              buildAccountDiagnosis(
                "bank",
                acct.id,
                acct.name,
                acct.institutionName,
                acct.lastFour,
                acct.openingBalanceCents,
                acct.currentBalanceCents,
                bankByAcct.get(acct.id) ?? [],
                [],
                adjByKey.get(`bank:${acct.id}`) ?? [],
              ).card,
            ),
            ...creditCards.map((card) =>
              buildAccountDiagnosis(
                "credit_card",
                card.id,
                card.name,
                card.issuer,
                card.lastFourDigits,
                card.openingBalanceCents,
                card.currentBalanceCents,
                [],
                ccByCard.get(card.id) ?? [],
                adjByKey.get(`credit_card:${card.id}`) ?? [],
              ).card,
            ),
          ];

          // Sort accounts with issues first, then by institution + name
          cards.sort((a, b) => {
            if (a.issues.length !== b.issues.length) {
              return b.issues.length - a.issues.length;
            }
            const instDiff = a.institutionName.localeCompare(b.institutionName);
            if (instDiff !== 0) return instDiff;
            return a.name.localeCompare(b.name);
          });

          return cards;
        }),

      diagnoseAccountBalance: (accountType, accountId) =>
        Effect.gen(function* () {
          if (accountType === "bank") {
            const acct = yield* repo.getAccountSummaryById(accountId);
            if (!acct) {
              return yield* Effect.fail(
                new FinanceNotFoundError({
                  message: `Account #${accountId} not found.`,
                }),
              );
            }
            const [txns, adjs] = yield* Effect.all([
              repo.listTransactionsForAccount(accountId),
              repo.listAdjustmentTransactionsForAccount("bank", accountId),
            ]);
            return buildAccountDiagnosis(
              "bank",
              acct.id,
              acct.name,
              acct.institutionName,
              acct.lastFour,
              acct.openingBalanceCents,
              acct.currentBalanceCents,
              txns,
              [],
              adjs,
            );
          }

          const card = yield* repo.getCreditCardSummaryById(accountId);
          if (!card) {
            return yield* Effect.fail(
              new FinanceNotFoundError({
                message: `Credit card #${accountId} not found.`,
              }),
            );
          }
          const [txns, adjs] = yield* Effect.all([
            repo.listTransactionsForCreditCard(accountId),
            repo.listAdjustmentTransactionsForAccount("credit_card", accountId),
          ]);
          return buildAccountDiagnosis(
            "credit_card",
            card.id,
            card.name,
            card.issuer,
            card.lastFourDigits,
            card.openingBalanceCents,
            card.currentBalanceCents,
            [],
            txns,
            adjs,
          );
        }),

      insertCorrectiveTransaction: (params) =>
        Effect.gen(function* () {
          const amountCents = parseDollarsToCents(params.amountDollars);
          if (amountCents === null || amountCents === 0) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message: "Amount must be a non-zero dollar amount (e.g. -50.00 or 25.00).",
              }),
            );
          }
          const ymd = params.date.trim().slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message: "Date must be a valid YYYY-MM-DD date.",
              }),
            );
          }
          const description = params.description.trim();
          if (!description) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message: "Description is required.",
              }),
            );
          }
          return yield* repo.insertCorrectiveTransaction({
            kind: params.kind,
            accountType: params.accountType,
            accountId: params.accountId,
            date: ymd,
            amountCents,
            description,
            expensePrimaryCategory: normalizeCategory(
              params.expensePrimaryCategory,
            ),
            afterTransactionId: params.afterTransactionId ?? null,
            beforeTransactionId: params.beforeTransactionId ?? null,
          });
        }),

      swapTransactionSortOrder: (params) =>
        repo.swapTransactionSortOrder(params),

      getProjectionBaseline: (lookbackMonths, now = new Date()) =>
        Effect.gen(function* () {
          const [
            accounts,
            creditCards,
            bankTxns,
            ccTxns,
            selfTransfers,
            users,
          ] = yield* Effect.all([
            repo.listAccountSummaries(),
            repo.listCreditCardSummaries(),
            repo.listAllBankTransactions(),
            repo.listAllCreditCardTransactions(),
            repo.listSelfTransfers(),
            repo.listActiveUsers(),
          ]);

          const startingNetBalanceCents =
            accounts.reduce((s, a) => s + a.currentBalanceCents, 0) -
            creditCards.reduce((s, c) => s + c.currentBalanceCents, 0);

          const baseline = deriveLookbackBaseline({
            lookbackMonths: normalizeLookbackMonths(lookbackMonths),
            bankTransactions: bankTxns,
            creditCardTransactions: ccTxns,
            creditCards,
            selfTransfers,
            startingNetBalanceCents,
            now,
          });

          return { baseline, users };
        }),

      getProjectionWorkspace: ({
        currentUserId,
        savedProjectionId,
        lookbackMonths,
        now = new Date(),
      }) =>
        Effect.gen(function* () {
          const [
            accounts,
            creditCards,
            bankTxns,
            ccTxns,
            selfTransfers,
            users,
            savedProjections,
          ] = yield* Effect.all([
            repo.listAccountSummaries(),
            repo.listCreditCardSummaries(),
            repo.listAllBankTransactions(),
            repo.listAllCreditCardTransactions(),
            repo.listSelfTransfers(),
            repo.listActiveUsers(),
            repo.listSavedProjections(currentUserId),
          ]);

          const saved =
            savedProjectionId != null
              ? (savedProjections.find((p) => p.id === savedProjectionId) ??
                (yield* repo.getSavedProjectionById(savedProjectionId)))
              : null;

          const effectiveLookback = normalizeLookbackMonths(
            lookbackMonths ?? saved?.lookbackMonths ?? 12,
          );
          const startingNetBalanceCents =
            accounts.reduce((s, a) => s + a.currentBalanceCents, 0) -
            creditCards.reduce((s, c) => s + c.currentBalanceCents, 0);

          const baseline = deriveLookbackBaseline({
            lookbackMonths: effectiveLookback,
            bankTransactions: bankTxns,
            creditCardTransactions: ccTxns,
            creditCards,
            selfTransfers,
            startingNetBalanceCents,
            now,
          });

          const defaultSources = buildDefaultIncomeSources({
            users,
            currentUserId,
            derivedQuarterlyIncomeCents: baseline.derivedQuarterlyIncomeCents,
          });

          const mergedSources: ProjectionIncomeSourceConfig[] = saved
            ? defaultSources.map((def) => {
                const match = saved.incomeSources.find(
                  (s) => s.id === def.id || (s.userId === def.userId && s.sourceType === def.sourceType),
                );
                return match
                  ? {
                      ...def,
                      selected: Boolean(match.selected),
                      quarterlyIncomeCents: Number(match.quarterlyIncomeCents ?? 0),
                      annualIncreasePercent: Number(match.annualIncreasePercent ?? 0),
                    }
                  : def;
              })
            : [...defaultSources];

          const config: ProjectionConfig = saved
            ? {
                savedProjectionId: saved.id,
                savedProjectionName: saved.name,
                horizonYears: saved.horizonYears,
                lookbackMonths: effectiveLookback,
                inflationPercent: saved.inflationPercent,
                quarterlyExpenseCents: saved.quarterlyExpenseCents,
                incomeSources: mergedSources,
                oneOffs: saved.oneOffs,
              }
            : {
                savedProjectionId: null,
                savedProjectionName: null,
                horizonYears: 1,
                lookbackMonths: effectiveLookback,
                inflationPercent: 3.0,
                quarterlyExpenseCents: baseline.derivedQuarterlyExpenseCents,
                incomeSources: mergedSources,
                oneOffs: [],
              };

          const result = computeQuarterlyProjection({ config, baseline, now });
          return { result, savedProjections, users };
        }),

      computeProjection: (config, now = new Date()) =>
        Effect.gen(function* () {
          const [accounts, creditCards, bankTxns, ccTxns, selfTransfers] =
            yield* Effect.all([
              repo.listAccountSummaries(),
              repo.listCreditCardSummaries(),
              repo.listAllBankTransactions(),
              repo.listAllCreditCardTransactions(),
              repo.listSelfTransfers(),
            ]);

          const startingNetBalanceCents =
            accounts.reduce((s, a) => s + a.currentBalanceCents, 0) -
            creditCards.reduce((s, c) => s + c.currentBalanceCents, 0);

          const baseline = deriveLookbackBaseline({
            lookbackMonths: normalizeLookbackMonths(config.lookbackMonths),
            bankTransactions: bankTxns,
            creditCardTransactions: ccTxns,
            creditCards,
            selfTransfers,
            startingNetBalanceCents,
            now,
          });

          return computeQuarterlyProjection({ config, baseline, now });
        }),

      saveProjection: (params) =>
        Effect.gen(function* () {
          const trimmedName = params.name.trim();
          if (!trimmedName) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message: "Projection name is required.",
              }),
            );
          }
          const payload = {
            name: trimmedName,
            horizonYears: normalizeHorizonYears(params.horizonYears),
            lookbackMonths: normalizeLookbackMonths(params.lookbackMonths),
            inflationPercent: Number.isFinite(params.inflationPercent)
              ? params.inflationPercent
              : 0,
            quarterlyExpenseCents: Math.max(
              0,
              Math.round(params.quarterlyExpenseCents),
            ),
            incomeSources: params.incomeSources,
            oneOffs: params.oneOffs,
          };

          if (params.mode === "update" && params.existingId !== null) {
            return yield* repo.updateSavedProjection(
              params.existingId,
              payload,
            );
          }
          return yield* repo.createSavedProjection({
            userId: params.userId,
            ...payload,
          });
        }),

      deleteSavedProjection: (id) => repo.deleteSavedProjection(id),
    } satisfies FinanceServiceApi;
  }),
);
