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
  type CreditCardImportRecord,
  type CreditCardSummary,
  type CreditCardTransactionRecord,
  FinanceConflictError,
  FinanceNotFoundError,
  FinanceRepositoryError,
  type StagedCreditCardImportRecord,
  type StagedCreditCardImportRowRecord,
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
  readonly listAllBankTransactions: () => Effect.Effect<
    ReadonlyArray<TransactionRecord>,
    FinanceRepositoryError
  >;
  readonly listAllCreditCardTransactions: () => Effect.Effect<
    ReadonlyArray<CreditCardTransactionRecord>,
    FinanceRepositoryError
  >;
  readonly createTransaction: (params: {
    readonly accountId: number;
    readonly occurredAt: string;
    readonly amountCents: number;
    readonly description: string;
    readonly notes: string;
    readonly expensePrimaryCategory: string | null;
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
      readonly expensePrimaryCategory: string | null;
    }>,
    importMeta?: {
      readonly importId: string;
      readonly filename: string;
      readonly importedAt: string;
    },
  ) => Effect.Effect<number, FinanceNotFoundError | FinanceRepositoryError>;
  readonly updateBankTransactionCategory: (
    accountId: number,
    transactionRowId: number,
    expensePrimaryCategory: string | null,
  ) => Effect.Effect<TransactionRecord | null, FinanceRepositoryError>;
  readonly listDistinctExpenseCategories: () => Effect.Effect<
    ReadonlyArray<string>,
    FinanceRepositoryError
  >;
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

  // --- Credit Cards ---
  readonly listCreditCardSummaries: () => Effect.Effect<
    ReadonlyArray<CreditCardSummary>,
    FinanceRepositoryError
  >;
  readonly getCreditCardSummaryById: (
    id: number,
  ) => Effect.Effect<CreditCardSummary | null, FinanceRepositoryError>;
  readonly createCreditCard: (params: {
    readonly name: string;
    readonly issuer: string;
    readonly lastFourDigits: string;
  }) => Effect.Effect<
    CreditCardSummary,
    FinanceConflictError | FinanceRepositoryError
  >;
  readonly updateCreditCard: (
    id: number,
    params: {
      readonly name: string;
      readonly issuer: string;
      readonly lastFourDigits: string;
    },
  ) => Effect.Effect<
    CreditCardSummary,
    FinanceNotFoundError | FinanceConflictError | FinanceRepositoryError
  >;
  readonly deleteCreditCard: (
    id: number,
  ) => Effect.Effect<boolean, FinanceRepositoryError>;
  readonly listTransactionsForCreditCard: (
    creditCardId: number,
  ) => Effect.Effect<
    ReadonlyArray<CreditCardTransactionRecord>,
    FinanceRepositoryError
  >;
  readonly createCreditCardTransaction: (params: {
    readonly creditCardId: number;
    readonly date: string;
    readonly postedDate: string | null;
    readonly amountCents: number;
    readonly description: string;
    readonly expensePrimaryCategory: string | null;
  }) => Effect.Effect<
    CreditCardTransactionRecord,
    FinanceNotFoundError | FinanceRepositoryError
  >;
  readonly createCreditCardTransactionsBatch: (
    creditCardId: number,
    items: ReadonlyArray<{
      readonly date: string;
      readonly postedDate: string | null;
      readonly amountCents: number;
      readonly description: string;
      readonly expensePrimaryCategory: string | null;
    }>,
    importMeta?: {
      readonly importId: string;
      readonly filename: string;
      readonly importedAt: string;
    },
  ) => Effect.Effect<number, FinanceNotFoundError | FinanceRepositoryError>;
  readonly updateCreditCardTransactionCategory: (
    creditCardId: number,
    transactionRowId: number,
    expensePrimaryCategory: string | null,
  ) => Effect.Effect<
    CreditCardTransactionRecord | null,
    FinanceRepositoryError
  >;
  readonly deleteCreditCardTransaction: (
    id: number,
    creditCardId: number,
  ) => Effect.Effect<boolean, FinanceRepositoryError>;
  readonly listImportsForCreditCard: (
    creditCardId: number,
  ) => Effect.Effect<
    ReadonlyArray<CreditCardImportRecord>,
    FinanceRepositoryError
  >;
  readonly undoCreditCardImport: (
    creditCardId: number,
    importId: string,
  ) => Effect.Effect<
    { readonly deletedTransactionCount: number } | null,
    FinanceRepositoryError
  >;
  readonly createStagedCreditCardImport: (
    staging: Omit<StagedCreditCardImportRecord, "createdAt"> & {
      readonly createdAt: string;
    },
    rows: ReadonlyArray<
      Omit<StagedCreditCardImportRowRecord, "id" | "stagingId">
    >,
  ) => Effect.Effect<void, FinanceNotFoundError | FinanceRepositoryError>;
  readonly getStagedCreditCardImport: (
    creditCardId: number,
    stagingId: string,
  ) => Effect.Effect<
    {
      readonly staging: StagedCreditCardImportRecord;
      readonly rows: ReadonlyArray<StagedCreditCardImportRowRecord>;
    } | null,
    FinanceRepositoryError
  >;
  readonly updateStagedCreditCardRowDecision: (
    stagingId: string,
    rowId: number,
    decision: StagingRowDecision,
  ) => Effect.Effect<boolean, FinanceRepositoryError>;
  readonly deleteStagedCreditCardImport: (
    creditCardId: number,
    stagingId: string,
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
  readonly transaction_id: number;
  readonly account_id: number;
  readonly occurred_at: string;
  readonly amount_cents: number;
  readonly description: string;
  readonly notes: string;
  readonly expense_primary_category: string | null;
  readonly is_credit_card_payment: number;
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
  readonly expense_primary_category: string | null;
  readonly current_balance_cents: number | null;
  readonly is_suspected_duplicate: number;
  readonly decision: StagingRowDecision;
}

