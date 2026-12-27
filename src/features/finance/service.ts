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
  type AccountSummary,
  type AccountViewModel,
  type BalanceValidationSummary,
  buildDashboardSummary,
  type CreateAccountInput,
  type CreateCreditCardInput,
  type CreateCreditCardTransactionInput,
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
  type MisalignedTransactionInfo,
  normalizeIsoTimestamp,
  normalizeLastFour,
  parseAccountType,
  parseDollarsToCents,
  parseTimestampMs,
  type StagedCreditCardDuplicateReviewItem,
  type StagedCreditCardImportRecord,
  type StagedCreditCardImportReviewData,
  type StagedCreditCardImportRowRecord,
  type StagedDuplicateReviewItem,
  type StagedImportRecord,
  type StagedImportReviewData,
  type StagedImportRowRecord,
  toAccountViewModel,
  toCreditCardViewModel,
  type TransactionImportRecord,
  type TransactionRecord,
  type TransactionWithRunningBalance,
  type UpdateAccountInput,
  type UpdateCreditCardInput,
  withCreditCardRunningBalances,
  withRunningBalances,
} from "./domain.js";
import {
  buildExpensesReport,
  computeWeeklyExpensesVsBalance,
  type ExpensesReportData,
  type ExpensesReportFilter,
  type WeeklyExpensesVsBalanceSeries,
} from "./expenses.js";
import { FinanceRepository } from "./repository.js";

export interface AccountDetailData {
  readonly account: AccountViewModel;
  readonly transactions: ReadonlyArray<TransactionWithRunningBalance>;
  readonly imports: ReadonlyArray<TransactionImportRecord>;
  readonly categories: ReadonlyArray<string>;
}

export interface CreditCardDetailData {
  readonly card: CreditCardViewModel;
  readonly transactions: ReadonlyArray<CreditCardTransactionWithRunningBalance>;
  readonly imports: ReadonlyArray<CreditCardImportRecord>;
  readonly categories: ReadonlyArray<string>;
}

