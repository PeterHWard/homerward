import { Context, Effect, Layer } from "effect";
import {
  AppDatabase,
  isForeignKeyError,
  isUniqueConstraintError,
  type SqlClient,
} from "../../db.js";
import {
  type AccountSummary,
  type AccountType,
  FinanceConflictError,
  FinanceNotFoundError,
  FinanceRepositoryError,
  type StagedImportRecord,
  type StagedImportRowRecord,
  type StagingRowDecision,
  type TransactionImportRecord,
  type TransactionRecord,
} from "./domain.js";

export interface FinanceRepositoryApi {
  readonly listAccountSummaries: () => Effect.Effect<
    ReadonlyArray<AccountSummary>,
    FinanceRepositoryError
  >;
  readonly getAccountSummaryById: (
    id: number,
  ) => Effect.Effect<AccountSummary | null, FinanceRepositoryError>;
  readonly createAccount: (params: {
    readonly name: string;
    readonly institutionName: string;
    readonly lastFour: string;
    readonly accountType: AccountType;
    readonly openingTransaction?: {
      readonly amountCents: number;
      readonly occurredAt: string;
    };
  }) => Effect.Effect<
    AccountSummary,
    FinanceConflictError | FinanceRepositoryError
  >;
  readonly updateAccount: (
    id: number,
    params: {
      readonly name: string;
      readonly institutionName: string;
      readonly lastFour: string;
      readonly accountType: AccountType;
    },
  ) => Effect.Effect<
    AccountSummary,
    FinanceNotFoundError | FinanceConflictError | FinanceRepositoryError
  >;
  readonly deleteAccount: (
    id: number,
  ) => Effect.Effect<boolean, FinanceRepositoryError>;
  readonly listTransactionsForAccount: (
    accountId: number,
  ) => Effect.Effect<ReadonlyArray<TransactionRecord>, FinanceRepositoryError>;
  readonly createTransaction: (params: {
    readonly accountId: number;
    readonly occurredAt: string;
    readonly amountCents: number;
    readonly description: string;
    readonly notes: string;
  }) => Effect.Effect<
    TransactionRecord,
    FinanceNotFoundError | FinanceRepositoryError
  >;
  readonly createTransactionsBatch: (
    accountId: number,
    items: ReadonlyArray<{
      readonly occurredAt: string;
      readonly amountCents: number;
      readonly description: string;
      readonly notes: string;
    }>,
    importMeta?: {
      readonly importId: string;
      readonly filename: string;
      readonly importedAt: string;
    },
  ) => Effect.Effect<number, FinanceNotFoundError | FinanceRepositoryError>;
  readonly listImportsForAccount: (
    accountId: number,
  ) => Effect.Effect<
    ReadonlyArray<TransactionImportRecord>,
    FinanceRepositoryError
  >;
  readonly undoImport: (
    accountId: number,
    importId: string,
  ) => Effect.Effect<
    { readonly deletedTransactionCount: number } | null,
    FinanceRepositoryError
  >;
  readonly createStagedImport: (
    staging: Omit<StagedImportRecord, "createdAt"> & { readonly createdAt: string },
    rows: ReadonlyArray<Omit<StagedImportRowRecord, "id" | "stagingId">>,
  ) => Effect.Effect<void, FinanceNotFoundError | FinanceRepositoryError>;
  readonly getStagedImport: (
    accountId: number,
    stagingId: string,
  ) => Effect.Effect<
    {
      readonly staging: StagedImportRecord;
      readonly rows: ReadonlyArray<StagedImportRowRecord>;
    } | null,
    FinanceRepositoryError
  >;
  readonly updateStagedRowDecision: (
    stagingId: string,
    rowId: number,
    decision: StagingRowDecision,
  ) => Effect.Effect<boolean, FinanceRepositoryError>;
  readonly deleteStagedImport: (
    accountId: number,
    stagingId: string,
  ) => Effect.Effect<boolean, FinanceRepositoryError>;
  readonly deleteTransaction: (
    id: number,
    accountId: number,
  ) => Effect.Effect<boolean, FinanceRepositoryError>;
}

export class FinanceRepository extends Context.Tag("FinanceRepository")<
  FinanceRepository,
  FinanceRepositoryApi
>() {}