interface CreditCardSummaryRow {
  readonly id: number;
  readonly name: string;
  readonly issuer: string;
  readonly last_four_digits: string;
  readonly created_at: string;
  readonly updated_at: string;
  readonly current_balance_cents: number;
  readonly last_transaction_at: string | null;
  readonly transaction_count: number;
}

interface CreditCardTransactionRow {
  readonly id: number;
  readonly credit_card_id: number;
  readonly transaction_id: number;
  readonly amount_cents: number;
  readonly expense_primary_category: string | null;
  readonly description: string;
  readonly date: string;
  readonly posted_date: string | null;
  readonly import_id: string | null;
  readonly created_at: string;
}

interface CreditCardImportRow {
  readonly import_id: string;
  readonly credit_card_id: number;
  readonly filename: string;
  readonly imported_at: string;
  readonly transaction_count: number;
}

interface StagedCreditCardImportDbRow {
  readonly staging_id: string;
  readonly credit_card_id: number;
  readonly filename: string;
  readonly expected_balance_cents: number | null;
  readonly created_at: string;
}

interface StagedCreditCardImportRowDbRow {
  readonly id: number;
  readonly staging_id: string;
  readonly row_order: number;
  readonly csv_row_number: number;
  readonly date: string;
  readonly posted_date: string | null;
  readonly card_no: string;
  readonly amount_cents: number;
  readonly description: string;
  readonly expense_primary_category: string | null;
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
  transactionId: Number(row.transaction_id),
  accountId: Number(row.account_id),
  occurredAt: row.occurred_at,
  amountCents: Number(row.amount_cents),
  description: row.description ?? "",
  notes: row.notes ?? "",
  expensePrimaryCategory: row.expense_primary_category ?? null,
  isCreditCardPayment: Number(row.is_credit_card_payment ?? 0) === 1,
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
  expensePrimaryCategory: row.expense_primary_category ?? null,
  currentBalanceCents:
    row.current_balance_cents === null ||
    row.current_balance_cents === undefined
      ? null
      : Number(row.current_balance_cents),
  isSuspectedDuplicate: Number(row.is_suspected_duplicate) === 1,
  decision: row.decision,
});