export interface FinanceServiceApi {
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
  readonly commitStagedImport: (
    accountId: number,
    stagingId: string,
    options?: {
      readonly allowBalanceMismatch?: boolean;
      readonly forceUpload?: boolean;
    },
  ) => Effect.Effect<ImportCsvResult, FinanceError>;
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
  readonly commitStagedCreditCardImport: (
    creditCardId: number,
    stagingId: string,
    options?: {
      readonly allowBalanceMismatch?: boolean;
      readonly forceUpload?: boolean;
    },
  ) => Effect.Effect<ImportCreditCardCsvResult, FinanceError>;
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
  let existingSumAtRef = 0;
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
  readonly seededOpeningBalanceCents: number | null;
}): MisalignedTransactionInfo | null => {
  type LedgerEntry = {
    readonly dateMs: number;
    readonly sourceOrder: number; // 0 = seed, 1 = existing, 2 = csv
    readonly tieBreaker: number;
    readonly amountCents: number;
    readonly csvRow: StagedImportRowRecord | null;
  };

  const keptRows = params.rows.filter((r) => r.decision === "keep");
  const entries: LedgerEntry[] = [];

  if (params.seededOpeningBalanceCents !== null && keptRows.length > 0) {
    entries.push({
      dateMs: parseTimestampMs(keptRows[0]!.occurredAt),
      sourceOrder: 0,
      tieBreaker: 0,
      amountCents: params.seededOpeningBalanceCents,
      csvRow: null,
    });
  }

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

  let running = 0;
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

const buildStagedCreditCardReviewData = (params: {
  readonly staging: StagedCreditCardImportRecord;
  readonly rows: ReadonlyArray<StagedCreditCardImportRowRecord>;
  readonly cardSummary: CreditCardSummary;
  readonly existingTransactions: ReadonlyArray<CreditCardTransactionRecord>;
  readonly now: Date;
}): StagedCreditCardImportReviewData => {
  const { staging, rows, cardSummary, existingTransactions, now } = params;

  const existingByKey = new Map<string, CreditCardTransactionRecord[]>();
  let existingBalanceCents = 0;
  for (const txn of existingTransactions) {
    existingBalanceCents += txn.amountCents;
    const key = dateAmountKey({ occurredAt: txn.date, amountCents: txn.amountCents });
    const list = existingByKey.get(key);
    if (list) {
      list.push(txn);
    } else {
      existingByKey.set(key, [txn]);
    }
  }

  const duplicates: StagedCreditCardDuplicateReviewItem[] = [];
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
      duplicates.push({
        row,
        matchingExisting:
          existingByKey.get(
            dateAmountKey({ occurredAt: row.date, amountCents: row.amountCents }),
          ) ?? [],
      });
      if (row.decision === "pending") {
        pendingDuplicateCount += 1;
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
    pendingDuplicateCount,
    keptRowCount,
    droppedRowCount,
    balanceValidation,
  };
};

const validateCreditCardFields = (input: {
  readonly name: string;
  readonly issuer: string;
  readonly lastFourDigits: string;
}) =>
  Effect.gen(function* () {
    const name = input.name.trim();
    if (!name) {
      return yield* Effect.fail(
        new FinanceValidationError({ message: "Credit card name is required." }),
      );
    }
    const issuer = input.issuer.trim();
    if (!issuer) {
      return yield* Effect.fail(
        new FinanceValidationError({ message: "Card issuer is required." }),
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
    return { name, issuer, lastFourDigits };
  });

const buildStagedReviewData = (params: {
  readonly staging: StagedImportRecord;
  readonly rows: ReadonlyArray<StagedImportRowRecord>;
  readonly accountSummary: AccountSummary;
  readonly existingTransactions: ReadonlyArray<TransactionRecord>;
  readonly now: Date;
}): StagedImportReviewData => {
  const { staging, rows, accountSummary, existingTransactions, now } = params;

  const existingByKey = new Map<string, TransactionRecord[]>();
  let existingBalanceCents = 0;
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
  );

  const oldestMisalignedTransaction = findOldestMisalignedTransaction({
    existingTransactions,
    rows,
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
    pendingDuplicateCount,
    keptRowCount,
    droppedRowCount,
    balanceValidation,
  };
};

const validateAccountFields = (input: {
  readonly name: string;
  readonly institutionName: string;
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
    const institutionName = input.institutionName.trim();
    if (!institutionName) {
      return yield* Effect.fail(
        new FinanceValidationError({
          message: "Bank / institution name is required.",
        }),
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
    return { name, institutionName, lastFour, accountType };
  });

export const FinanceServiceLive = Layer.effect(
  FinanceService,
  Effect.gen(function* () {
    const repo = yield* FinanceRepository;

    return {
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
          const txns = yield* repo.listTransactionsForAccount(id);
          const imports = yield* repo.listImportsForAccount(id);
          const categories = yield* repo.listDistinctExpenseCategories();
          return {
            account: toAccountViewModel(summary, now),
            transactions: withRunningBalances(txns),
            imports,
            categories,
          };
        }),

      createAccount: (input) =>
        Effect.gen(function* () {
          const validated = yield* validateAccountFields(input);

          let openingTransaction:
            | { readonly amountCents: number; readonly occurredAt: string }
            | undefined;

          const rawOpening = input.openingBalanceDollars?.trim() ?? "";
          if (rawOpening.length > 0) {
            const amountCents = parseDollarsToCents(rawOpening);
            if (amountCents === null) {
              return yield* Effect.fail(
                new FinanceValidationError({
                  message:
                    "Opening balance must be a valid dollar amount (e.g. 1250.00).",
                }),
              );
            }
            const occurredAt = normalizeIsoTimestamp(input.openingBalanceAt);
            if (!occurredAt) {
              return yield* Effect.fail(
                new FinanceValidationError({
                  message: "Opening balance date/time is invalid.",
                }),
              );
            }
            openingTransaction = { amountCents, occurredAt };
          }

          return yield* repo.createAccount({
            ...validated,
            openingTransaction,
          });
        }),

      updateAccount: (id, input) =>
        Effect.gen(function* () {
          const validated = yield* validateAccountFields(input);
          return yield* repo.updateAccount(id, validated);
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

          return yield* repo.createTransaction({
            accountId: input.accountId,
            occurredAt,
            amountCents,
            description,
            notes,
            expensePrimaryCategory,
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
          const existing = yield* repo.listTransactionsForAccount(
            input.accountId,
          );
          const existingKeys = new Set(existing.map(dateAmountKey));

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
            return {
              rowOrder: idx,
              csvRowNumber: row.rowNumber,
              occurredAt: row.occurredAt,
              amountCents: row.amountCents,
              description: row.description,
              notes: row.notes,
              expensePrimaryCategory: null,
              currentBalanceCents: row.currentBalanceCents,
              isSuspectedDuplicate,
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
          const existing = yield* repo.listTransactionsForAccount(accountId);
          return buildStagedReviewData({
            staging: loaded.staging,
            rows: loaded.rows,
            accountSummary,
            existingTransactions: existing,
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
          const existing = yield* repo.listTransactionsForAccount(accountId);
          return buildStagedReviewData({
            staging: reloaded.staging,
            rows: reloaded.rows,
            accountSummary,
            existingTransactions: existing,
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
          const existing = yield* repo.listTransactionsForAccount(accountId);
          const review = buildStagedReviewData({
            staging: loaded.staging,
            rows: loaded.rows,
            accountSummary,
            existingTransactions: existing,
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

          // When force-uploading, import all rows that were not explicitly dropped
          const keptRows = forceUpload
            ? loaded.rows.filter((r) => r.decision !== "drop")
            : loaded.rows.filter((r) => r.decision === "keep");

          const toInsert: Array<{
            readonly occurredAt: string;
            readonly amountCents: number;
            readonly description: string;
            readonly notes: string;
            readonly expensePrimaryCategory: string | null;
          }> = keptRows.map((row) => ({
            occurredAt: row.occurredAt,
            amountCents: row.amountCents,
            description: row.description,
            notes: row.notes,
            expensePrimaryCategory:
              row.amountCents <= 0 ? row.expensePrimaryCategory : null,
          }));

          const seededOpeningBalanceCents =
            review.balanceValidation.seededOpeningBalanceCents;
          if (seededOpeningBalanceCents !== null && keptRows.length > 0) {
            const oldestKept = keptRows[0]!;
            toInsert.unshift({
              occurredAt: oldestKept.occurredAt,
              amountCents: seededOpeningBalanceCents,
              description: "Opening Balance (CSV)",
              notes: "Seeded from CSV Current balance",
              expensePrimaryCategory: null,
            });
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
          const txns = yield* repo.listTransactionsForCreditCard(id);
          const imports = yield* repo.listImportsForCreditCard(id);
          const categories = yield* repo.listDistinctExpenseCategories();
          return {
            card: toCreditCardViewModel(summary, now),
            transactions: withCreditCardRunningBalances(txns),
            imports,
            categories,
          };
        }),

      createCreditCard: (input) =>
        Effect.gen(function* () {
          const validated = yield* validateCreditCardFields(input);
          return yield* repo.createCreditCard(validated);
        }),

      updateCreditCard: (id, input) =>
        Effect.gen(function* () {
          const validated = yield* validateCreditCardFields(input);
          return yield* repo.updateCreditCard(id, validated);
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
          const existing = yield* repo.listTransactionsForCreditCard(
            input.creditCardId,
          );
          const existingKeys = new Set(
            existing.map((t) =>
              dateAmountKey({ occurredAt: t.date, amountCents: t.amountCents }),
            ),
          );

          const stagingId = randomUUID();
          const createdAt = now.toISOString();

          const stagedRows = chronological.map((row, idx) => {
            const isSuspectedDuplicate = existingKeys.has(
              dateAmountKey({
                occurredAt: row.date,
                amountCents: row.amountCents,
              }),
            );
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
          const existing =
            yield* repo.listTransactionsForCreditCard(creditCardId);
          return buildStagedCreditCardReviewData({
            staging: loaded.staging,
            rows: loaded.rows,
            cardSummary,
            existingTransactions: existing,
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
          const existing =
            yield* repo.listTransactionsForCreditCard(creditCardId);
          return buildStagedCreditCardReviewData({
            staging: reloaded.staging,
            rows: reloaded.rows,
            cardSummary,
            existingTransactions: existing,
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
          const existing =
            yield* repo.listTransactionsForCreditCard(creditCardId);
          const review = buildStagedCreditCardReviewData({
            staging: loaded.staging,
            rows: loaded.rows,
            cardSummary,
            existingTransactions: existing,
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

          const keptRows = forceUpload
            ? loaded.rows.filter((r) => r.decision !== "drop")
            : loaded.rows.filter((r) => r.decision === "keep");

          const toInsert = keptRows.map((row) => ({
            date: row.date,
            postedDate: row.postedDate,
            amountCents: row.amountCents,
            description: row.description,
            expensePrimaryCategory:
              row.amountCents > 0 ? row.expensePrimaryCategory : null,
          }));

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

          yield* repo.deleteStagedCreditCardImport(creditCardId, stagingId);

          return {
            importId,
            importedCount: keptRows.length,
            skippedDuplicateCount: review.droppedRowCount,
          };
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
          const [bankTxns, ccTxns, creditCards] = yield* Effect.all([
            repo.listAllBankTransactions(),
            repo.listAllCreditCardTransactions(),
            repo.listCreditCardSummaries(),
          ]);
          const trackedIssuers = creditCards.map((c) => c.issuer);
          return computeWeeklyExpensesVsBalance(
            bankTxns,
            ccTxns,
            trackedIssuers,
            options,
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
    } satisfies FinanceServiceApi;
  }),
);