interface AccountSummaryRow {
  readonly id: number;
  readonly name: string;
  readonly institution_name: string;
  readonly last_four: string;
  readonly account_type: AccountType;
  readonly created_at: string;
  readonly updated_at: string;
  readonly current_balance_cents: number;
  readonly last_transaction_at: string | null;
  readonly transaction_count: number;
}

interface TransactionRow {
  readonly id: number;
  readonly account_id: number;
  readonly occurred_at: string;
  readonly amount_cents: number;
  readonly description: string;
  readonly notes: string;
  readonly import_id: string | null;
  readonly created_at: string;
}

interface TransactionImportRow {
  readonly import_id: string;
  readonly account_id: number;
  readonly filename: string;
  readonly imported_at: string;
  readonly transaction_count: number;
}

interface StagedImportDbRow {
  readonly staging_id: string;
  readonly account_id: number;
  readonly filename: string;
  readonly seed_opening_balance: number;
  readonly skipped_pending_count: number;
  readonly skipped_other_status_count: number;
  readonly expected_balance_cents: number | null;
  readonly expected_balance_at: string | null;
  readonly created_at: string;
}

interface StagedImportRowDbRow {
  readonly id: number;
  readonly staging_id: string;
  readonly row_order: number;
  readonly csv_row_number: number;
  readonly occurred_at: string;
  readonly amount_cents: number;
  readonly description: string;
  readonly notes: string;
  readonly current_balance_cents: number | null;
  readonly is_suspected_duplicate: number;
  readonly decision: StagingRowDecision;
}

const mapAccountSummaryRow = (row: AccountSummaryRow): AccountSummary => ({
  id: Number(row.id),
  name: row.name,
  institutionName: row.institution_name,
  lastFour: row.last_four,
  accountType: row.account_type,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  currentBalanceCents: Number(row.current_balance_cents ?? 0),
  lastTransactionAt: row.last_transaction_at ?? null,
  transactionCount: Number(row.transaction_count ?? 0),
});

const mapTransactionRow = (row: TransactionRow): TransactionRecord => ({
  id: Number(row.id),
  accountId: Number(row.account_id),
  occurredAt: row.occurred_at,
  amountCents: Number(row.amount_cents),
  description: row.description ?? "",
  notes: row.notes ?? "",
  importId: row.import_id ?? null,
  createdAt: row.created_at,
});

const mapTransactionImportRow = (
  row: TransactionImportRow,
): TransactionImportRecord => ({
  importId: row.import_id,
  accountId: Number(row.account_id),
  filename: row.filename ?? "",
  importedAt: row.imported_at,
  transactionCount: Number(row.transaction_count ?? 0),
});

const mapStagedImportRow = (row: StagedImportDbRow): StagedImportRecord => ({
  stagingId: row.staging_id,
  accountId: Number(row.account_id),
  filename: row.filename ?? "",
  seedOpeningBalance: Number(row.seed_opening_balance) === 1,
  skippedPendingCount: Number(row.skipped_pending_count ?? 0),
  skippedOtherStatusCount: Number(row.skipped_other_status_count ?? 0),
  expectedBalanceCents:
    row.expected_balance_cents === null ||
    row.expected_balance_cents === undefined
      ? null
      : Number(row.expected_balance_cents),
  expectedBalanceAt: row.expected_balance_at ?? null,
  createdAt: row.created_at,
});

const mapStagedRowRecord = (
  row: StagedImportRowDbRow,
): StagedImportRowRecord => ({
  id: Number(row.id),
  stagingId: row.staging_id,
  rowOrder: Number(row.row_order),
  csvRowNumber: Number(row.csv_row_number),
  occurredAt: row.occurred_at,
  amountCents: Number(row.amount_cents),
  description: row.description ?? "",
  notes: row.notes ?? "",
  currentBalanceCents:
    row.current_balance_cents === null ||
    row.current_balance_cents === undefined
      ? null
      : Number(row.current_balance_cents),
  isSuspectedDuplicate: Number(row.is_suspected_duplicate) === 1,
  decision: row.decision,
});

const ACCOUNT_SUMMARY_SELECT = `
  SELECT
    a.id,
    a.name,
    a.institution_name,
    a.last_four,
    a.account_type,
    a.created_at,
    a.updated_at,
    COALESCE(SUM(t.amount_cents), 0) AS current_balance_cents,
    MAX(t.occurred_at) AS last_transaction_at,
    COUNT(t.id) AS transaction_count
  FROM accounts a
  LEFT JOIN transactions t ON t.account_id = a.id
`;