const mapCreditCardSummaryRow = (
  row: CreditCardSummaryRow,
): CreditCardSummary => ({
  id: Number(row.id),
  name: row.name,
  issuer: row.issuer,
  lastFourDigits: row.last_four_digits,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  currentBalanceCents: Number(row.current_balance_cents ?? 0),
  lastTransactionAt: row.last_transaction_at ?? null,
  transactionCount: Number(row.transaction_count ?? 0),
});

const mapCreditCardTransactionRow = (
  row: CreditCardTransactionRow,
): CreditCardTransactionRecord => ({
  id: Number(row.id),
  creditCardId: Number(row.credit_card_id),
  transactionId: Number(row.transaction_id),
  amountCents: Number(row.amount_cents),
  expensePrimaryCategory: row.expense_primary_category ?? null,
  description: row.description ?? "",
  date: row.date,
  postedDate: row.posted_date ?? null,
  importId: row.import_id ?? null,
  createdAt: row.created_at,
});

const mapCreditCardImportRow = (
  row: CreditCardImportRow,
): CreditCardImportRecord => ({
  importId: row.import_id,
  creditCardId: Number(row.credit_card_id),
  filename: row.filename ?? "",
  importedAt: row.imported_at,
  transactionCount: Number(row.transaction_count ?? 0),
});

const mapStagedCreditCardImportRow = (
  row: StagedCreditCardImportDbRow,
): StagedCreditCardImportRecord => ({
  stagingId: row.staging_id,
  creditCardId: Number(row.credit_card_id),
  filename: row.filename ?? "",
  expectedBalanceCents:
    row.expected_balance_cents === null ||
    row.expected_balance_cents === undefined
      ? null
      : Number(row.expected_balance_cents),
  createdAt: row.created_at,
});

