import { randomUUID } from "node:crypto";
import { Context, Effect, Layer } from "effect";
import {
  CsvParseError,
  parseBankCsv,
  type ParsedCsvTransaction,
} from "./csv.js";
import {
  type AccountSummary,
  type AccountViewModel,
  type BalanceValidationSummary,
  buildDashboardSummary,
  type CreateAccountInput,
  type CreateTransactionInput,
  type DashboardSummary,
  type FinanceError,
  FinanceNotFoundError,
  FinanceValidationError,
  type ImportCsvInput,
  type ImportCsvResult,
  normalizeIsoTimestamp,
  normalizeLastFour,
  parseAccountType,
  parseDollarsToCents,
  parseTimestampMs,
  type StagedDuplicateReviewItem,
  type StagedImportRecord,
  type StagedImportReviewData,
  type StagedImportRowRecord,
  toAccountViewModel,
  type TransactionImportRecord,
  type TransactionRecord,
  type TransactionWithRunningBalance,
  type UpdateAccountInput,
  withRunningBalances,
} from "./domain.js";
import { FinanceRepository } from "./repository.js";

export interface AccountDetailData {
  readonly account: AccountViewModel;
  readonly transactions: ReadonlyArray<TransactionWithRunningBalance>;
  readonly imports: ReadonlyArray<TransactionImportRecord>;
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
    options?: { readonly allowBalanceMismatch?: boolean },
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

  const balanceValidation: BalanceValidationSummary = {
    existingBalanceCents,
    seededOpeningBalanceCents,
    keptCsvSumCents,
    projectedBalanceCents,
    expectedCsvBalanceCents: staging.expectedBalanceCents,
    expectedCsvBalanceAt: staging.expectedBalanceAt,
    discrepancyCents,
    isBalanced: discrepancyCents === null || discrepancyCents === 0,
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
        Effect.map(repo.listAccountSummaries(), (accounts) =>
          buildDashboardSummary(accounts, options),
        ),

      listAccounts: () => repo.listAccountSummaries(),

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
          return {
            account: toAccountViewModel(summary, now),
            transactions: withRunningBalances(txns),
            imports,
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

          return yield* repo.createTransaction({
            accountId: input.accountId,
            occurredAt,
            amountCents,
            description,
            notes,
          });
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

          if (review.pendingDuplicateCount > 0) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message: `Please decide whether to keep or drop all ${review.pendingDuplicateCount} remaining suspected duplicate(s) before importing.`,
              }),
            );
          }

          if (
            !review.balanceValidation.isBalanced &&
            options?.allowBalanceMismatch !== true
          ) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message:
                  "Projected balance does not match the CSV Current balance. Review suspected duplicates or acknowledge the mismatch to proceed.",
              }),
            );
          }

          const keptRows = loaded.rows.filter((r) => r.decision === "keep");
          const toInsert: Array<{
            readonly occurredAt: string;
            readonly amountCents: number;
            readonly description: string;
            readonly notes: string;
          }> = keptRows.map((row) => ({
            occurredAt: row.occurredAt,
            amountCents: row.amountCents,
            description: row.description,
            notes: row.notes,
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
    } satisfies FinanceServiceApi;
  }),
);