const classifyUniqueConflict = (err: unknown): FinanceConflictError => {
  const msg = err instanceof Error ? err.message : String(err);
  if (/accounts\.name/i.test(msg)) {
    return new FinanceConflictError({
      message: "An account with that name already exists.",
    });
  }
  if (/accounts\.institution_name,\s*accounts\.last_four/i.test(msg)) {
    return new FinanceConflictError({
      message:
        "An account with those last four digits already exists for this institution.",
    });
  }
  return new FinanceConflictError({
    message:
      "Account name must be unique, and last four digits must be unique per institution.",
  });
};

export const makeFinanceRepository = (db: SqlClient): FinanceRepositoryApi => {
  const getSummaryByIdRaw = async (
    id: number,
  ): Promise<AccountSummary | null> => {
    const row = await db.queryOne<AccountSummaryRow>(
      `${ACCOUNT_SUMMARY_SELECT} WHERE a.id = ? GROUP BY a.id`,
      [id],
    );
    return row ? mapAccountSummaryRow(row) : null;
  };

  return {
    listAccountSummaries: () =>
      Effect.tryPromise({
        try: async () => {
          const rows = await db.query<AccountSummaryRow>(
            `${ACCOUNT_SUMMARY_SELECT}
             GROUP BY a.id
             ORDER BY a.institution_name COLLATE NOCASE ASC, a.name COLLATE NOCASE ASC`,
          );
          return rows.map(mapAccountSummaryRow);
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to load accounts",
            cause,
          }),
      }),

    getAccountSummaryById: (id) =>
      Effect.tryPromise({
        try: () => getSummaryByIdRaw(id),
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to load account #${id}`,
            cause,
          }),
      }),

    createAccount: (params) =>
      Effect.tryPromise({
        try: async () => {
          const now = new Date().toISOString();
          const accountId = await db.withTransaction(async (tx) => {
            const res = await tx.execute(
              `INSERT INTO accounts (name, institution_name, last_four, account_type, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?)`,
              [
                params.name,
                params.institutionName,
                params.lastFour,
                params.accountType,
                now,
                now,
              ],
            );
            const id = res.lastInsertRowid;
            if (params.openingTransaction) {
              await tx.execute(
                `INSERT INTO transactions (account_id, occurred_at, amount_cents, description, notes, created_at)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [
                  id,
                  params.openingTransaction.occurredAt,
                  params.openingTransaction.amountCents,
                  "Opening Balance",
                  "",
                  now,
                ],
              );
            }
            return id;
          });

          const created = await getSummaryByIdRaw(accountId);
          if (!created) {
            throw new Error("Created account could not be reloaded");
          }
          return created;
        },
        catch: (cause) =>
          isUniqueConstraintError(cause)
            ? classifyUniqueConflict(cause)
            : new FinanceRepositoryError({
                message: "Failed to create account",
                cause,
              }),
      }),

    updateAccount: (id, params) =>
      Effect.tryPromise({
        try: async () => {
          const res = await db.execute(
            `UPDATE accounts
             SET name = ?, institution_name = ?, last_four = ?, account_type = ?, updated_at = ?
             WHERE id = ?`,
            [
              params.name,
              params.institutionName,
              params.lastFour,
              params.accountType,
              new Date().toISOString(),
              id,
            ],
          );
          if (res.changes === 0) {
            throw new FinanceNotFoundError({
              message: `Account #${id} not found.`,
            });
          }
          const updated = await getSummaryByIdRaw(id);
          if (!updated) {
            throw new FinanceNotFoundError({
              message: `Account #${id} not found.`,
            });
          }
          return updated;
        },
        catch: (cause) => {
          if (cause instanceof FinanceNotFoundError) return cause;
          if (isUniqueConstraintError(cause)) {
            return classifyUniqueConflict(cause);
          }
          return new FinanceRepositoryError({
            message: `Failed to update account #${id}`,
            cause,
          });
        },
      }),

    deleteAccount: (id) =>
      Effect.tryPromise({
        try: async () => {
          const res = await db.execute("DELETE FROM accounts WHERE id = ?", [
            id,
          ]);
          return res.changes > 0;
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to delete account #${id}`,
            cause,
          }),
      }),

    listTransactionsForAccount: (accountId) =>
      Effect.tryPromise({
        try: async () => {
          const rows = await db.query<TransactionRow>(
            `SELECT id, account_id, occurred_at, amount_cents, description, notes, import_id, created_at
             FROM transactions
             WHERE account_id = ?
             ORDER BY occurred_at DESC, id DESC`,
            [accountId],
          );
          return rows.map(mapTransactionRow);
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to load transactions for account #${accountId}`,
            cause,
          }),
      }),

    createTransaction: (params) =>
      Effect.tryPromise({
        try: async () => {
          const now = new Date().toISOString();
          const res = await db.execute(
            `INSERT INTO transactions (account_id, occurred_at, amount_cents, description, notes, import_id, created_at)
             VALUES (?, ?, ?, ?, ?, NULL, ?)`,
            [
              params.accountId,
              params.occurredAt,
              params.amountCents,
              params.description,
              params.notes,
              now,
            ],
          );
          const row = await db.queryOne<TransactionRow>(
            `SELECT id, account_id, occurred_at, amount_cents, description, notes, import_id, created_at
             FROM transactions
             WHERE id = ?`,
            [res.lastInsertRowid],
          );
          if (!row) {
            throw new Error("Created transaction could not be reloaded");
          }
          return mapTransactionRow(row);
        },
        catch: (cause) =>
          isForeignKeyError(cause)
            ? new FinanceNotFoundError({
                message: `Account #${params.accountId} not found.`,
              })
            : new FinanceRepositoryError({
                message: "Failed to record transaction",
                cause,
              }),
      }),

    createTransactionsBatch: (accountId, items, importMeta) =>
      Effect.tryPromise({
        try: async () => {
          if (items.length === 0) return 0;
          const now = importMeta?.importedAt ?? new Date().toISOString();
          await db.withTransaction(async (tx) => {
            if (importMeta) {
              await tx.execute(
                `INSERT INTO transaction_imports (import_id, account_id, filename, imported_at)
                 VALUES (?, ?, ?, ?)`,
                [
                  importMeta.importId,
                  accountId,
                  importMeta.filename,
                  importMeta.importedAt,
                ],
              );
            }
            for (const item of items) {
              await tx.execute(
                `INSERT INTO transactions (account_id, occurred_at, amount_cents, description, notes, import_id, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [
                  accountId,
                  item.occurredAt,
                  item.amountCents,
                  item.description,
                  item.notes,
                  importMeta?.importId ?? null,
                  now,
                ],
              );
            }
          });
          return items.length;
        },
        catch: (cause) =>
          isForeignKeyError(cause)
            ? new FinanceNotFoundError({
                message: `Account #${accountId} not found.`,
              })
            : new FinanceRepositoryError({
                message: "Failed to import transactions",
                cause,
              }),
      }),

    listImportsForAccount: (accountId) =>
      Effect.tryPromise({
        try: async () => {
          const rows = await db.query<TransactionImportRow>(
            `SELECT
               ti.import_id,
               ti.account_id,
               ti.filename,
               ti.imported_at,
               COUNT(t.id) AS transaction_count
             FROM transaction_imports ti
             LEFT JOIN transactions t ON t.import_id = ti.import_id
             WHERE ti.account_id = ?
             GROUP BY ti.import_id
             ORDER BY ti.imported_at DESC`,
            [accountId],
          );
          return rows.map(mapTransactionImportRow);
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to load imports for account #${accountId}`,
            cause,
          }),
      }),

    undoImport: (accountId, importId) =>
      Effect.tryPromise({
        try: async () =>
          db.withTransaction(async (tx) => {
            const existing = await tx.queryOne<{ readonly import_id: string }>(
              `SELECT import_id
               FROM transaction_imports
               WHERE import_id = ? AND account_id = ?`,
              [importId, accountId],
            );
            if (!existing) {
              return null;
            }
            const deletedTxns = await tx.execute(
              "DELETE FROM transactions WHERE import_id = ? AND account_id = ?",
              [importId, accountId],
            );
            await tx.execute(
              "DELETE FROM transaction_imports WHERE import_id = ? AND account_id = ?",
              [importId, accountId],
            );
            return { deletedTransactionCount: deletedTxns.changes };
          }),
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to undo import ${importId}`,
            cause,
          }),
      }),

    createStagedImport: (staging, rows) =>
      Effect.tryPromise({
        try: async () => {
          await db.withTransaction(async (tx) => {
            // Purge stale staging sessions older than 24h to keep DB tidy
            const cutoff = new Date(
              Date.now() - 24 * 60 * 60 * 1000,
            ).toISOString();
            await tx.execute(
              "DELETE FROM csv_import_staging WHERE created_at < ?",
              [cutoff],
            );

            await tx.execute(
              `INSERT INTO csv_import_staging (
                 staging_id, account_id, filename, seed_opening_balance,
                 skipped_pending_count, skipped_other_status_count,
                 expected_balance_cents, expected_balance_at, created_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                staging.stagingId,
                staging.accountId,
                staging.filename,
                staging.seedOpeningBalance ? 1 : 0,
                staging.skippedPendingCount,
                staging.skippedOtherStatusCount,
                staging.expectedBalanceCents,
                staging.expectedBalanceAt,
                staging.createdAt,
              ],
            );

            for (const row of rows) {
              await tx.execute(
                `INSERT INTO csv_import_staging_rows (
                   staging_id, row_order, csv_row_number, occurred_at,
                   amount_cents, description, notes, current_balance_cents,
                   is_suspected_duplicate, decision
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                  staging.stagingId,
                  row.rowOrder,
                  row.csvRowNumber,
                  row.occurredAt,
                  row.amountCents,
                  row.description,
                  row.notes,
                  row.currentBalanceCents,
                  row.isSuspectedDuplicate ? 1 : 0,
                  row.decision,
                ],
              );
            }
          });
        },
        catch: (cause) =>
          isForeignKeyError(cause)
            ? new FinanceNotFoundError({
                message: `Account #${staging.accountId} not found.`,
              })
            : new FinanceRepositoryError({
                message: "Failed to stage CSV import",
                cause,
              }),
      }),

    getStagedImport: (accountId, stagingId) =>
      Effect.tryPromise({
        try: async () => {
          const stagingRow = await db.queryOne<StagedImportDbRow>(
            `SELECT
               staging_id, account_id, filename, seed_opening_balance,
               skipped_pending_count, skipped_other_status_count,
               expected_balance_cents, expected_balance_at, created_at
             FROM csv_import_staging
             WHERE staging_id = ? AND account_id = ?`,
            [stagingId, accountId],
          );
          if (!stagingRow) return null;

          const rowRecords = await db.query<StagedImportRowDbRow>(
            `SELECT
               id, staging_id, row_order, csv_row_number, occurred_at,
               amount_cents, description, notes, current_balance_cents,
               is_suspected_duplicate, decision
             FROM csv_import_staging_rows
             WHERE staging_id = ?
             ORDER BY row_order ASC, id ASC`,
            [stagingId],
          );

          return {
            staging: mapStagedImportRow(stagingRow),
            rows: rowRecords.map(mapStagedRowRecord),
          };
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to load staged import ${stagingId}`,
            cause,
          }),
      }),

    updateStagedRowDecision: (stagingId, rowId, decision) =>
      Effect.tryPromise({
        try: async () => {
          const res = await db.execute(
            `UPDATE csv_import_staging_rows
             SET decision = ?
             WHERE id = ? AND staging_id = ?`,
            [decision, rowId, stagingId],
          );
          return res.changes > 0;
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to update staged row #${rowId}`,
            cause,
          }),
      }),

    deleteStagedImport: (accountId, stagingId) =>
      Effect.tryPromise({
        try: async () => {
          const res = await db.execute(
            `DELETE FROM csv_import_staging
             WHERE staging_id = ? AND account_id = ?`,
            [stagingId, accountId],
          );
          return res.changes > 0;
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to delete staged import ${stagingId}`,
            cause,
          }),
      }),

    deleteTransaction: (id, accountId) =>
      Effect.tryPromise({
        try: async () => {
          const res = await db.execute(
            "DELETE FROM transactions WHERE id = ? AND account_id = ?",
            [id, accountId],
          );
          return res.changes > 0;
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to delete transaction #${id}`,
            cause,
          }),
      }),
  };
};

export const FinanceRepositoryLive = Layer.effect(
  FinanceRepository,
  Effect.map(AppDatabase, makeFinanceRepository),
);