const mapStagedCreditCardRowRecord = (
  row: StagedCreditCardImportRowDbRow,
): StagedCreditCardImportRowRecord => ({
  id: Number(row.id),
  stagingId: row.staging_id,
  rowOrder: Number(row.row_order),
  csvRowNumber: Number(row.csv_row_number),
  date: row.date,
  postedDate: row.posted_date ?? null,
  cardNo: row.card_no ?? "",
  amountCents: Number(row.amount_cents),
  description: row.description ?? "",
  expensePrimaryCategory: row.expense_primary_category ?? null,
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
  LEFT JOIN bank_transactions t ON t.account_id = a.id
`;

const CREDIT_CARD_SUMMARY_SELECT = `
  SELECT
    c.id,
    c.name,
    c.issuer,
    c.last_four_digits,
    c.created_at,
    c.updated_at,
    COALESCE(SUM(t.amount_cents), 0) AS current_balance_cents,
    MAX(t.date) AS last_transaction_at,
    COUNT(t.id) AS transaction_count
  FROM credit_cards c
  LEFT JOIN credit_card_transactions t ON t.credit_card_id = c.id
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
  if (/credit_cards\.name/i.test(msg)) {
    return new FinanceConflictError({
      message: "A credit card with that name already exists.",
    });
  }
  if (/credit_cards\.issuer,\s*credit_cards\.last_four_digits/i.test(msg)) {
    return new FinanceConflictError({
      message:
        "A credit card with those last four digits already exists for this issuer.",
    });
  }
  return new FinanceConflictError({
    message:
      "Name must be unique, and last four digits must be unique per institution/issuer.",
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

  const getCreditCardSummaryByIdRaw = async (
    id: number,
  ): Promise<CreditCardSummary | null> => {
    const row = await db.queryOne<CreditCardSummaryRow>(
      `${CREDIT_CARD_SUMMARY_SELECT} WHERE c.id = ? GROUP BY c.id`,
      [id],
    );
    return row ? mapCreditCardSummaryRow(row) : null;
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
              const commonRes = await tx.execute(
                "INSERT INTO transactions DEFAULT VALUES",
              );
              await tx.execute(
                `INSERT INTO bank_transactions (
                   transaction_id, account_id, occurred_at, amount_cents,
                   description, notes, expense_primary_category, created_at
                 ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
                [
                  commonRes.lastInsertRowid,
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
        try: async () =>
          db.withTransaction(async (tx) => {
            await tx.execute(
              `DELETE FROM transactions
               WHERE transaction_id IN (SELECT transaction_id FROM bank_transactions WHERE account_id = ?)`,
              [id],
            );
            const res = await tx.execute("DELETE FROM accounts WHERE id = ?", [
              id,
            ]);
            return res.changes > 0;
          }),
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
            `SELECT
               id, transaction_id, account_id, occurred_at, amount_cents,
               description, notes, expense_primary_category,
               is_credit_card_payment, import_id, created_at
             FROM bank_transactions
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

    listAllBankTransactions: () =>
      Effect.tryPromise({
        try: async () => {
          const rows = await db.query<TransactionRow>(
            `SELECT
               id, transaction_id, account_id, occurred_at, amount_cents,
               description, notes, expense_primary_category,
               is_credit_card_payment, import_id, created_at
             FROM bank_transactions
             ORDER BY occurred_at DESC, id DESC`,
          );
          return rows.map(mapTransactionRow);
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to load all bank transactions",
            cause,
          }),
      }),

    listAllCreditCardTransactions: () =>
      Effect.tryPromise({
        try: async () => {
          const rows = await db.query<CreditCardTransactionRow>(
            `SELECT
               id, credit_card_id, transaction_id, amount_cents,
               expense_primary_category, description, date, posted_date,
               import_id, created_at
             FROM credit_card_transactions
             ORDER BY date DESC, id DESC`,
          );
          return rows.map(mapCreditCardTransactionRow);
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to load all credit card transactions",
            cause,
          }),
      }),

    createTransaction: (params) =>
      Effect.tryPromise({
        try: async () => {
          const now = new Date().toISOString();
          const category =
            params.amountCents <= 0 ? params.expensePrimaryCategory : null;
          const rowId = await db.withTransaction(async (tx) => {
            const commonRes = await tx.execute(
              "INSERT INTO transactions DEFAULT VALUES",
            );
            const res = await tx.execute(
              `INSERT INTO bank_transactions (
                 transaction_id, account_id, occurred_at, amount_cents,
                 description, notes, expense_primary_category, import_id, created_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
              [
                commonRes.lastInsertRowid,
                params.accountId,
                params.occurredAt,
                params.amountCents,
                params.description,
                params.notes,
                category,
                now,
              ],
            );
            return res.lastInsertRowid;
          });
          const row = await db.queryOne<TransactionRow>(
            `SELECT
               id, transaction_id, account_id, occurred_at, amount_cents,
               description, notes, expense_primary_category,
               is_credit_card_payment, import_id, created_at
             FROM bank_transactions
             WHERE id = ?`,
            [rowId],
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
              const commonRes = await tx.execute(
                "INSERT INTO transactions DEFAULT VALUES",
              );
              const category =
                item.amountCents <= 0 ? item.expensePrimaryCategory : null;
              await tx.execute(
                `INSERT INTO bank_transactions (
                   transaction_id, account_id, occurred_at, amount_cents,
                   description, notes, expense_primary_category, import_id, created_at
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                  commonRes.lastInsertRowid,
                  accountId,
                  item.occurredAt,
                  item.amountCents,
                  item.description,
                  item.notes,
                  category,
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

    updateBankTransactionCategory: (
      accountId,
      transactionRowId,
      expensePrimaryCategory,
    ) =>
      Effect.tryPromise({
        try: async () => {
          const existing = await db.queryOne<TransactionRow>(
            `SELECT
               id, transaction_id, account_id, occurred_at, amount_cents,
               description, notes, expense_primary_category,
               is_credit_card_payment, import_id, created_at
             FROM bank_transactions
             WHERE id = ? AND account_id = ?`,
            [transactionRowId, accountId],
          );
          if (!existing) return null;
          const sanitized =
            Number(existing.amount_cents) <= 0 ? expensePrimaryCategory : null;
          await db.execute(
            `UPDATE bank_transactions
             SET expense_primary_category = ?
             WHERE id = ? AND account_id = ?`,
            [sanitized, transactionRowId, accountId],
          );
          const updated = await db.queryOne<TransactionRow>(
            `SELECT
               id, transaction_id, account_id, occurred_at, amount_cents,
               description, notes, expense_primary_category,
               is_credit_card_payment, import_id, created_at
             FROM bank_transactions
             WHERE id = ? AND account_id = ?`,
            [transactionRowId, accountId],
          );
          return updated ? mapTransactionRow(updated) : null;
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to update category for transaction #${transactionRowId}`,
            cause,
          }),
      }),

    listDistinctExpenseCategories: () =>
      Effect.tryPromise({
        try: async () => {
          const rows = await db.query<{ readonly category: string }>(
            `SELECT DISTINCT category FROM (
               SELECT expense_primary_category AS category
               FROM bank_transactions
               WHERE expense_primary_category IS NOT NULL AND trim(expense_primary_category) != ''
               UNION
               SELECT expense_primary_category AS category
               FROM credit_card_transactions
               WHERE expense_primary_category IS NOT NULL AND trim(expense_primary_category) != ''
             )
             ORDER BY category COLLATE NOCASE ASC`,
          );
          return rows.map((r) => r.category);
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to load expense categories",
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
             LEFT JOIN bank_transactions t ON t.import_id = ti.import_id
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
              `DELETE FROM transactions
               WHERE transaction_id IN (
                 SELECT transaction_id FROM bank_transactions WHERE import_id = ? AND account_id = ?
               )`,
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
                   amount_cents, description, notes, expense_primary_category,
                   current_balance_cents, is_suspected_duplicate, decision
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                  staging.stagingId,
                  row.rowOrder,
                  row.csvRowNumber,
                  row.occurredAt,
                  row.amountCents,
                  row.description,
                  row.notes,
                  row.expensePrimaryCategory,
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
               amount_cents, description, notes, expense_primary_category,
               current_balance_cents, is_suspected_duplicate, decision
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
        try: async () =>
          db.withTransaction(async (tx) => {
            const row = await tx.queryOne<{ readonly transaction_id: number }>(
              "SELECT transaction_id FROM bank_transactions WHERE id = ? AND account_id = ?",
              [id, accountId],
            );
            if (!row) return false;
            const res = await tx.execute(
              "DELETE FROM transactions WHERE transaction_id = ?",
              [row.transaction_id],
            );
            return res.changes > 0;
          }),
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to delete transaction #${id}`,
            cause,
          }),
      }),

    // --- Credit Cards ---

    listCreditCardSummaries: () =>
      Effect.tryPromise({
        try: async () => {
          const rows = await db.query<CreditCardSummaryRow>(
            `${CREDIT_CARD_SUMMARY_SELECT}
             GROUP BY c.id
             ORDER BY c.issuer COLLATE NOCASE ASC, c.name COLLATE NOCASE ASC`,
          );
          return rows.map(mapCreditCardSummaryRow);
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to load credit cards",
            cause,
          }),
      }),

    getCreditCardSummaryById: (id) =>
      Effect.tryPromise({
        try: () => getCreditCardSummaryByIdRaw(id),
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to load credit card #${id}`,
            cause,
          }),
      }),

    createCreditCard: (params) =>
      Effect.tryPromise({
        try: async () => {
          const now = new Date().toISOString();
          const res = await db.execute(
            `INSERT INTO credit_cards (name, issuer, last_four_digits, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?)`,
            [params.name, params.issuer, params.lastFourDigits, now, now],
          );
          const created = await getCreditCardSummaryByIdRaw(res.lastInsertRowid);
          if (!created) {
            throw new Error("Created credit card could not be reloaded");
          }
          return created;
        },
        catch: (cause) =>
          isUniqueConstraintError(cause)
            ? classifyUniqueConflict(cause)
            : new FinanceRepositoryError({
                message: "Failed to create credit card",
                cause,
              }),
      }),

    updateCreditCard: (id, params) =>
      Effect.tryPromise({
        try: async () => {
          const res = await db.execute(
            `UPDATE credit_cards
             SET name = ?, issuer = ?, last_four_digits = ?, updated_at = ?
             WHERE id = ?`,
            [
              params.name,
              params.issuer,
              params.lastFourDigits,
              new Date().toISOString(),
              id,
            ],
          );
          if (res.changes === 0) {
            throw new FinanceNotFoundError({
              message: `Credit card #${id} not found.`,
            });
          }
          const updated = await getCreditCardSummaryByIdRaw(id);
          if (!updated) {
            throw new FinanceNotFoundError({
              message: `Credit card #${id} not found.`,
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
            message: `Failed to update credit card #${id}`,
            cause,
          });
        },
      }),

    deleteCreditCard: (id) =>
      Effect.tryPromise({
        try: async () =>
          db.withTransaction(async (tx) => {
            await tx.execute(
              `DELETE FROM transactions
               WHERE transaction_id IN (SELECT transaction_id FROM credit_card_transactions WHERE credit_card_id = ?)`,
              [id],
            );
            const res = await tx.execute(
              "DELETE FROM credit_cards WHERE id = ?",
              [id],
            );
            return res.changes > 0;
          }),
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to delete credit card #${id}`,
            cause,
          }),
      }),

    listTransactionsForCreditCard: (creditCardId) =>
      Effect.tryPromise({
        try: async () => {
          const rows = await db.query<CreditCardTransactionRow>(
            `SELECT
               id, credit_card_id, transaction_id, amount_cents,
               expense_primary_category, description, date, posted_date,
               import_id, created_at
             FROM credit_card_transactions
             WHERE credit_card_id = ?
             ORDER BY date DESC, id DESC`,
            [creditCardId],
          );
          return rows.map(mapCreditCardTransactionRow);
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to load transactions for credit card #${creditCardId}`,
            cause,
          }),
      }),

    createCreditCardTransaction: (params) =>
      Effect.tryPromise({
        try: async () => {
          const now = new Date().toISOString();
          const category =
            params.amountCents > 0 ? params.expensePrimaryCategory : null;
          const rowId = await db.withTransaction(async (tx) => {
            const commonRes = await tx.execute(
              "INSERT INTO transactions DEFAULT VALUES",
            );
            const res = await tx.execute(
              `INSERT INTO credit_card_transactions (
                 credit_card_id, transaction_id, amount_cents,
                 expense_primary_category, description, date, posted_date,
                 import_id, created_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
              [
                params.creditCardId,
                commonRes.lastInsertRowid,
                params.amountCents,
                category,
                params.description,
                params.date,
                params.postedDate,
                now,
              ],
            );
            return res.lastInsertRowid;
          });
          const row = await db.queryOne<CreditCardTransactionRow>(
            `SELECT
               id, credit_card_id, transaction_id, amount_cents,
               expense_primary_category, description, date, posted_date,
               import_id, created_at
             FROM credit_card_transactions
             WHERE id = ?`,
            [rowId],
          );
          if (!row) {
            throw new Error("Created credit card transaction could not be reloaded");
          }
          return mapCreditCardTransactionRow(row);
        },
        catch: (cause) =>
          isForeignKeyError(cause)
            ? new FinanceNotFoundError({
                message: `Credit card #${params.creditCardId} not found.`,
              })
            : new FinanceRepositoryError({
                message: "Failed to record credit card transaction",
                cause,
              }),
      }),

    createCreditCardTransactionsBatch: (creditCardId, items, importMeta) =>
      Effect.tryPromise({
        try: async () => {
          if (items.length === 0) return 0;
          const now = importMeta?.importedAt ?? new Date().toISOString();
          await db.withTransaction(async (tx) => {
            if (importMeta) {
              await tx.execute(
                `INSERT INTO credit_card_imports (import_id, credit_card_id, filename, imported_at)
                 VALUES (?, ?, ?, ?)`,
                [
                  importMeta.importId,
                  creditCardId,
                  importMeta.filename,
                  importMeta.importedAt,
                ],
              );
            }
            for (const item of items) {
              const commonRes = await tx.execute(
                "INSERT INTO transactions DEFAULT VALUES",
              );
              const category =
                item.amountCents > 0 ? item.expensePrimaryCategory : null;
              await tx.execute(
                `INSERT INTO credit_card_transactions (
                   credit_card_id, transaction_id, amount_cents,
                   expense_primary_category, description, date, posted_date,
                   import_id, created_at
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                  creditCardId,
                  commonRes.lastInsertRowid,
                  item.amountCents,
                  category,
                  item.description,
                  item.date,
                  item.postedDate,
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
                message: `Credit card #${creditCardId} not found.`,
              })
            : new FinanceRepositoryError({
                message: "Failed to import credit card transactions",
                cause,
              }),
      }),

    updateCreditCardTransactionCategory: (
      creditCardId,
      transactionRowId,
      expensePrimaryCategory,
    ) =>
      Effect.tryPromise({
        try: async () => {
          const existing = await db.queryOne<CreditCardTransactionRow>(
            `SELECT
               id, credit_card_id, transaction_id, amount_cents,
               expense_primary_category, description, date, posted_date,
               import_id, created_at
             FROM credit_card_transactions
             WHERE id = ? AND credit_card_id = ?`,
            [transactionRowId, creditCardId],
          );
          if (!existing) return null;
          const sanitized =
            Number(existing.amount_cents) > 0 ? expensePrimaryCategory : null;
          await db.execute(
            `UPDATE credit_card_transactions
             SET expense_primary_category = ?
             WHERE id = ? AND credit_card_id = ?`,
            [sanitized, transactionRowId, creditCardId],
          );
          const updated = await db.queryOne<CreditCardTransactionRow>(
            `SELECT
               id, credit_card_id, transaction_id, amount_cents,
               expense_primary_category, description, date, posted_date,
               import_id, created_at
             FROM credit_card_transactions
             WHERE id = ? AND credit_card_id = ?`,
            [transactionRowId, creditCardId],
          );
          return updated ? mapCreditCardTransactionRow(updated) : null;
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to update category for credit card transaction #${transactionRowId}`,
            cause,
          }),
      }),

    deleteCreditCardTransaction: (id, creditCardId) =>
      Effect.tryPromise({
        try: async () =>
          db.withTransaction(async (tx) => {
            const row = await tx.queryOne<{ readonly transaction_id: number }>(
              "SELECT transaction_id FROM credit_card_transactions WHERE id = ? AND credit_card_id = ?",
              [id, creditCardId],
            );
            if (!row) return false;
            const res = await tx.execute(
              "DELETE FROM transactions WHERE transaction_id = ?",
              [row.transaction_id],
            );
            return res.changes > 0;
          }),
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to delete credit card transaction #${id}`,
            cause,
          }),
      }),

    listImportsForCreditCard: (creditCardId) =>
      Effect.tryPromise({
        try: async () => {
          const rows = await db.query<CreditCardImportRow>(
            `SELECT
               ci.import_id,
               ci.credit_card_id,
               ci.filename,
               ci.imported_at,
               COUNT(t.id) AS transaction_count
             FROM credit_card_imports ci
             LEFT JOIN credit_card_transactions t ON t.import_id = ci.import_id
             WHERE ci.credit_card_id = ?
             GROUP BY ci.import_id
             ORDER BY ci.imported_at DESC`,
            [creditCardId],
          );
          return rows.map(mapCreditCardImportRow);
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to load imports for credit card #${creditCardId}`,
            cause,
          }),
      }),

    undoCreditCardImport: (creditCardId, importId) =>
      Effect.tryPromise({
        try: async () =>
          db.withTransaction(async (tx) => {
            const existing = await tx.queryOne<{ readonly import_id: string }>(
              `SELECT import_id
               FROM credit_card_imports
               WHERE import_id = ? AND credit_card_id = ?`,
              [importId, creditCardId],
            );
            if (!existing) {
              return null;
            }
            const deletedTxns = await tx.execute(
              `DELETE FROM transactions
               WHERE transaction_id IN (
                 SELECT transaction_id FROM credit_card_transactions
                 WHERE import_id = ? AND credit_card_id = ?
               )`,
              [importId, creditCardId],
            );
            await tx.execute(
              "DELETE FROM credit_card_imports WHERE import_id = ? AND credit_card_id = ?",
              [importId, creditCardId],
            );
            return { deletedTransactionCount: deletedTxns.changes };
          }),
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to undo credit card import ${importId}`,
            cause,
          }),
      }),

    createStagedCreditCardImport: (staging, rows) =>
      Effect.tryPromise({
        try: async () => {
          await db.withTransaction(async (tx) => {
            const cutoff = new Date(
              Date.now() - 24 * 60 * 60 * 1000,
            ).toISOString();
            await tx.execute(
              "DELETE FROM credit_card_csv_staging WHERE created_at < ?",
              [cutoff],
            );

            await tx.execute(
              `INSERT INTO credit_card_csv_staging (
                 staging_id, credit_card_id, filename, expected_balance_cents, created_at
               ) VALUES (?, ?, ?, ?, ?)`,
              [
                staging.stagingId,
                staging.creditCardId,
                staging.filename,
                staging.expectedBalanceCents,
                staging.createdAt,
              ],
            );

            for (const row of rows) {
              await tx.execute(
                `INSERT INTO credit_card_csv_staging_rows (
                   staging_id, row_order, csv_row_number, date, posted_date,
                   card_no, amount_cents, description, expense_primary_category,
                   is_suspected_duplicate, decision
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                  staging.stagingId,
                  row.rowOrder,
                  row.csvRowNumber,
                  row.date,
                  row.postedDate,
                  row.cardNo,
                  row.amountCents,
                  row.description,
                  row.expensePrimaryCategory,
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
                message: `Credit card #${staging.creditCardId} not found.`,
              })
            : new FinanceRepositoryError({
                message: "Failed to stage credit card CSV import",
                cause,
              }),
      }),

    getStagedCreditCardImport: (creditCardId, stagingId) =>
      Effect.tryPromise({
        try: async () => {
          const stagingRow = await db.queryOne<StagedCreditCardImportDbRow>(
            `SELECT
               staging_id, credit_card_id, filename, expected_balance_cents, created_at
             FROM credit_card_csv_staging
             WHERE staging_id = ? AND credit_card_id = ?`,
            [stagingId, creditCardId],
          );
          if (!stagingRow) return null;

          const rowRecords = await db.query<StagedCreditCardImportRowDbRow>(
            `SELECT
               id, staging_id, row_order, csv_row_number, date, posted_date,
               card_no, amount_cents, description, expense_primary_category,
               is_suspected_duplicate, decision
             FROM credit_card_csv_staging_rows
             WHERE staging_id = ?
             ORDER BY row_order ASC, id ASC`,
            [stagingId],
          );

          return {
            staging: mapStagedCreditCardImportRow(stagingRow),
            rows: rowRecords.map(mapStagedCreditCardRowRecord),
          };
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to load staged credit card import ${stagingId}`,
            cause,
          }),
      }),

    updateStagedCreditCardRowDecision: (stagingId, rowId, decision) =>
      Effect.tryPromise({
        try: async () => {
          const res = await db.execute(
            `UPDATE credit_card_csv_staging_rows
             SET decision = ?
             WHERE id = ? AND staging_id = ?`,
            [decision, rowId, stagingId],
          );
          return res.changes > 0;
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to update staged credit card row #${rowId}`,
            cause,
          }),
      }),

    deleteStagedCreditCardImport: (creditCardId, stagingId) =>
      Effect.tryPromise({
        try: async () => {
          const res = await db.execute(
            `DELETE FROM credit_card_csv_staging
             WHERE staging_id = ? AND credit_card_id = ?`,
            [stagingId, creditCardId],
          );
          return res.changes > 0;
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to delete staged credit card import ${stagingId}`,
            cause,
          }),
      }),
  };
};

export const FinanceRepositoryLive = Layer.effect(
  FinanceRepository,
  Effect.map(AppDatabase, makeFinanceRepository),
);
