import { Context, Effect, Layer } from "effect";
import {
  AppDatabase,
  isForeignKeyError,
  isUniqueConstraintError,
  type SqlClient,
  type SqlQueryExecutor,
} from "../../db.js";
import {
  normalizeHorizonYears,
  normalizeLookbackMonths,
  type ProjectionHorizonYears,
  type ProjectionIncomeSourceConfig,
  type ProjectionOneOff,
  type ProjectionUserOption,
  type SavedProjectionRecord,
} from "./projections.js";
import {
  type AccountSummary,
  type AccountType,
  type AdjustmentTransactionRecord,
  type BankTransactionType,
  type CreditCardImportRecord,
  type CreditCardSummary,
  type CreditCardTransactionRecord,
  dayBeforeYmd,
  FinanceConflictError,
  FinanceNotFoundError,
  FinanceRepositoryError,
  type InstitutionRecord,
  type InstitutionSummary,
  type SelfTransferRecord,
  type StagedCreditCardImportRecord,
  type StagedCreditCardImportRowRecord,
  type StagedImportRecord,
  type StagedImportRowRecord,
  type StagingRowDecision,
  type TransactionImportRecord,
  type TransactionRecord,
} from "./domain.js";

export interface FinanceRepositoryApi {
  readonly listInstitutions: () => Effect.Effect<
    ReadonlyArray<InstitutionSummary>,
    FinanceRepositoryError
  >;
  readonly getInstitutionById: (
    id: number,
  ) => Effect.Effect<InstitutionRecord | null, FinanceRepositoryError>;
  readonly findOrCreateInstitutionByName: (
    name: string,
  ) => Effect.Effect<InstitutionRecord, FinanceRepositoryError>;
  readonly createInstitution: (params: {
    readonly name: string;
    readonly loginUrl: string;
  }) => Effect.Effect<
    InstitutionRecord,
    FinanceConflictError | FinanceRepositoryError
  >;
  readonly updateInstitution: (
    id: number,
    params: {
      readonly name: string;
      readonly loginUrl: string;
    },
  ) => Effect.Effect<
    InstitutionRecord,
    FinanceNotFoundError | FinanceConflictError | FinanceRepositoryError
  >;
  readonly deleteInstitution: (
    id: number,
  ) => Effect.Effect<
    boolean,
    FinanceConflictError | FinanceRepositoryError
  >;
  readonly listAccountSummaries: () => Effect.Effect<
    ReadonlyArray<AccountSummary>,
    FinanceRepositoryError
  >;
  readonly getAccountSummaryById: (
    id: number,
  ) => Effect.Effect<AccountSummary | null, FinanceRepositoryError>;
  readonly createAccount: (params: {
    readonly name: string;
    readonly institutionId: number;
    readonly institutionName: string;
    readonly lastFour: string;
    readonly accountType: AccountType;
  }) => Effect.Effect<
    AccountSummary,
    FinanceConflictError | FinanceRepositoryError
  >;
  readonly updateAccountOpeningBalance: (
    id: number,
    openingBalanceCents: number,
  ) => Effect.Effect<
    AccountSummary,
    FinanceNotFoundError | FinanceRepositoryError
  >;
  readonly updateAccount: (
    id: number,
    params: {
      readonly name: string;
      readonly institutionId: number;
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
    readonly transactionType: BankTransactionType;
  }) => Effect.Effect<
    TransactionRecord,
    FinanceNotFoundError | FinanceRepositoryError
  >;
  readonly createTransactionsBatch: (
    accountId: number,
    items: ReadonlyArray<{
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
  readonly updateBankTransactionType: (
    accountId: number,
    transactionRowId: number,
    transactionType: BankTransactionType,
  ) => Effect.Effect<TransactionRecord | null, FinanceRepositoryError>;
  readonly listSelfTransfers: () => Effect.Effect<
    ReadonlyArray<SelfTransferRecord>,
    FinanceRepositoryError
  >;
  readonly setSelfTransferLink: (params: {
    readonly fromTransactionId: number;
    readonly toTransactionId: number;
    readonly description: string;
  }) => Effect.Effect<void, FinanceRepositoryError>;
  readonly unlinkSelfTransferForTransaction: (
    transactionId: number,
  ) => Effect.Effect<void, FinanceRepositoryError>;
  readonly createAutoLinkStaging: (
    stagingId: string,
    rows: ReadonlyArray<{
      readonly fromTransactionId: number;
      readonly toTransactionId: number;
      readonly description: string;
      readonly dateDiffDays: number;
    }>,
  ) => Effect.Effect<void, FinanceRepositoryError>;
  readonly getAutoLinkStagingRows: (
    stagingId: string,
  ) => Effect.Effect<
    ReadonlyArray<{
      readonly id: number;
      readonly fromTransactionId: number;
      readonly toTransactionId: number;
      readonly description: string;
      readonly dateDiffDays: number;
      readonly vetoed: boolean;
    }> | null,
    FinanceRepositoryError
  >;
  readonly setAutoLinkRowVetoed: (
    stagingId: string,
    rowId: number,
    vetoed: boolean,
  ) => Effect.Effect<boolean, FinanceRepositoryError>;
  readonly commitAutoLinkStaging: (
    stagingId: string,
  ) => Effect.Effect<
    { readonly linkedCount: number; readonly vetoedCount: number } | null,
    FinanceRepositoryError
  >;
  readonly deleteAutoLinkStaging: (
    stagingId: string,
  ) => Effect.Effect<void, FinanceRepositoryError>;
  readonly listImportedFilenames: () => Effect.Effect<
    ReadonlyArray<{ readonly filename: string; readonly count: number }>,
    FinanceRepositoryError
  >;
  readonly deleteTransactionsByFilename: (
    filename: string,
  ) => Effect.Effect<{ readonly deletedCount: number }, FinanceRepositoryError>;
  readonly bulkUpdateExpenseCategory: (
    transactionIds: ReadonlyArray<number>,
    expensePrimaryCategory: string | null,
  ) => Effect.Effect<{ readonly updatedCount: number }, FinanceRepositoryError>;
  readonly upsertAccountSyncTimestamp: (
    accountType: "bank" | "credit_card",
    accountId: number,
    syncTimestamp: string,
  ) => Effect.Effect<void, FinanceRepositoryError>;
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
  readonly updateStagedRowSelfTransfer: (
    stagingId: string,
    rowId: number,
    transactionType: BankTransactionType,
    linkedTransactionId: number | null,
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
    readonly institutionId: number;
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
      readonly institutionId: number;
      readonly issuer: string;
      readonly lastFourDigits: string;
    },
  ) => Effect.Effect<
    CreditCardSummary,
    FinanceNotFoundError | FinanceConflictError | FinanceRepositoryError
  >;
  readonly updateCreditCardOpeningBalance: (
    id: number,
    openingBalanceCents: number,
  ) => Effect.Effect<
    CreditCardSummary,
    FinanceNotFoundError | FinanceRepositoryError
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
      readonly linkedFromBankTransaction?: {
        readonly fromTransactionId: number;
        readonly fromDescription: string;
      };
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
  readonly updateStagedCreditCardRowSelfTransfer: (
    stagingId: string,
    rowId: number,
    linkedTransactionId: number | null,
  ) => Effect.Effect<boolean, FinanceRepositoryError>;
  readonly deleteStagedCreditCardImport: (
    creditCardId: number,
    stagingId: string,
  ) => Effect.Effect<boolean, FinanceRepositoryError>;
  readonly listAdjustmentTransactionsForAccount: (
    accountType: "bank" | "credit_card",
    accountId: number,
  ) => Effect.Effect<
    ReadonlyArray<AdjustmentTransactionRecord>,
    FinanceRepositoryError
  >;
  readonly listAllAdjustmentTransactions: () => Effect.Effect<
    ReadonlyArray<AdjustmentTransactionRecord>,
    FinanceRepositoryError
  >;
  readonly createAdjustmentTransaction: (params: {
    readonly accountType: "bank" | "credit_card";
    readonly accountId: number;
    readonly occurredAt: string;
    readonly description: string;
    readonly amountCents: number;
  }) => Effect.Effect<
    AdjustmentTransactionRecord,
    FinanceNotFoundError | FinanceRepositoryError
  >;
  readonly deleteAdjustmentTransaction: (
    id: number,
    accountType: "bank" | "credit_card",
    accountId: number,
  ) => Effect.Effect<boolean, FinanceRepositoryError>;
  readonly insertCorrectiveTransaction: (params: {
    readonly kind: "adjustment" | "bank" | "credit_card";
    readonly accountType: "bank" | "credit_card";
    readonly accountId: number;
    readonly date: string;
    readonly amountCents: number;
    readonly description: string;
    readonly expensePrimaryCategory: string | null;
    readonly afterTransactionId: number | null;
    readonly beforeTransactionId: number | null;
  }) => Effect.Effect<
    { readonly transactionId: number },
    FinanceNotFoundError | FinanceRepositoryError
  >;
  readonly swapTransactionSortOrder: (params: {
    readonly accountType: "bank" | "credit_card";
    readonly accountId: number;
    readonly firstTransactionId: number;
    readonly secondTransactionId: number;
  }) => Effect.Effect<boolean, FinanceRepositoryError>;
  readonly listActiveUsers: () => Effect.Effect<
    ReadonlyArray<ProjectionUserOption>,
    FinanceRepositoryError
  >;
  readonly listSavedProjections: (
    userId: number,
  ) => Effect.Effect<ReadonlyArray<SavedProjectionRecord>, FinanceRepositoryError>;
  readonly getSavedProjectionById: (
    id: number,
  ) => Effect.Effect<SavedProjectionRecord | null, FinanceRepositoryError>;
  readonly createSavedProjection: (params: {
    readonly userId: number;
    readonly name: string;
    readonly horizonYears: ProjectionHorizonYears;
    readonly lookbackMonths: number;
    readonly inflationPercent: number;
    readonly quarterlyExpenseCents: number;
    readonly incomeSources: ReadonlyArray<ProjectionIncomeSourceConfig>;
    readonly oneOffs: ReadonlyArray<ProjectionOneOff>;
  }) => Effect.Effect<SavedProjectionRecord, FinanceRepositoryError>;
  readonly updateSavedProjection: (
    id: number,
    params: {
      readonly name: string;
      readonly horizonYears: ProjectionHorizonYears;
      readonly lookbackMonths: number;
      readonly inflationPercent: number;
      readonly quarterlyExpenseCents: number;
      readonly incomeSources: ReadonlyArray<ProjectionIncomeSourceConfig>;
      readonly oneOffs: ReadonlyArray<ProjectionOneOff>;
    },
  ) => Effect.Effect<
    SavedProjectionRecord,
    FinanceNotFoundError | FinanceRepositoryError
  >;
  readonly deleteSavedProjection: (
    id: number,
  ) => Effect.Effect<boolean, FinanceRepositoryError>;
}

export class FinanceRepository extends Context.Tag("FinanceRepository")<
  FinanceRepository,
  FinanceRepositoryApi
>() {}

interface InstitutionDbRow {
  readonly id: number;
  readonly name: string;
  readonly login_url: string;
  readonly created_at: string;
  readonly updated_at: string;
  readonly account_count?: number;
  readonly credit_card_count?: number;
}

interface AccountSummaryRow {
  readonly id: number;
  readonly name: string;
  readonly institution_id: number | null;
  readonly institution_name: string;
  readonly institution_login_url: string | null;
  readonly last_four: string;
  readonly account_type: AccountType;
  readonly opening_balance_cents: number;
  readonly created_at: string;
  readonly updated_at: string;
  readonly current_balance_cents: number;
  readonly last_transaction_at: string | null;
  readonly last_synced_at: string | null;
  readonly transaction_count: number;
}

interface TransactionRow {
  readonly id: number;
  readonly transaction_id: number;
  readonly account_id: number;
  readonly occurred_at: string;
  readonly amount_cents: number;
  readonly balance_cents: number | null;
  readonly sort_order?: number;
  readonly description: string;
  readonly notes: string;
  readonly expense_primary_category: string | null;
  readonly transaction_type: BankTransactionType;
  readonly is_credit_card_payment: number;
  readonly datasource: string;
  readonly institution_id: number | null;
  readonly import_id: string | null;
  readonly created_at: string;
}

interface SelfTransferRow {
  readonly id: number;
  readonly from_transaction_id: number;
  readonly to_transaction_id: number;
  readonly description: string;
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
  readonly is_current: number;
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
  readonly transaction_type: BankTransactionType;
  readonly current_balance_cents: number | null;
  readonly is_suspected_duplicate: number;
  readonly is_suspected_self_transfer: number;
  readonly linked_transaction_id: number | null;
  readonly decision: StagingRowDecision;
}

interface CreditCardSummaryRow {
  readonly id: number;
  readonly name: string;
  readonly institution_id: number | null;
  readonly issuer: string;
  readonly issuer_login_url: string | null;
  readonly last_four_digits: string;
  readonly opening_balance_cents: number;
  readonly created_at: string;
  readonly updated_at: string;
  readonly current_balance_cents: number;
  readonly last_transaction_at: string | null;
  readonly last_synced_at: string | null;
  readonly transaction_count: number;
}

interface CreditCardTransactionRow {
  readonly id: number;
  readonly credit_card_id: number;
  readonly transaction_id: number;
  readonly amount_cents: number;
  readonly balance_cents: number | null;
  readonly sort_order?: number;
  readonly expense_primary_category: string | null;
  readonly description: string;
  readonly date: string;
  readonly posted_date: string | null;
  readonly datasource: string;
  readonly institution_id: number | null;
  readonly import_id: string | null;
  readonly created_at: string;
}

interface AdjustmentTransactionRow {
  readonly id: number;
  readonly transaction_id: number;
  readonly account_type: "bank" | "credit_card";
  readonly account_id: number;
  readonly occurred_at: string;
  readonly is_initial: number;
  readonly description: string;
  readonly amount_cents: number;
  readonly balance_cents: number;
  readonly sort_order?: number;
  readonly datasource: string;
  readonly institution_id: number | null;
  readonly created_at: string;
  readonly updated_at: string;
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
  readonly is_current: number;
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
  readonly is_suspected_self_transfer: number;
  readonly linked_transaction_id: number | null;
  readonly decision: StagingRowDecision;
}

const mapInstitutionRow = (row: InstitutionDbRow): InstitutionRecord => ({
  id: Number(row.id),
  name: row.name,
  loginUrl: row.login_url ?? "",
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const mapInstitutionSummaryRow = (
  row: InstitutionDbRow,
): InstitutionSummary => ({
  ...mapInstitutionRow(row),
  accountCount: Number(row.account_count ?? 0),
  creditCardCount: Number(row.credit_card_count ?? 0),
});

const mapAccountSummaryRow = (row: AccountSummaryRow): AccountSummary => ({
  id: Number(row.id),
  name: row.name,
  institutionId:
    row.institution_id === null || row.institution_id === undefined
      ? null
      : Number(row.institution_id),
  institutionName: row.institution_name,
  institutionLoginUrl: row.institution_login_url ?? "",
  lastFour: row.last_four,
  accountType: row.account_type,
  openingBalanceCents: Number(row.opening_balance_cents ?? 0),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  currentBalanceCents: Number(row.current_balance_cents ?? 0),
  lastTransactionAt: row.last_transaction_at ?? null,
  lastSyncedAt: row.last_synced_at ?? null,
  transactionCount: Number(row.transaction_count ?? 0),
});

const mapTransactionRow = (row: TransactionRow): TransactionRecord => {
  const amountCents = Number(row.amount_cents);
  const transactionType: BankTransactionType =
    row.transaction_type === "self-transfer"
      ? "self-transfer"
      : amountCents > 0
        ? "credit"
        : "payment";
  return {
    id: Number(row.id),
    transactionId: Number(row.transaction_id),
    accountId: Number(row.account_id),
    occurredAt: row.occurred_at,
    amountCents,
    balanceCents:
      row.balance_cents === null || row.balance_cents === undefined
        ? null
        : Number(row.balance_cents),
    sortOrder: Number(row.sort_order ?? 0),
    description: row.description ?? "",
    notes: row.notes ?? "",
    expensePrimaryCategory: row.expense_primary_category ?? null,
    transactionType,
    isCreditCardPayment: Number(row.is_credit_card_payment ?? 0) === 1,
    datasource: row.datasource ?? "manual-add",
    institutionId:
      row.institution_id === null || row.institution_id === undefined
        ? null
        : Number(row.institution_id),
    importId: row.import_id ?? null,
    createdAt: row.created_at,
  };
};

const mapSelfTransferRow = (row: SelfTransferRow): SelfTransferRecord => ({
  id: Number(row.id),
  fromTransactionId: Number(row.from_transaction_id),
  toTransactionId: Number(row.to_transaction_id),
  description: row.description ?? "",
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
  isCurrent: Number(row.is_current ?? 1) === 1,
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
): StagedImportRowRecord => {
  const amountCents = Number(row.amount_cents);
  const transactionType: BankTransactionType =
    amountCents > 0
      ? "credit"
      : row.transaction_type === "self-transfer"
        ? "self-transfer"
        : "payment";
  return {
    id: Number(row.id),
    stagingId: row.staging_id,
    rowOrder: Number(row.row_order),
    csvRowNumber: Number(row.csv_row_number),
    occurredAt: row.occurred_at,
    amountCents,
    description: row.description ?? "",
    notes: row.notes ?? "",
    expensePrimaryCategory: row.expense_primary_category ?? null,
    transactionType,
    currentBalanceCents:
      row.current_balance_cents === null ||
      row.current_balance_cents === undefined
        ? null
        : Number(row.current_balance_cents),
    isSuspectedDuplicate: Number(row.is_suspected_duplicate) === 1,
    isSuspectedSelfTransfer: Number(row.is_suspected_self_transfer ?? 0) === 1,
    linkedTransactionId:
      row.linked_transaction_id === null ||
      row.linked_transaction_id === undefined
        ? null
        : Number(row.linked_transaction_id),
    decision: row.decision,
  };
};

const mapCreditCardSummaryRow = (
  row: CreditCardSummaryRow,
): CreditCardSummary => ({
  id: Number(row.id),
  name: row.name,
  institutionId:
    row.institution_id === null || row.institution_id === undefined
      ? null
      : Number(row.institution_id),
  issuer: row.issuer,
  issuerLoginUrl: row.issuer_login_url ?? "",
  lastFourDigits: row.last_four_digits,
  openingBalanceCents: Number(row.opening_balance_cents ?? 0),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  currentBalanceCents: Number(row.current_balance_cents ?? 0),
  lastTransactionAt: row.last_transaction_at ?? null,
  lastSyncedAt: row.last_synced_at ?? null,
  transactionCount: Number(row.transaction_count ?? 0),
});

const mapCreditCardTransactionRow = (
  row: CreditCardTransactionRow,
): CreditCardTransactionRecord => ({
  id: Number(row.id),
  creditCardId: Number(row.credit_card_id),
  transactionId: Number(row.transaction_id),
  amountCents: Number(row.amount_cents),
  balanceCents:
    row.balance_cents === null || row.balance_cents === undefined
      ? null
      : Number(row.balance_cents),
  sortOrder: Number(row.sort_order ?? 0),
  expensePrimaryCategory: row.expense_primary_category ?? null,
  description: row.description ?? "",
  date: row.date,
  postedDate: row.posted_date ?? null,
  datasource: row.datasource ?? "manual-add",
  institutionId:
    row.institution_id === null || row.institution_id === undefined
      ? null
      : Number(row.institution_id),
  importId: row.import_id ?? null,
  createdAt: row.created_at,
});

const mapAdjustmentTransactionRow = (
  row: AdjustmentTransactionRow,
): AdjustmentTransactionRecord => ({
  id: Number(row.id),
  transactionId: Number(row.transaction_id),
  accountType: row.account_type,
  accountId: Number(row.account_id),
  occurredAt: row.occurred_at,
  isInitial: Number(row.is_initial) === 1,
  description: row.description ?? "",
  amountCents: Number(row.amount_cents),
  balanceCents: Number(row.balance_cents),
  sortOrder: Number(row.sort_order ?? 0),
  datasource: row.datasource ?? "system-adjustment",
  institutionId:
    row.institution_id === null || row.institution_id === undefined
      ? null
      : Number(row.institution_id),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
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
  isCurrent: Number(row.is_current ?? 1) === 1,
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
  isSuspectedSelfTransfer: Number(row.is_suspected_self_transfer ?? 0) === 1,
  linkedTransactionId:
    row.linked_transaction_id === null ||
    row.linked_transaction_id === undefined
      ? null
      : Number(row.linked_transaction_id),
  decision: row.decision,
});

const ACCOUNT_SUMMARY_SELECT = `
  SELECT
    a.id,
    a.name,
    a.institution_id,
    COALESCE(i.name, a.institution_name) AS institution_name,
    COALESCE(i.login_url, '') AS institution_login_url,
    a.last_four,
    a.account_type,
    a.opening_balance_cents,
    a.created_at,
    a.updated_at,
    a.opening_balance_cents
      + COALESCE(SUM(t.amount_cents), 0)
      + COALESCE((
          SELECT SUM(adj.amount_cents)
          FROM adjustment_transactions adj
          WHERE adj.account_type = 'bank'
            AND adj.account_id = a.id
            AND adj.is_initial = 0
        ), 0) AS current_balance_cents,
    MAX(t.occurred_at) AS last_transaction_at,
    s.sync_timestamp AS last_synced_at,
    COUNT(t.id) AS transaction_count
  FROM accounts a
  LEFT JOIN institutions i ON i.id = a.institution_id
  LEFT JOIN bank_transactions t ON t.account_id = a.id
  LEFT JOIN account_sync_status s ON s.account_type = 'bank' AND s.account_id = a.id
`;

const CREDIT_CARD_SUMMARY_SELECT = `
  SELECT
    c.id,
    c.name,
    c.institution_id,
    COALESCE(i.name, c.issuer) AS issuer,
    COALESCE(i.login_url, '') AS issuer_login_url,
    c.last_four_digits,
    c.opening_balance_cents,
    c.created_at,
    c.updated_at,
    c.opening_balance_cents
      + COALESCE(SUM(t.amount_cents), 0)
      + COALESCE((
          SELECT SUM(adj.amount_cents)
          FROM adjustment_transactions adj
          WHERE adj.account_type = 'credit_card'
            AND adj.account_id = c.id
            AND adj.is_initial = 0
        ), 0) AS current_balance_cents,
    MAX(t.date) AS last_transaction_at,
    s.sync_timestamp AS last_synced_at,
    COUNT(t.id) AS transaction_count
  FROM credit_cards c
  LEFT JOIN institutions i ON i.id = c.institution_id
  LEFT JOIN credit_card_transactions t ON t.credit_card_id = c.id
  LEFT JOIN account_sync_status s ON s.account_type = 'credit_card' AND s.account_id = c.id
`;

const classifyUniqueConflict = (err: unknown): FinanceConflictError => {
  const msg = err instanceof Error ? err.message : String(err);
  if (/institutions\.name/i.test(msg)) {
    return new FinanceConflictError({
      message: "An institution with that name already exists.",
    });
  }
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

export const syncInitialAdjustmentTransaction = async (
  tx: SqlQueryExecutor,
  accountType: "bank" | "credit_card",
  accountId: number,
  openingBalanceCents: number,
  institutionId: number | null,
): Promise<void> => {
  const now = new Date().toISOString();
  const oldestRow =
    accountType === "bank"
      ? await tx.queryOne<{ readonly oldest_at: string | null }>(
          "SELECT MIN(occurred_at) AS oldest_at FROM bank_transactions WHERE account_id = ?",
          [accountId],
        )
      : await tx.queryOne<{ readonly oldest_at: string | null }>(
          "SELECT MIN(date) AS oldest_at FROM credit_card_transactions WHERE credit_card_id = ?",
          [accountId],
        );

  const occurredAt = oldestRow?.oldest_at
    ? dayBeforeYmd(oldestRow.oldest_at)
    : now.slice(0, 10);

  const existing = await tx.queryOne<{ readonly id: number }>(
    `SELECT id FROM adjustment_transactions
     WHERE account_type = ? AND account_id = ? AND is_initial = 1`,
    [accountType, accountId],
  );

  if (existing) {
    await tx.execute(
      `UPDATE adjustment_transactions
       SET occurred_at = ?, amount_cents = ?, balance_cents = ?, updated_at = ?
       WHERE id = ?`,
      [occurredAt, openingBalanceCents, openingBalanceCents, now, existing.id],
    );
  } else {
    const commonRes = await tx.execute(
      "INSERT INTO transactions (datasource, institution_id) VALUES ('system-adjustment', ?)",
      [institutionId],
    );
    await tx.execute(
      `INSERT INTO adjustment_transactions (
         transaction_id, account_type, account_id, occurred_at,
         is_initial, description, amount_cents, balance_cents,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, 1, 'Initial Balance Adjustment', ?, ?, ?, ?)`,
      [
        commonRes.lastInsertRowid,
        accountType,
        accountId,
        occurredAt,
        openingBalanceCents,
        openingBalanceCents,
        now,
        now,
      ],
    );
  }
};

/**
 * When historical transactions older than the previous oldest extant record are
 * inserted into an account that already had a non-zero initial adjustment
 * (`opening_balance_cents != 0`), reduce the initial adjustment by the sum of
 * those older historical transactions so subsequent balances and the current
 * balance remain intact.
 */
export const adjustOpeningBalanceForHistoricalRecords = async (
  tx: SqlQueryExecutor,
  accountType: "bank" | "credit_card",
  accountId: number,
  previousOldestDate: string | null,
  previousOpeningBalanceCents: number,
  insertedItems: ReadonlyArray<{
    readonly date: string;
    readonly amountCents: number;
  }>,
): Promise<void> => {
  if (!previousOldestDate || previousOpeningBalanceCents === 0) return;
  const prevYmd = previousOldestDate.slice(0, 10);
  let historicalSum = 0;
  let hasOlder = false;
  for (const item of insertedItems) {
    if (item.date.slice(0, 10) < prevYmd) {
      hasOlder = true;
      historicalSum += item.amountCents;
    }
  }
  if (!hasOlder) return;
  const newOpening = previousOpeningBalanceCents - historicalSum;
  const now = new Date().toISOString();
  if (accountType === "bank") {
    await tx.execute(
      "UPDATE accounts SET opening_balance_cents = ?, updated_at = ? WHERE id = ?",
      [newOpening, now, accountId],
    );
  } else {
    await tx.execute(
      "UPDATE credit_cards SET opening_balance_cents = ?, updated_at = ? WHERE id = ?",
      [newOpening, now, accountId],
    );
  }
};

export const recomputeBankAccountBalances = async (
  tx: SqlQueryExecutor,
  accountId: number,
  options?: { readonly preserveExplicitBalances?: boolean },
): Promise<void> => {
  const acct = await tx.queryOne<{
    readonly opening_balance_cents: number;
    readonly institution_id: number | null;
  }>(
    "SELECT opening_balance_cents, institution_id FROM accounts WHERE id = ?",
    [accountId],
  );
  if (!acct) return;
  const opening = Number(acct.opening_balance_cents ?? 0);
  await syncInitialAdjustmentTransaction(
    tx,
    "bank",
    accountId,
    opening,
    acct.institution_id ?? null,
  );

  const bankRows = await tx.query<{
    readonly id: number;
    readonly transaction_id: number;
    readonly occurred_at: string;
    readonly amount_cents: number;
    readonly balance_cents: number | null;
    readonly sort_order: number;
  }>(
    `SELECT bt.id, bt.transaction_id, bt.occurred_at, bt.amount_cents, bt.balance_cents, t.sort_order
     FROM bank_transactions bt
     JOIN transactions t ON t.transaction_id = bt.transaction_id
     WHERE bt.account_id = ?`,
    [accountId],
  );
  const adjRows = await tx.query<{
    readonly id: number;
    readonly transaction_id: number;
    readonly occurred_at: string;
    readonly amount_cents: number;
    readonly balance_cents: number;
    readonly sort_order: number;
  }>(
    `SELECT adj.id, adj.transaction_id, adj.occurred_at, adj.amount_cents, adj.balance_cents, t.sort_order
     FROM adjustment_transactions adj
     JOIN transactions t ON t.transaction_id = adj.transaction_id
     WHERE adj.account_type = 'bank' AND adj.account_id = ? AND adj.is_initial = 0`,
    [accountId],
  );

  const timeline = [
    ...bankRows.map((r) => ({
      kind: "bank" as const,
      id: Number(r.id),
      transactionId: Number(r.transaction_id),
      occurredAt: r.occurred_at.slice(0, 10),
      sortOrder: Number(r.sort_order ?? 0),
      amountCents: Number(r.amount_cents),
      balanceCents:
        r.balance_cents === null || r.balance_cents === undefined
          ? null
          : Number(r.balance_cents),
    })),
    ...adjRows.map((r) => ({
      kind: "adjustment" as const,
      id: Number(r.id),
      transactionId: Number(r.transaction_id),
      occurredAt: r.occurred_at.slice(0, 10),
      sortOrder: Number(r.sort_order ?? 0),
      amountCents: Number(r.amount_cents),
      balanceCents: Number(r.balance_cents),
    })),
  ].sort((a, b) => {
    const d = a.occurredAt.localeCompare(b.occurredAt);
    if (d !== 0) return d;
    const s = a.sortOrder - b.sortOrder;
    if (s !== 0) return s;
    return a.transactionId - b.transactionId;
  });

  const preserveExplicit = options?.preserveExplicitBalances === true;
  let running = opening;
  for (const item of timeline) {
    if (preserveExplicit && item.kind === "bank" && item.balanceCents !== null) {
      running = item.balanceCents;
      continue;
    }
    running += item.amountCents;
    if (item.kind === "bank") {
      await tx.execute(
        "UPDATE bank_transactions SET balance_cents = ? WHERE id = ?",
        [running, item.id],
      );
    } else {
      await tx.execute(
        "UPDATE adjustment_transactions SET balance_cents = ? WHERE id = ?",
        [running, item.id],
      );
    }
  }
};

export const recomputeCreditCardBalances = async (
  tx: SqlQueryExecutor,
  creditCardId: number,
  options?: { readonly preserveExplicitBalances?: boolean },
): Promise<void> => {
  const card = await tx.queryOne<{
    readonly opening_balance_cents: number;
    readonly institution_id: number | null;
  }>(
    "SELECT opening_balance_cents, institution_id FROM credit_cards WHERE id = ?",
    [creditCardId],
  );
  if (!card) return;
  const opening = Number(card.opening_balance_cents ?? 0);
  await syncInitialAdjustmentTransaction(
    tx,
    "credit_card",
    creditCardId,
    opening,
    card.institution_id ?? null,
  );

  const ccRows = await tx.query<{
    readonly id: number;
    readonly transaction_id: number;
    readonly date: string;
    readonly amount_cents: number;
    readonly balance_cents: number | null;
    readonly sort_order: number;
  }>(
    `SELECT ct.id, ct.transaction_id, ct.date, ct.amount_cents, ct.balance_cents, t.sort_order
     FROM credit_card_transactions ct
     JOIN transactions t ON t.transaction_id = ct.transaction_id
     WHERE ct.credit_card_id = ?`,
    [creditCardId],
  );
  const adjRows = await tx.query<{
    readonly id: number;
    readonly transaction_id: number;
    readonly occurred_at: string;
    readonly amount_cents: number;
    readonly balance_cents: number;
    readonly sort_order: number;
  }>(
    `SELECT adj.id, adj.transaction_id, adj.occurred_at, adj.amount_cents, adj.balance_cents, t.sort_order
     FROM adjustment_transactions adj
     JOIN transactions t ON t.transaction_id = adj.transaction_id
     WHERE adj.account_type = 'credit_card' AND adj.account_id = ? AND adj.is_initial = 0`,
    [creditCardId],
  );

  const timeline = [
    ...ccRows.map((r) => ({
      kind: "cc" as const,
      id: Number(r.id),
      transactionId: Number(r.transaction_id),
      date: r.date.slice(0, 10),
      sortOrder: Number(r.sort_order ?? 0),
      amountCents: Number(r.amount_cents),
      balanceCents:
        r.balance_cents === null || r.balance_cents === undefined
          ? null
          : Number(r.balance_cents),
    })),
    ...adjRows.map((r) => ({
      kind: "adjustment" as const,
      id: Number(r.id),
      transactionId: Number(r.transaction_id),
      date: r.occurred_at.slice(0, 10),
      sortOrder: Number(r.sort_order ?? 0),
      amountCents: Number(r.amount_cents),
      balanceCents: Number(r.balance_cents),
    })),
  ].sort((a, b) => {
    const d = a.date.localeCompare(b.date);
    if (d !== 0) return d;
    const s = a.sortOrder - b.sortOrder;
    if (s !== 0) return s;
    return a.transactionId - b.transactionId;
  });

  const preserveExplicit = options?.preserveExplicitBalances === true;
  let running = opening;
  for (const item of timeline) {
    if (preserveExplicit && item.kind === "cc" && item.balanceCents !== null) {
      running = item.balanceCents;
      continue;
    }
    running += item.amountCents;
    if (item.kind === "cc") {
      await tx.execute(
        "UPDATE credit_card_transactions SET balance_cents = ? WHERE id = ?",
        [running, item.id],
      );
    } else {
      await tx.execute(
        "UPDATE adjustment_transactions SET balance_cents = ? WHERE id = ?",
        [running, item.id],
      );
    }
  }
};

interface SavedProjectionDbRow {
  readonly id: number;
  readonly user_id: number;
  readonly name: string;
  readonly horizon_years: number;
  readonly lookback_months: number;
  readonly inflation_percent: number;
  readonly quarterly_expense_cents: number;
  readonly income_sources_json: string;
  readonly one_offs_json: string;
  readonly created_at: string;
  readonly updated_at: string;
}

const mapSavedProjectionRow = (
  row: SavedProjectionDbRow,
): SavedProjectionRecord => {
  let incomeSources: ProjectionIncomeSourceConfig[] = [];
  let oneOffs: ProjectionOneOff[] = [];
  try {
    const parsed = JSON.parse(row.income_sources_json);
    if (Array.isArray(parsed)) incomeSources = parsed;
  } catch {
    incomeSources = [];
  }
  try {
    const parsed = JSON.parse(row.one_offs_json);
    if (Array.isArray(parsed)) oneOffs = parsed;
  } catch {
    oneOffs = [];
  }
  return {
    id: Number(row.id),
    userId: Number(row.user_id),
    name: row.name,
    horizonYears: normalizeHorizonYears(Number(row.horizon_years)),
    lookbackMonths: normalizeLookbackMonths(Number(row.lookback_months)),
    inflationPercent: Number(row.inflation_percent ?? 0),
    quarterlyExpenseCents: Number(row.quarterly_expense_cents ?? 0),
    incomeSources,
    oneOffs,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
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
    listInstitutions: () =>
      Effect.tryPromise({
        try: async () => {
          const rows = await db.query<InstitutionDbRow>(
            `SELECT
               i.id,
               i.name,
               i.login_url,
               i.created_at,
               i.updated_at,
               (SELECT COUNT(*) FROM accounts a WHERE a.institution_id = i.id) AS account_count,
               (SELECT COUNT(*) FROM credit_cards c WHERE c.institution_id = i.id) AS credit_card_count
             FROM institutions i
             ORDER BY i.name COLLATE NOCASE ASC`,
          );
          return rows.map(mapInstitutionSummaryRow);
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to load institutions",
            cause,
          }),
      }),

    getInstitutionById: (id) =>
      Effect.tryPromise({
        try: async () => {
          const row = await db.queryOne<InstitutionDbRow>(
            "SELECT id, name, login_url, created_at, updated_at FROM institutions WHERE id = ?",
            [id],
          );
          return row ? mapInstitutionRow(row) : null;
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to load institution #${id}`,
            cause,
          }),
      }),

    findOrCreateInstitutionByName: (name) =>
      Effect.tryPromise({
        try: async () => {
          const trimmed = name.trim();
          const existing = await db.queryOne<InstitutionDbRow>(
            "SELECT id, name, login_url, created_at, updated_at FROM institutions WHERE name = ? COLLATE NOCASE",
            [trimmed],
          );
          if (existing) return mapInstitutionRow(existing);
          const now = new Date().toISOString();
          const res = await db.execute(
            "INSERT INTO institutions (name, login_url, created_at, updated_at) VALUES (?, '', ?, ?)",
            [trimmed, now, now],
          );
          const created = await db.queryOne<InstitutionDbRow>(
            "SELECT id, name, login_url, created_at, updated_at FROM institutions WHERE id = ?",
            [res.lastInsertRowid],
          );
          if (!created) {
            throw new Error("Created institution could not be reloaded");
          }
          return mapInstitutionRow(created);
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to resolve institution "${name}"`,
            cause,
          }),
      }),

    createInstitution: (params) =>
      Effect.tryPromise({
        try: async () => {
          const now = new Date().toISOString();
          const res = await db.execute(
            `INSERT INTO institutions (name, login_url, created_at, updated_at)
             VALUES (?, ?, ?, ?)`,
            [params.name, params.loginUrl, now, now],
          );
          const created = await db.queryOne<InstitutionDbRow>(
            "SELECT id, name, login_url, created_at, updated_at FROM institutions WHERE id = ?",
            [res.lastInsertRowid],
          );
          if (!created) {
            throw new Error("Created institution could not be reloaded");
          }
          return mapInstitutionRow(created);
        },
        catch: (cause) =>
          isUniqueConstraintError(cause)
            ? classifyUniqueConflict(cause)
            : new FinanceRepositoryError({
                message: "Failed to create institution",
                cause,
              }),
      }),

    updateInstitution: (id, params) =>
      Effect.tryPromise({
        try: async () => {
          const now = new Date().toISOString();
          await db.withTransaction(async (tx) => {
            const res = await tx.execute(
              `UPDATE institutions
               SET name = ?, login_url = ?, updated_at = ?
               WHERE id = ?`,
              [params.name, params.loginUrl, now, id],
            );
            if (res.changes === 0) {
              throw new FinanceNotFoundError({
                message: `Institution #${id} not found.`,
              });
            }
            // Keep denormalized names synced for unique constraints & sorting
            await tx.execute(
              "UPDATE accounts SET institution_name = ?, updated_at = ? WHERE institution_id = ?",
              [params.name, now, id],
            );
            await tx.execute(
              "UPDATE credit_cards SET issuer = ?, updated_at = ? WHERE institution_id = ?",
              [params.name, now, id],
            );
          });
          const updated = await db.queryOne<InstitutionDbRow>(
            "SELECT id, name, login_url, created_at, updated_at FROM institutions WHERE id = ?",
            [id],
          );
          if (!updated) {
            throw new FinanceNotFoundError({
              message: `Institution #${id} not found.`,
            });
          }
          return mapInstitutionRow(updated);
        },
        catch: (cause) => {
          if (cause instanceof FinanceNotFoundError) return cause;
          if (isUniqueConstraintError(cause)) {
            return classifyUniqueConflict(cause);
          }
          return new FinanceRepositoryError({
            message: `Failed to update institution #${id}`,
            cause,
          });
        },
      }),

    deleteInstitution: (id) =>
      Effect.tryPromise({
        try: async () => {
          const acctRef = await db.queryOne<{ readonly n: number }>(
            "SELECT COUNT(*) AS n FROM accounts WHERE institution_id = ?",
            [id],
          );
          const ccRef = await db.queryOne<{ readonly n: number }>(
            "SELECT COUNT(*) AS n FROM credit_cards WHERE institution_id = ?",
            [id],
          );
          if (Number(acctRef?.n ?? 0) > 0 || Number(ccRef?.n ?? 0) > 0) {
            throw new FinanceConflictError({
              message:
                "Cannot delete this institution because one or more bank accounts or credit cards still reference it.",
            });
          }
          const res = await db.execute(
            "DELETE FROM institutions WHERE id = ?",
            [id],
          );
          return res.changes > 0;
        },
        catch: (cause) =>
          cause instanceof FinanceConflictError
            ? cause
            : isForeignKeyError(cause)
              ? new FinanceConflictError({
                  message:
                    "Cannot delete this institution because accounts or credit cards still reference it.",
                })
              : new FinanceRepositoryError({
                  message: `Failed to delete institution #${id}`,
                  cause,
                }),
      }),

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
              `INSERT INTO accounts (name, institution_id, institution_name, last_four, account_type, opening_balance_cents, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
              [
                params.name,
                params.institutionId,
                params.institutionName,
                params.lastFour,
                params.accountType,
                now,
                now,
              ],
            );
            await syncInitialAdjustmentTransaction(
              tx,
              "bank",
              res.lastInsertRowid,
              0,
              params.institutionId,
            );
            return res.lastInsertRowid;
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

    updateAccountOpeningBalance: (id, openingBalanceCents) =>
      Effect.tryPromise({
        try: async () => {
          const res = await db.execute(
            `UPDATE accounts
             SET opening_balance_cents = ?, updated_at = ?
             WHERE id = ?`,
            [openingBalanceCents, new Date().toISOString(), id],
          );
          if (res.changes === 0) {
            throw new FinanceNotFoundError({
              message: `Account #${id} not found.`,
            });
          }
          await recomputeBankAccountBalances(db, id);
          const updated = await getSummaryByIdRaw(id);
          if (!updated) {
            throw new FinanceNotFoundError({
              message: `Account #${id} not found.`,
            });
          }
          return updated;
        },
        catch: (cause) =>
          cause instanceof FinanceNotFoundError
            ? cause
            : new FinanceRepositoryError({
                message: `Failed to update opening balance for account #${id}`,
                cause,
              }),
      }),

    updateAccount: (id, params) =>
      Effect.tryPromise({
        try: async () => {
          const res = await db.execute(
            `UPDATE accounts
             SET name = ?, institution_id = ?, institution_name = ?, last_four = ?, account_type = ?, updated_at = ?
             WHERE id = ?`,
            [
              params.name,
              params.institutionId,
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
          await db.execute(
            `UPDATE transactions
             SET institution_id = ?
             WHERE transaction_id IN (SELECT transaction_id FROM bank_transactions WHERE account_id = ?)`,
            [params.institutionId, id],
          );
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
              "DELETE FROM account_sync_status WHERE account_type = 'bank' AND account_id = ?",
              [id],
            );
            await tx.execute(
              `DELETE FROM transactions
               WHERE transaction_id IN (SELECT transaction_id FROM bank_transactions WHERE account_id = ?)
                  OR transaction_id IN (SELECT transaction_id FROM adjustment_transactions WHERE account_type = 'bank' AND account_id = ?)`,
              [id, id],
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
               bt.id, bt.transaction_id, bt.account_id, bt.occurred_at, bt.amount_cents,
               bt.balance_cents, t.sort_order, bt.description, bt.notes, bt.expense_primary_category,
               bt.transaction_type, bt.is_credit_card_payment, t.datasource,
               t.institution_id, bt.import_id, bt.created_at
             FROM bank_transactions bt
             JOIN transactions t ON t.transaction_id = bt.transaction_id
             WHERE bt.account_id = ?
             ORDER BY bt.occurred_at DESC, t.sort_order DESC, bt.id DESC`,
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
               bt.id, bt.transaction_id, bt.account_id, bt.occurred_at, bt.amount_cents,
               bt.balance_cents, t.sort_order, bt.description, bt.notes, bt.expense_primary_category,
               bt.transaction_type, bt.is_credit_card_payment, t.datasource,
               t.institution_id, bt.import_id, bt.created_at
             FROM bank_transactions bt
             JOIN transactions t ON t.transaction_id = bt.transaction_id
             ORDER BY bt.occurred_at DESC, t.sort_order DESC, bt.id DESC`,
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
               ct.id, ct.credit_card_id, ct.transaction_id, ct.amount_cents,
               ct.balance_cents, t.sort_order, ct.expense_primary_category, ct.description, ct.date,
               ct.posted_date, t.datasource, t.institution_id, ct.import_id, ct.created_at
             FROM credit_card_transactions ct
             JOIN transactions t ON t.transaction_id = ct.transaction_id
             ORDER BY ct.date DESC, t.sort_order DESC, ct.id DESC`,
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
          const txnType: BankTransactionType =
            params.transactionType === "self-transfer"
              ? "self-transfer"
              : params.amountCents > 0
                ? "credit"
                : "payment";
          const rowId = await db.withTransaction(async (tx) => {
            const acctRow = await tx.queryOne<{
              readonly institution_id: number | null;
              readonly opening_balance_cents: number;
            }>(
              "SELECT institution_id, opening_balance_cents FROM accounts WHERE id = ?",
              [params.accountId],
            );
            const prevOldest = await tx.queryOne<{
              readonly oldest_at: string | null;
            }>(
              "SELECT MIN(occurred_at) AS oldest_at FROM bank_transactions WHERE account_id = ?",
              [params.accountId],
            );
            const commonRes = await tx.execute(
              "INSERT INTO transactions (datasource, institution_id) VALUES (?, ?)",
              ["manual-add", acctRow?.institution_id ?? null],
            );
            const res = await tx.execute(
              `INSERT INTO bank_transactions (
                 transaction_id, account_id, occurred_at, amount_cents,
                 description, notes, expense_primary_category, transaction_type,
                 import_id, created_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
              [
                commonRes.lastInsertRowid,
                params.accountId,
                params.occurredAt,
                params.amountCents,
                params.description,
                params.notes,
                category,
                txnType,
                now,
              ],
            );
            await adjustOpeningBalanceForHistoricalRecords(
              tx,
              "bank",
              params.accountId,
              prevOldest?.oldest_at ?? null,
              Number(acctRow?.opening_balance_cents ?? 0),
              [{ date: params.occurredAt, amountCents: params.amountCents }],
            );
            await recomputeBankAccountBalances(tx, params.accountId);
            return res.lastInsertRowid;
          });
          const row = await db.queryOne<TransactionRow>(
            `SELECT
               bt.id, bt.transaction_id, bt.account_id, bt.occurred_at, bt.amount_cents,
               bt.balance_cents, bt.description, bt.notes, bt.expense_primary_category,
               bt.transaction_type, bt.is_credit_card_payment, t.datasource,
               t.institution_id, bt.import_id, bt.created_at
             FROM bank_transactions bt
             JOIN transactions t ON t.transaction_id = bt.transaction_id
             WHERE bt.id = ?`,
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
            const acctRow = await tx.queryOne<{
              readonly institution_id: number | null;
              readonly opening_balance_cents: number;
            }>(
              "SELECT institution_id, opening_balance_cents FROM accounts WHERE id = ?",
              [accountId],
            );
            const prevOldest = await tx.queryOne<{
              readonly oldest_at: string | null;
            }>(
              "SELECT MIN(occurred_at) AS oldest_at FROM bank_transactions WHERE account_id = ?",
              [accountId],
            );
            const institutionId = acctRow?.institution_id ?? null;
            const datasource = importMeta
              ? `file:${importMeta.filename.trim() || "upload.csv"}`
              : "manual-add";
            let hasExplicitBalances = false;
            for (const item of items) {
              const commonRes = await tx.execute(
                "INSERT INTO transactions (datasource, institution_id, sort_order) VALUES (?, ?, ?)",
                [datasource, institutionId, item.sortOrder ?? 0],
              );
              const newTransactionId = commonRes.lastInsertRowid;
              const category =
                item.amountCents <= 0 ? item.expensePrimaryCategory : null;
              const txnType: BankTransactionType =
                item.transactionType === "self-transfer" ||
                item.selfTransferLink !== undefined
                  ? "self-transfer"
                  : item.amountCents > 0
                    ? "credit"
                    : "payment";
              const explicitBalance =
                item.balanceCents !== undefined && item.balanceCents !== null
                  ? item.balanceCents
                  : null;
              if (explicitBalance !== null) {
                hasExplicitBalances = true;
              }
              await tx.execute(
                `INSERT INTO bank_transactions (
                   transaction_id, account_id, occurred_at, amount_cents, balance_cents,
                   description, notes, expense_primary_category, transaction_type,
                   import_id, created_at
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                  newTransactionId,
                  accountId,
                  item.occurredAt,
                  item.amountCents,
                  explicitBalance,
                  item.description,
                  item.notes,
                  category,
                  txnType,
                  importMeta?.importId ?? null,
                  now,
                ],
              );

              if (item.selfTransferLink) {
                const { linkedTransactionId, direction, fromDescription } =
                  item.selfTransferLink;
                const fromId =
                  direction === "outgoing"
                    ? newTransactionId
                    : linkedTransactionId;
                const toId =
                  direction === "outgoing"
                    ? linkedTransactionId
                    : newTransactionId;
                await tx.execute(
                  `INSERT OR IGNORE INTO self_transfers (
                     from_transaction_id, to_transaction_id, description, created_at
                   ) VALUES (?, ?, ?, ?)`,
                  [fromId, toId, fromDescription, now],
                );
                // Tag both legs in bank_transactions as self-transfer
                await tx.execute(
                  `UPDATE bank_transactions
                   SET transaction_type = 'self-transfer'
                   WHERE transaction_id IN (?, ?)`,
                  [fromId, toId],
                );
              }
            }
            await adjustOpeningBalanceForHistoricalRecords(
              tx,
              "bank",
              accountId,
              prevOldest?.oldest_at ?? null,
              Number(acctRow?.opening_balance_cents ?? 0),
              items.map((it) => ({
                date: it.occurredAt,
                amountCents: it.amountCents,
              })),
            );
            await recomputeBankAccountBalances(tx, accountId, {
              preserveExplicitBalances: hasExplicitBalances,
            });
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
               description, notes, expense_primary_category, transaction_type,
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
               description, notes, expense_primary_category, transaction_type,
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

    updateBankTransactionType: (
      accountId,
      transactionRowId,
      transactionType,
    ) =>
      Effect.tryPromise({
        try: async () => {
          const existing = await db.queryOne<TransactionRow>(
            `SELECT
               id, transaction_id, account_id, occurred_at, amount_cents,
               description, notes, expense_primary_category, transaction_type,
               is_credit_card_payment, import_id, created_at
             FROM bank_transactions
             WHERE id = ? AND account_id = ?`,
            [transactionRowId, accountId],
          );
          if (!existing) return null;
          const enforced: BankTransactionType =
            transactionType === "self-transfer"
              ? "self-transfer"
              : Number(existing.amount_cents) > 0
                ? "credit"
                : "payment";
          await db.execute(
            `UPDATE bank_transactions
             SET transaction_type = ?
             WHERE id = ? AND account_id = ?`,
            [enforced, transactionRowId, accountId],
          );
          const updated = await db.queryOne<TransactionRow>(
            `SELECT
               id, transaction_id, account_id, occurred_at, amount_cents,
               description, notes, expense_primary_category, transaction_type,
               is_credit_card_payment, import_id, created_at
             FROM bank_transactions
             WHERE id = ? AND account_id = ?`,
            [transactionRowId, accountId],
          );
          return updated ? mapTransactionRow(updated) : null;
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to update transaction type for transaction #${transactionRowId}`,
            cause,
          }),
      }),

    listSelfTransfers: () =>
      Effect.tryPromise({
        try: async () => {
          const rows = await db.query<SelfTransferRow>(
            `SELECT id, from_transaction_id, to_transaction_id, description, created_at
             FROM self_transfers
             ORDER BY id DESC`,
          );
          return rows.map(mapSelfTransferRow);
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to load self transfers",
            cause,
          }),
      }),

    setSelfTransferLink: (params) =>
      Effect.tryPromise({
        try: async () => {
          const now = new Date().toISOString();
          await db.withTransaction(async (tx) => {
            await tx.execute(
              `DELETE FROM self_transfers
               WHERE from_transaction_id = ? OR to_transaction_id = ?
                  OR from_transaction_id = ? OR to_transaction_id = ?`,
              [
                params.fromTransactionId,
                params.fromTransactionId,
                params.toTransactionId,
                params.toTransactionId,
              ],
            );
            await tx.execute(
              `INSERT INTO self_transfers (
                 from_transaction_id, to_transaction_id, description, created_at
               ) VALUES (?, ?, ?, ?)`,
              [
                params.fromTransactionId,
                params.toTransactionId,
                params.description,
                now,
              ],
            );
            await tx.execute(
              `UPDATE bank_transactions
               SET transaction_type = 'self-transfer'
               WHERE transaction_id IN (?, ?)`,
              [params.fromTransactionId, params.toTransactionId],
            );
          });
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to link self-transfer transactions",
            cause,
          }),
      }),

    unlinkSelfTransferForTransaction: (transactionId) =>
      Effect.tryPromise({
        try: async () => {
          await db.execute(
            `DELETE FROM self_transfers
             WHERE from_transaction_id = ? OR to_transaction_id = ?`,
            [transactionId, transactionId],
          );
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to unlink self-transfer for transaction #${transactionId}`,
            cause,
          }),
      }),

    createAutoLinkStaging: (stagingId, rows) =>
      Effect.tryPromise({
        try: async () => {
          const now = new Date().toISOString();
          await db.withTransaction(async (tx) => {
            const cutoff = new Date(
              Date.now() - 24 * 60 * 60 * 1000,
            ).toISOString();
            await tx.execute(
              "DELETE FROM self_transfer_link_staging WHERE created_at < ?",
              [cutoff],
            );
            await tx.execute(
              "INSERT INTO self_transfer_link_staging (staging_id, created_at) VALUES (?, ?)",
              [stagingId, now],
            );
            for (const row of rows) {
              await tx.execute(
                `INSERT INTO self_transfer_link_staging_rows (
                   staging_id, from_transaction_id, to_transaction_id,
                   description, date_diff_days, vetoed
                 ) VALUES (?, ?, ?, ?, ?, 0)`,
                [
                  stagingId,
                  row.fromTransactionId,
                  row.toTransactionId,
                  row.description,
                  row.dateDiffDays,
                ],
              );
            }
          });
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to stage auto-link self-transfers",
            cause,
          }),
      }),

    getAutoLinkStagingRows: (stagingId) =>
      Effect.tryPromise({
        try: async () => {
          const header = await db.queryOne<{ readonly staging_id: string }>(
            "SELECT staging_id FROM self_transfer_link_staging WHERE staging_id = ?",
            [stagingId],
          );
          if (!header) return null;
          const rows = await db.query<{
            readonly id: number;
            readonly from_transaction_id: number;
            readonly to_transaction_id: number;
            readonly description: string;
            readonly date_diff_days: number;
            readonly vetoed: number;
          }>(
            `SELECT id, from_transaction_id, to_transaction_id, description, date_diff_days, vetoed
             FROM self_transfer_link_staging_rows
             WHERE staging_id = ?
             ORDER BY id ASC`,
            [stagingId],
          );
          return rows.map((r) => ({
            id: Number(r.id),
            fromTransactionId: Number(r.from_transaction_id),
            toTransactionId: Number(r.to_transaction_id),
            description: r.description ?? "",
            dateDiffDays: Number(r.date_diff_days ?? 0),
            vetoed: Number(r.vetoed) === 1,
          }));
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to load auto-link staging ${stagingId}`,
            cause,
          }),
      }),

    setAutoLinkRowVetoed: (stagingId, rowId, vetoed) =>
      Effect.tryPromise({
        try: async () => {
          const res = await db.execute(
            `UPDATE self_transfer_link_staging_rows
             SET vetoed = ?
             WHERE id = ? AND staging_id = ?`,
            [vetoed ? 1 : 0, rowId, stagingId],
          );
          return res.changes > 0;
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to update veto state for staged link #${rowId}`,
            cause,
          }),
      }),

    commitAutoLinkStaging: (stagingId) =>
      Effect.tryPromise({
        try: async () =>
          db.withTransaction(async (tx) => {
            const header = await tx.queryOne<{ readonly staging_id: string }>(
              "SELECT staging_id FROM self_transfer_link_staging WHERE staging_id = ?",
              [stagingId],
            );
            if (!header) return null;

            const rows = await tx.query<{
              readonly from_transaction_id: number;
              readonly to_transaction_id: number;
              readonly description: string;
              readonly vetoed: number;
            }>(
              `SELECT from_transaction_id, to_transaction_id, description, vetoed
               FROM self_transfer_link_staging_rows
               WHERE staging_id = ?
               ORDER BY id ASC`,
              [stagingId],
            );

            const now = new Date().toISOString();
            let linkedCount = 0;
            let vetoedCount = 0;

            for (const row of rows) {
              if (Number(row.vetoed) === 1) {
                vetoedCount += 1;
                continue;
              }
              const res = await tx.execute(
                `INSERT OR IGNORE INTO self_transfers (
                   from_transaction_id, to_transaction_id, description, created_at
                 ) VALUES (?, ?, ?, ?)`,
                [
                  row.from_transaction_id,
                  row.to_transaction_id,
                  row.description ?? "",
                  now,
                ],
              );
              await tx.execute(
                `UPDATE bank_transactions
                 SET transaction_type = 'self-transfer'
                 WHERE transaction_id IN (?, ?)`,
                [row.from_transaction_id, row.to_transaction_id],
              );
              if (res.changes > 0) {
                linkedCount += 1;
              }
            }

            await tx.execute(
              "DELETE FROM self_transfer_link_staging WHERE staging_id = ?",
              [stagingId],
            );

            return { linkedCount, vetoedCount };
          }),
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to commit auto-link staging ${stagingId}`,
            cause,
          }),
      }),

    deleteAutoLinkStaging: (stagingId) =>
      Effect.tryPromise({
        try: async () => {
          await db.execute(
            "DELETE FROM self_transfer_link_staging WHERE staging_id = ?",
            [stagingId],
          );
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to cancel auto-link staging ${stagingId}`,
            cause,
          }),
      }),

    listImportedFilenames: () =>
      Effect.tryPromise({
        try: async () => {
          const rows = await db.query<{
            readonly filename: string;
            readonly cnt: number;
          }>(
            `SELECT substr(datasource, 6) AS filename, COUNT(*) AS cnt
             FROM transactions
             WHERE datasource LIKE 'file:%'
               AND length(trim(substr(datasource, 6))) > 0
             GROUP BY substr(datasource, 6)
             ORDER BY filename COLLATE NOCASE ASC`,
          );
          return rows.map((r) => ({
            filename: r.filename,
            count: Number(r.cnt),
          }));
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to list imported filenames",
            cause,
          }),
      }),

    deleteTransactionsByFilename: (filename) =>
      Effect.tryPromise({
        try: async () =>
          db.withTransaction(async (tx) => {
            const trimmed = filename.trim();
            const datasource = `file:${trimmed}`;
            const affectedAccounts = await tx.query<{ readonly account_id: number }>(
              `SELECT DISTINCT bt.account_id
               FROM bank_transactions bt
               JOIN transactions t ON t.transaction_id = bt.transaction_id
               WHERE t.datasource = ?`,
              [datasource],
            );
            const affectedCards = await tx.query<{ readonly credit_card_id: number }>(
              `SELECT DISTINCT ct.credit_card_id
               FROM credit_card_transactions ct
               JOIN transactions t ON t.transaction_id = ct.transaction_id
               WHERE t.datasource = ?`,
              [datasource],
            );
            const res = await tx.execute(
              "DELETE FROM transactions WHERE datasource = ?",
              [datasource],
            );

            for (const a of affectedAccounts) {
              await recomputeBankAccountBalances(tx, Number(a.account_id));
            }
            for (const c of affectedCards) {
              await recomputeCreditCardBalances(tx, Number(c.credit_card_id));
            }

            // Clean up now-empty import audit rows for that filename
            await tx.execute(
              `DELETE FROM transaction_imports
               WHERE filename = ?
                 AND import_id NOT IN (SELECT DISTINCT import_id FROM bank_transactions WHERE import_id IS NOT NULL)`,
              [trimmed],
            );
            await tx.execute(
              `DELETE FROM credit_card_imports
               WHERE filename = ?
                 AND import_id NOT IN (SELECT DISTINCT import_id FROM credit_card_transactions WHERE import_id IS NOT NULL)`,
              [trimmed],
            );

            return { deletedCount: res.changes };
          }),
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to delete transactions for file "${filename}"`,
            cause,
          }),
      }),

    bulkUpdateExpenseCategory: (transactionIds, expensePrimaryCategory) =>
      Effect.tryPromise({
        try: async () => {
          const uniqueIds = Array.from(
            new Set(transactionIds.filter((n) => Number.isInteger(n) && n > 0)),
          );
          if (uniqueIds.length === 0) {
            return { updatedCount: 0 };
          }
          const placeholders = uniqueIds.map(() => "?").join(", ");
          return db.withTransaction(async (tx) => {
            const bankRes = await tx.execute(
              `UPDATE bank_transactions
               SET expense_primary_category = ?
               WHERE transaction_id IN (${placeholders}) AND amount_cents <= 0`,
              [expensePrimaryCategory, ...uniqueIds],
            );
            const ccRes = await tx.execute(
              `UPDATE credit_card_transactions
               SET expense_primary_category = ?
               WHERE transaction_id IN (${placeholders}) AND amount_cents > 0`,
              [expensePrimaryCategory, ...uniqueIds],
            );
            return { updatedCount: bankRes.changes + ccRes.changes };
          });
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to bulk update expense categories",
            cause,
          }),
      }),

    upsertAccountSyncTimestamp: (accountType, accountId, syncTimestamp) =>
      Effect.tryPromise({
        try: async () => {
          await db.execute(
            `INSERT INTO account_sync_status (account_type, account_id, sync_timestamp)
             VALUES (?, ?, ?)
             ON CONFLICT(account_type, account_id) DO UPDATE SET
               sync_timestamp = excluded.sync_timestamp`,
            [accountType, accountId, syncTimestamp],
          );
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to update sync timestamp for ${accountType} #${accountId}`,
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
            await recomputeBankAccountBalances(tx, accountId);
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
                 staging_id, account_id, filename, seed_opening_balance, is_current,
                 skipped_pending_count, skipped_other_status_count,
                 expected_balance_cents, expected_balance_at, created_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                staging.stagingId,
                staging.accountId,
                staging.filename,
                staging.seedOpeningBalance ? 1 : 0,
                staging.isCurrent ? 1 : 0,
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
                   transaction_type, current_balance_cents,
                   is_suspected_duplicate, is_suspected_self_transfer,
                   linked_transaction_id, decision
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                  staging.stagingId,
                  row.rowOrder,
                  row.csvRowNumber,
                  row.occurredAt,
                  row.amountCents,
                  row.description,
                  row.notes,
                  row.expensePrimaryCategory,
                  row.transactionType,
                  row.currentBalanceCents,
                  row.isSuspectedDuplicate ? 1 : 0,
                  row.isSuspectedSelfTransfer ? 1 : 0,
                  row.linkedTransactionId,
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
               staging_id, account_id, filename, seed_opening_balance, is_current,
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
               transaction_type, current_balance_cents,
               is_suspected_duplicate, is_suspected_self_transfer,
               linked_transaction_id, decision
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

    updateStagedRowSelfTransfer: (
      stagingId,
      rowId,
      transactionType,
      linkedTransactionId,
    ) =>
      Effect.tryPromise({
        try: async () => {
          const res = await db.execute(
            `UPDATE csv_import_staging_rows
             SET transaction_type = ?, linked_transaction_id = ?
             WHERE id = ? AND staging_id = ?`,
            [transactionType, linkedTransactionId, rowId, stagingId],
          );
          return res.changes > 0;
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to update self-transfer settings for staged row #${rowId}`,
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
            if (res.changes > 0) {
              await recomputeBankAccountBalances(tx, accountId);
            }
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
          const cardId = await db.withTransaction(async (tx) => {
            const res = await tx.execute(
              `INSERT INTO credit_cards (name, institution_id, issuer, last_four_digits, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?)`,
              [
                params.name,
                params.institutionId,
                params.issuer,
                params.lastFourDigits,
                now,
                now,
              ],
            );
            await syncInitialAdjustmentTransaction(
              tx,
              "credit_card",
              res.lastInsertRowid,
              0,
              params.institutionId,
            );
            return res.lastInsertRowid;
          });
          const created = await getCreditCardSummaryByIdRaw(cardId);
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
             SET name = ?, institution_id = ?, issuer = ?, last_four_digits = ?, updated_at = ?
             WHERE id = ?`,
            [
              params.name,
              params.institutionId,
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
          await db.execute(
            `UPDATE transactions
             SET institution_id = ?
             WHERE transaction_id IN (SELECT transaction_id FROM credit_card_transactions WHERE credit_card_id = ?)`,
            [params.institutionId, id],
          );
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

    updateCreditCardOpeningBalance: (id, openingBalanceCents) =>
      Effect.tryPromise({
        try: async () => {
          const res = await db.execute(
            `UPDATE credit_cards
             SET opening_balance_cents = ?, updated_at = ?
             WHERE id = ?`,
            [openingBalanceCents, new Date().toISOString(), id],
          );
          if (res.changes === 0) {
            throw new FinanceNotFoundError({
              message: `Credit card #${id} not found.`,
            });
          }
          await recomputeCreditCardBalances(db, id);
          const updated = await getCreditCardSummaryByIdRaw(id);
          if (!updated) {
            throw new FinanceNotFoundError({
              message: `Credit card #${id} not found.`,
            });
          }
          return updated;
        },
        catch: (cause) =>
          cause instanceof FinanceNotFoundError
            ? cause
            : new FinanceRepositoryError({
                message: `Failed to update opening balance for credit card #${id}`,
                cause,
              }),
      }),

    deleteCreditCard: (id) =>
      Effect.tryPromise({
        try: async () =>
          db.withTransaction(async (tx) => {
            await tx.execute(
              "DELETE FROM account_sync_status WHERE account_type = 'credit_card' AND account_id = ?",
              [id],
            );
            await tx.execute(
              `DELETE FROM transactions
               WHERE transaction_id IN (SELECT transaction_id FROM credit_card_transactions WHERE credit_card_id = ?)
                  OR transaction_id IN (SELECT transaction_id FROM adjustment_transactions WHERE account_type = 'credit_card' AND account_id = ?)`,
              [id, id],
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
               ct.id, ct.credit_card_id, ct.transaction_id, ct.amount_cents,
               ct.balance_cents, t.sort_order, ct.expense_primary_category, ct.description, ct.date,
               ct.posted_date, t.datasource, t.institution_id, ct.import_id, ct.created_at
             FROM credit_card_transactions ct
             JOIN transactions t ON t.transaction_id = ct.transaction_id
             WHERE ct.credit_card_id = ?
             ORDER BY ct.date DESC, t.sort_order DESC, ct.id DESC`,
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
            const cardRow = await tx.queryOne<{
              readonly institution_id: number | null;
              readonly opening_balance_cents: number;
            }>(
              "SELECT institution_id, opening_balance_cents FROM credit_cards WHERE id = ?",
              [params.creditCardId],
            );
            const prevOldest = await tx.queryOne<{
              readonly oldest_at: string | null;
            }>(
              "SELECT MIN(date) AS oldest_at FROM credit_card_transactions WHERE credit_card_id = ?",
              [params.creditCardId],
            );
            const commonRes = await tx.execute(
              "INSERT INTO transactions (datasource, institution_id) VALUES (?, ?)",
              ["manual-add", cardRow?.institution_id ?? null],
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
            await adjustOpeningBalanceForHistoricalRecords(
              tx,
              "credit_card",
              params.creditCardId,
              prevOldest?.oldest_at ?? null,
              Number(cardRow?.opening_balance_cents ?? 0),
              [{ date: params.date, amountCents: params.amountCents }],
            );
            await recomputeCreditCardBalances(tx, params.creditCardId);
            return res.lastInsertRowid;
          });
          const row = await db.queryOne<CreditCardTransactionRow>(
            `SELECT
               ct.id, ct.credit_card_id, ct.transaction_id, ct.amount_cents,
               ct.balance_cents, ct.expense_primary_category, ct.description, ct.date,
               ct.posted_date, t.datasource, t.institution_id, ct.import_id, ct.created_at
             FROM credit_card_transactions ct
             JOIN transactions t ON t.transaction_id = ct.transaction_id
             WHERE ct.id = ?`,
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
            const cardRow = await tx.queryOne<{
              readonly institution_id: number | null;
              readonly opening_balance_cents: number;
            }>(
              "SELECT institution_id, opening_balance_cents FROM credit_cards WHERE id = ?",
              [creditCardId],
            );
            const prevOldest = await tx.queryOne<{
              readonly oldest_at: string | null;
            }>(
              "SELECT MIN(date) AS oldest_at FROM credit_card_transactions WHERE credit_card_id = ?",
              [creditCardId],
            );
            const institutionId = cardRow?.institution_id ?? null;
            const datasource = importMeta
              ? `file:${importMeta.filename.trim() || "credit-card.csv"}`
              : "manual-add";
            for (const item of items) {
              const commonRes = await tx.execute(
                "INSERT INTO transactions (datasource, institution_id) VALUES (?, ?)",
                [datasource, institutionId],
              );
              const newTransactionId = commonRes.lastInsertRowid;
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
                  newTransactionId,
                  item.amountCents,
                  category,
                  item.description,
                  item.date,
                  item.postedDate,
                  importMeta?.importId ?? null,
                  now,
                ],
              );

              if (item.linkedFromBankTransaction) {
                const { fromTransactionId, fromDescription } =
                  item.linkedFromBankTransaction;
                await tx.execute(
                  `INSERT OR IGNORE INTO self_transfers (
                     from_transaction_id, to_transaction_id, description, created_at
                   ) VALUES (?, ?, ?, ?)`,
                  [fromTransactionId, newTransactionId, fromDescription, now],
                );
                await tx.execute(
                  `UPDATE bank_transactions
                   SET transaction_type = 'self-transfer'
                   WHERE transaction_id = ? AND amount_cents <= 0`,
                  [fromTransactionId],
                );
              }
            }
            await adjustOpeningBalanceForHistoricalRecords(
              tx,
              "credit_card",
              creditCardId,
              prevOldest?.oldest_at ?? null,
              Number(cardRow?.opening_balance_cents ?? 0),
              items.map((it) => ({
                date: it.date,
                amountCents: it.amountCents,
              })),
            );
            await recomputeCreditCardBalances(tx, creditCardId);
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
            if (res.changes > 0) {
              await recomputeCreditCardBalances(tx, creditCardId);
            }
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
            await recomputeCreditCardBalances(tx, creditCardId);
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
                 staging_id, credit_card_id, filename, is_current, expected_balance_cents, created_at
               ) VALUES (?, ?, ?, ?, ?, ?)`,
              [
                staging.stagingId,
                staging.creditCardId,
                staging.filename,
                staging.isCurrent ? 1 : 0,
                staging.expectedBalanceCents,
                staging.createdAt,
              ],
            );

            for (const row of rows) {
              await tx.execute(
                `INSERT INTO credit_card_csv_staging_rows (
                   staging_id, row_order, csv_row_number, date, posted_date,
                   card_no, amount_cents, description, expense_primary_category,
                   is_suspected_duplicate, is_suspected_self_transfer,
                   linked_transaction_id, decision
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
                  row.isSuspectedSelfTransfer ? 1 : 0,
                  row.linkedTransactionId,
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
               staging_id, credit_card_id, filename, is_current, expected_balance_cents, created_at
             FROM credit_card_csv_staging
             WHERE staging_id = ? AND credit_card_id = ?`,
            [stagingId, creditCardId],
          );
          if (!stagingRow) return null;

          const rowRecords = await db.query<StagedCreditCardImportRowDbRow>(
            `SELECT
               id, staging_id, row_order, csv_row_number, date, posted_date,
               card_no, amount_cents, description, expense_primary_category,
               is_suspected_duplicate, is_suspected_self_transfer,
               linked_transaction_id, decision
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

    updateStagedCreditCardRowSelfTransfer: (
      stagingId,
      rowId,
      linkedTransactionId,
    ) =>
      Effect.tryPromise({
        try: async () => {
          const res = await db.execute(
            `UPDATE credit_card_csv_staging_rows
             SET linked_transaction_id = ?
             WHERE id = ? AND staging_id = ?`,
            [linkedTransactionId, rowId, stagingId],
          );
          return res.changes > 0;
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to update self-transfer link for staged credit card row #${rowId}`,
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

    listAdjustmentTransactionsForAccount: (accountType, accountId) =>
      Effect.tryPromise({
        try: async () => {
          const rows = await db.query<AdjustmentTransactionRow>(
            `SELECT
               adj.id, adj.transaction_id, adj.account_type, adj.account_id,
               adj.occurred_at, adj.is_initial, adj.description,
               adj.amount_cents, adj.balance_cents, t.sort_order, t.datasource,
               t.institution_id, adj.created_at, adj.updated_at
             FROM adjustment_transactions adj
             JOIN transactions t ON t.transaction_id = adj.transaction_id
             WHERE adj.account_type = ? AND adj.account_id = ?
             ORDER BY adj.is_initial ASC, adj.occurred_at DESC, t.sort_order DESC, adj.id DESC`,
            [accountType, accountId],
          );
          return rows.map(mapAdjustmentTransactionRow);
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to load adjustment transactions for ${accountType} #${accountId}`,
            cause,
          }),
      }),

    listAllAdjustmentTransactions: () =>
      Effect.tryPromise({
        try: async () => {
          const rows = await db.query<AdjustmentTransactionRow>(
            `SELECT
               adj.id, adj.transaction_id, adj.account_type, adj.account_id,
               adj.occurred_at, adj.is_initial, adj.description,
               adj.amount_cents, adj.balance_cents, t.sort_order, t.datasource,
               t.institution_id, adj.created_at, adj.updated_at
             FROM adjustment_transactions adj
             JOIN transactions t ON t.transaction_id = adj.transaction_id
             ORDER BY adj.occurred_at DESC, t.sort_order DESC, adj.id DESC`,
          );
          return rows.map(mapAdjustmentTransactionRow);
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to load all adjustment transactions",
            cause,
          }),
      }),

    createAdjustmentTransaction: (params) =>
      Effect.tryPromise({
        try: async () => {
          const now = new Date().toISOString();
          const rowId = await db.withTransaction(async (tx) => {
            const meta =
              params.accountType === "bank"
                ? await tx.queryOne<{ readonly institution_id: number | null }>(
                    "SELECT institution_id FROM accounts WHERE id = ?",
                    [params.accountId],
                  )
                : await tx.queryOne<{ readonly institution_id: number | null }>(
                    "SELECT institution_id FROM credit_cards WHERE id = ?",
                    [params.accountId],
                  );
            if (!meta) {
              throw new FinanceNotFoundError({
                message:
                  params.accountType === "bank"
                    ? `Account #${params.accountId} not found.`
                    : `Credit card #${params.accountId} not found.`,
              });
            }
            const commonRes = await tx.execute(
              "INSERT INTO transactions (datasource, institution_id) VALUES ('manual-adjustment', ?)",
              [meta.institution_id ?? null],
            );
            const res = await tx.execute(
              `INSERT INTO adjustment_transactions (
                 transaction_id, account_type, account_id, occurred_at,
                 is_initial, description, amount_cents, balance_cents,
                 created_at, updated_at
               ) VALUES (?, ?, ?, ?, 0, ?, ?, 0, ?, ?)`,
              [
                commonRes.lastInsertRowid,
                params.accountType,
                params.accountId,
                params.occurredAt,
                params.description,
                params.amountCents,
                now,
                now,
              ],
            );
            if (params.accountType === "bank") {
              await recomputeBankAccountBalances(tx, params.accountId);
            } else {
              await recomputeCreditCardBalances(tx, params.accountId);
            }
            return res.lastInsertRowid;
          });
          const row = await db.queryOne<AdjustmentTransactionRow>(
            `SELECT
               adj.id, adj.transaction_id, adj.account_type, adj.account_id,
               adj.occurred_at, adj.is_initial, adj.description,
               adj.amount_cents, adj.balance_cents, t.datasource,
               t.institution_id, adj.created_at, adj.updated_at
             FROM adjustment_transactions adj
             JOIN transactions t ON t.transaction_id = adj.transaction_id
             WHERE adj.id = ?`,
            [rowId],
          );
          if (!row) {
            throw new Error("Created adjustment transaction could not be reloaded");
          }
          return mapAdjustmentTransactionRow(row);
        },
        catch: (cause) =>
          cause instanceof FinanceNotFoundError
            ? cause
            : new FinanceRepositoryError({
                message: "Failed to create adjustment transaction",
                cause,
              }),
      }),

    deleteAdjustmentTransaction: (id, accountType, accountId) =>
      Effect.tryPromise({
        try: async () =>
          db.withTransaction(async (tx) => {
            const row = await tx.queryOne<{
              readonly transaction_id: number;
              readonly is_initial: number;
            }>(
              `SELECT transaction_id, is_initial
               FROM adjustment_transactions
               WHERE id = ? AND account_type = ? AND account_id = ?`,
              [id, accountType, accountId],
            );
            if (!row || Number(row.is_initial) === 1) return false;
            const res = await tx.execute(
              "DELETE FROM transactions WHERE transaction_id = ?",
              [row.transaction_id],
            );
            if (res.changes > 0) {
              if (accountType === "bank") {
                await recomputeBankAccountBalances(tx, accountId);
              } else {
                await recomputeCreditCardBalances(tx, accountId);
              }
            }
            return res.changes > 0;
          }),
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to delete adjustment transaction #${id}`,
            cause,
          }),
      }),

    insertCorrectiveTransaction: (params) =>
      Effect.tryPromise({
        try: async () => {
          const now = new Date().toISOString();
          const targetAccountType =
            params.kind === "adjustment" ? params.accountType : params.kind;
          const targetAccountId = params.accountId;
          const ymd = params.date.slice(0, 10);

          const newTransactionId = await db.withTransaction(async (tx) => {
            const meta =
              targetAccountType === "bank"
                ? await tx.queryOne<{
                    readonly institution_id: number | null;
                    readonly opening_balance_cents: number;
                  }>(
                    "SELECT institution_id, opening_balance_cents FROM accounts WHERE id = ?",
                    [targetAccountId],
                  )
                : await tx.queryOne<{
                    readonly institution_id: number | null;
                    readonly opening_balance_cents: number;
                  }>(
                    "SELECT institution_id, opening_balance_cents FROM credit_cards WHERE id = ?",
                    [targetAccountId],
                  );
            if (!meta) {
              throw new FinanceNotFoundError({
                message:
                  targetAccountType === "bank"
                    ? `Account #${targetAccountId} not found.`
                    : `Credit card #${targetAccountId} not found.`,
              });
            }

            // Load existing timeline for the target account to compute sort_order & balance_cents
            const existingRegular =
              targetAccountType === "bank"
                ? await tx.query<{
                    readonly transaction_id: number;
                    readonly date: string;
                    readonly sort_order: number;
                    readonly amount_cents: number;
                    readonly balance_cents: number | null;
                  }>(
                    `SELECT bt.transaction_id, substr(bt.occurred_at, 1, 10) AS date, t.sort_order, bt.amount_cents, bt.balance_cents
                     FROM bank_transactions bt
                     JOIN transactions t ON t.transaction_id = bt.transaction_id
                     WHERE bt.account_id = ?`,
                    [targetAccountId],
                  )
                : await tx.query<{
                    readonly transaction_id: number;
                    readonly date: string;
                    readonly sort_order: number;
                    readonly amount_cents: number;
                    readonly balance_cents: number | null;
                  }>(
                    `SELECT ct.transaction_id, substr(ct.date, 1, 10) AS date, t.sort_order, ct.amount_cents, ct.balance_cents
                     FROM credit_card_transactions ct
                     JOIN transactions t ON t.transaction_id = ct.transaction_id
                     WHERE ct.credit_card_id = ?`,
                    [targetAccountId],
                  );
            const existingAdjs = await tx.query<{
              readonly transaction_id: number;
              readonly date: string;
              readonly is_initial: number;
              readonly sort_order: number;
              readonly amount_cents: number;
              readonly balance_cents: number;
            }>(
              `SELECT adj.transaction_id, substr(adj.occurred_at, 1, 10) AS date, adj.is_initial, t.sort_order, adj.amount_cents, adj.balance_cents
               FROM adjustment_transactions adj
               JOIN transactions t ON t.transaction_id = adj.transaction_id
               WHERE adj.account_type = ? AND adj.account_id = ?`,
              [targetAccountType, targetAccountId],
            );

            const allEntries = [
              ...existingAdjs.map((r) => ({
                transactionId: Number(r.transaction_id),
                date: r.date,
                isInitial: Number(r.is_initial) === 1,
                sortOrder: Number(r.sort_order ?? 0),
                amountCents: Number(r.amount_cents),
                balanceCents: Number(r.balance_cents),
              })),
              ...existingRegular.map((r) => ({
                transactionId: Number(r.transaction_id),
                date: r.date,
                isInitial: false,
                sortOrder: Number(r.sort_order ?? 0),
                amountCents: Number(r.amount_cents),
                balanceCents:
                  r.balance_cents === null || r.balance_cents === undefined
                    ? null
                    : Number(r.balance_cents),
              })),
            ].sort((a, b) => {
              if (a.isInitial !== b.isInitial) return a.isInitial ? -1 : 1;
              const d = a.date.localeCompare(b.date);
              if (d !== 0) return d;
              const s = a.sortOrder - b.sortOrder;
              if (s !== 0) return s;
              return a.transactionId - b.transactionId;
            });

            // Programmatically determine placement on `ymd`:
            // 1. If a gap exists within `ymd`, place strictly inside the gap (after prev, before next).
            // 2. If a gap spans two dates:
            //    - if `ymd` is on the earlier side of the gap (`prev.date === ymd`), place LAST on `ymd`.
            //    - if `ymd` is on the later side of the gap (`next.date === ymd`), place FIRST on `ymd`.
            //    - if `ymd` is strictly between `prev.date` and `next.date`, place as the entry on `ymd`.
            const sameDateIds = allEntries
              .filter((e) => !e.isInitial && e.date === ymd)
              .map((e) => e.transactionId);

            type Entry = (typeof allEntries)[number];
            const findExplicitPair = (): { prev: Entry; next: Entry } | null => {
              if (
                params.afterTransactionId === null &&
                params.beforeTransactionId === null
              ) {
                return null;
              }
              const prev =
                params.afterTransactionId !== null
                  ? allEntries.find(
                      (e) => e.transactionId === params.afterTransactionId,
                    )
                  : undefined;
              const next =
                params.beforeTransactionId !== null
                  ? allEntries.find(
                      (e) => e.transactionId === params.beforeTransactionId,
                    )
                  : undefined;
              if (prev && next) {
                const touchesYmd =
                  (!prev.isInitial && prev.date === ymd) ||
                  next.date === ymd ||
                  (prev.date < ymd && ymd < next.date);
                if (touchesYmd) return { prev, next };
              }
              return null;
            };

            const findDetectedGapForDate = (): { prev: Entry; next: Entry } | null => {
              const gaps: Array<{ prev: Entry; next: Entry }> = [];
              for (let i = 1; i < allEntries.length; i += 1) {
                const prev = allEntries[i - 1]!;
                const next = allEntries[i]!;
                if (prev.balanceCents === null || next.balanceCents === null) {
                  continue;
                }
                if (next.balanceCents !== prev.balanceCents + next.amountCents) {
                  gaps.push({ prev, next });
                }
              }
              // Priority 1: gap strictly within `ymd`
              const sameDateGap = gaps.find(
                (g) => !g.prev.isInitial && g.prev.date === ymd && g.next.date === ymd,
              );
              if (sameDateGap) return sameDateGap;
              // Priority 2: cross-date gap where `ymd` is on the earlier side (gap falls after `ymd`)
              const afterGap = gaps.find(
                (g) => !g.prev.isInitial && g.prev.date === ymd && g.next.date > ymd,
              );
              if (afterGap) return afterGap;
              // Priority 3: cross-date gap where `ymd` is on the later side (gap falls before `ymd`)
              const beforeGap = gaps.find(
                (g) => (g.prev.isInitial || g.prev.date < ymd) && g.next.date === ymd,
              );
              if (beforeGap) return beforeGap;
              // Priority 4: cross-date gap spanning strictly across `ymd`
              const spanningGap = gaps.find(
                (g) => (g.prev.isInitial || g.prev.date < ymd) && ymd < g.next.date,
              );
              return spanningGap ?? null;
            };

            const targetGap = findExplicitPair() ?? findDetectedGapForDate();

            let insertIdx = sameDateIds.length;
            let prevBalanceCents = Number(meta.opening_balance_cents ?? 0);

            if (targetGap) {
              if (targetGap.prev.balanceCents !== null) {
                prevBalanceCents = targetGap.prev.balanceCents;
              }
              const prevOnYmd =
                !targetGap.prev.isInitial && targetGap.prev.date === ymd;
              const nextOnYmd = targetGap.next.date === ymd;

              if (prevOnYmd && nextOnYmd) {
                // Gap within `ymd`: place strictly inside the gap
                const afterIdx = sameDateIds.indexOf(
                  targetGap.prev.transactionId,
                );
                insertIdx =
                  afterIdx !== -1 ? afterIdx + 1 : sameDateIds.length;
              } else if (prevOnYmd) {
                // Gap falls AFTER `ymd`: place LAST on `ymd`
                insertIdx = sameDateIds.length;
              } else if (nextOnYmd) {
                // Gap falls BEFORE `ymd`: place FIRST on `ymd`
                insertIdx = 0;
              } else {
                // `ymd` is strictly between prev.date and next.date
                insertIdx = sameDateIds.length;
              }
            } else {
              for (const e of allEntries) {
                if (e.date <= ymd && e.balanceCents !== null) {
                  prevBalanceCents = e.balanceCents;
                }
              }
            }

            const newBalanceCents = prevBalanceCents + params.amountCents;
            const datasource =
              params.kind === "adjustment" ? "repair-adjustment" : "manual-add";
            const commonRes = await tx.execute(
              "INSERT INTO transactions (datasource, institution_id, sort_order) VALUES (?, ?, 0)",
              [datasource, meta.institution_id ?? null],
            );
            const txnId = commonRes.lastInsertRowid;

            if (params.kind === "adjustment") {
              await tx.execute(
                `INSERT INTO adjustment_transactions (
                   transaction_id, account_type, account_id, occurred_at,
                   is_initial, description, amount_cents, balance_cents,
                   created_at, updated_at
                 ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
                [
                  txnId,
                  targetAccountType,
                  targetAccountId,
                  ymd,
                  params.description,
                  params.amountCents,
                  newBalanceCents,
                  now,
                  now,
                ],
              );
            } else if (params.kind === "bank") {
              const category =
                params.amountCents <= 0 ? params.expensePrimaryCategory : null;
              const txnType: BankTransactionType =
                params.amountCents > 0 ? "credit" : "payment";
              await tx.execute(
                `INSERT INTO bank_transactions (
                   transaction_id, account_id, occurred_at, amount_cents, balance_cents,
                   description, notes, expense_primary_category, transaction_type,
                   import_id, created_at
                 ) VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, NULL, ?)`,
                [
                  txnId,
                  targetAccountId,
                  ymd,
                  params.amountCents,
                  newBalanceCents,
                  params.description,
                  category,
                  txnType,
                  now,
                ],
              );
            } else {
              const category =
                params.amountCents > 0 ? params.expensePrimaryCategory : null;
              await tx.execute(
                `INSERT INTO credit_card_transactions (
                   credit_card_id, transaction_id, amount_cents, balance_cents,
                   expense_primary_category, description, date, posted_date,
                   import_id, created_at
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
                [
                  targetAccountId,
                  txnId,
                  params.amountCents,
                  newBalanceCents,
                  category,
                  params.description,
                  ymd,
                  ymd,
                  now,
                ],
              );
            }

            // Re-index sort_order for all non-initial transactions on this account & date
            // using the programmatically determined insertIdx.
            sameDateIds.splice(insertIdx, 0, txnId);

            for (let i = 0; i < sameDateIds.length; i += 1) {
              await tx.execute(
                "UPDATE transactions SET sort_order = ? WHERE transaction_id = ?",
                [(i + 1) * 1000, sameDateIds[i]!],
              );
            }

            // Keep initial adjustment date synced if this is now the oldest transaction
            await syncInitialAdjustmentTransaction(
              tx,
              targetAccountType,
              targetAccountId,
              Number(meta.opening_balance_cents ?? 0),
              meta.institution_id ?? null,
            );

            return txnId;
          });

          return { transactionId: newTransactionId };
        },
        catch: (cause) =>
          cause instanceof FinanceNotFoundError
            ? cause
            : new FinanceRepositoryError({
                message: "Failed to insert corrective transaction",
                cause,
              }),
      }),

    swapTransactionSortOrder: (params) =>
      Effect.tryPromise({
        try: async () =>
          db.withTransaction(async (tx) => {
            const regular =
              params.accountType === "bank"
                ? await tx.query<{
                    readonly transaction_id: number;
                    readonly date: string;
                    readonly sort_order: number;
                  }>(
                    `SELECT bt.transaction_id, substr(bt.occurred_at, 1, 10) AS date, t.sort_order
                     FROM bank_transactions bt
                     JOIN transactions t ON t.transaction_id = bt.transaction_id
                     WHERE bt.account_id = ?`,
                    [params.accountId],
                  )
                : await tx.query<{
                    readonly transaction_id: number;
                    readonly date: string;
                    readonly sort_order: number;
                  }>(
                    `SELECT ct.transaction_id, substr(ct.date, 1, 10) AS date, t.sort_order
                     FROM credit_card_transactions ct
                     JOIN transactions t ON t.transaction_id = ct.transaction_id
                     WHERE ct.credit_card_id = ?`,
                    [params.accountId],
                  );
            const adjs = await tx.query<{
              readonly transaction_id: number;
              readonly date: string;
              readonly sort_order: number;
            }>(
              `SELECT adj.transaction_id, substr(adj.occurred_at, 1, 10) AS date, t.sort_order
               FROM adjustment_transactions adj
               JOIN transactions t ON t.transaction_id = adj.transaction_id
               WHERE adj.account_type = ? AND adj.account_id = ? AND adj.is_initial = 0`,
              [params.accountType, params.accountId],
            );

            const all = [...regular, ...adjs].map((r) => ({
              transactionId: Number(r.transaction_id),
              date: r.date,
              sortOrder: Number(r.sort_order ?? 0),
            }));
            const first = all.find(
              (r) => r.transactionId === params.firstTransactionId,
            );
            const second = all.find(
              (r) => r.transactionId === params.secondTransactionId,
            );
            if (!first || !second || first.date !== second.date) return false;

            const sameDate = all
              .filter((r) => r.date === first.date)
              .sort((a, b) => {
                const s = a.sortOrder - b.sortOrder;
                if (s !== 0) return s;
                return a.transactionId - b.transactionId;
              })
              .map((r) => r.transactionId);

            const idxA = sameDate.indexOf(params.firstTransactionId);
            const idxB = sameDate.indexOf(params.secondTransactionId);
            if (idxA === -1 || idxB === -1) return false;

            const tmp = sameDate[idxA]!;
            sameDate[idxA] = sameDate[idxB]!;
            sameDate[idxB] = tmp;

            for (let i = 0; i < sameDate.length; i += 1) {
              await tx.execute(
                "UPDATE transactions SET sort_order = ? WHERE transaction_id = ?",
                [(i + 1) * 1000, sameDate[i]!],
              );
            }
            return true;
          }),
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to swap transaction sort order",
            cause,
          }),
      }),

    listActiveUsers: () =>
      Effect.tryPromise({
        try: async () => {
          const rows = await db.query<{
            readonly id: number;
            readonly email: string;
            readonly first_name: string;
            readonly last_name: string;
          }>(
            `SELECT id, email, first_name, last_name
             FROM users
             WHERE is_active = 1
             ORDER BY id ASC`,
          );
          return rows.map((r) => {
            const fullName = `${r.first_name ?? ""} ${r.last_name ?? ""}`.trim();
            return {
              id: Number(r.id),
              label: fullName || r.email,
            };
          });
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to load active users",
            cause,
          }),
      }),

    listSavedProjections: (userId) =>
      Effect.tryPromise({
        try: async () => {
          const rows = await db.query<SavedProjectionDbRow>(
            `SELECT
               id, user_id, name, horizon_years, lookback_months,
               inflation_percent, quarterly_expense_cents,
               income_sources_json, one_offs_json, created_at, updated_at
             FROM saved_projections
             WHERE user_id = ?
             ORDER BY updated_at DESC, id DESC`,
            [userId],
          );
          return rows.map(mapSavedProjectionRow);
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to list saved projections",
            cause,
          }),
      }),

    getSavedProjectionById: (id) =>
      Effect.tryPromise({
        try: async () => {
          const row = await db.queryOne<SavedProjectionDbRow>(
            `SELECT
               id, user_id, name, horizon_years, lookback_months,
               inflation_percent, quarterly_expense_cents,
               income_sources_json, one_offs_json, created_at, updated_at
             FROM saved_projections
             WHERE id = ?`,
            [id],
          );
          return row ? mapSavedProjectionRow(row) : null;
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to load saved projection #${id}`,
            cause,
          }),
      }),

    createSavedProjection: (params) =>
      Effect.tryPromise({
        try: async () => {
          const now = new Date().toISOString();
          const res = await db.execute(
            `INSERT INTO saved_projections (
               user_id, name, horizon_years, lookback_months,
               inflation_percent, quarterly_expense_cents,
               income_sources_json, one_offs_json, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              params.userId,
              params.name,
              params.horizonYears,
              params.lookbackMonths,
              params.inflationPercent,
              params.quarterlyExpenseCents,
              JSON.stringify(params.incomeSources),
              JSON.stringify(params.oneOffs),
              now,
              now,
            ],
          );
          const row = await db.queryOne<SavedProjectionDbRow>(
            `SELECT
               id, user_id, name, horizon_years, lookback_months,
               inflation_percent, quarterly_expense_cents,
               income_sources_json, one_offs_json, created_at, updated_at
             FROM saved_projections
             WHERE id = ?`,
            [res.lastInsertRowid],
          );
          if (!row) {
            throw new Error("Created saved projection could not be reloaded");
          }
          return mapSavedProjectionRow(row);
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to save projection",
            cause,
          }),
      }),

    updateSavedProjection: (id, params) =>
      Effect.tryPromise({
        try: async () => {
          const now = new Date().toISOString();
          const res = await db.execute(
            `UPDATE saved_projections
             SET name = ?, horizon_years = ?, lookback_months = ?,
                 inflation_percent = ?, quarterly_expense_cents = ?,
                 income_sources_json = ?, one_offs_json = ?, updated_at = ?
             WHERE id = ?`,
            [
              params.name,
              params.horizonYears,
              params.lookbackMonths,
              params.inflationPercent,
              params.quarterlyExpenseCents,
              JSON.stringify(params.incomeSources),
              JSON.stringify(params.oneOffs),
              now,
              id,
            ],
          );
          if (res.changes === 0) {
            throw new FinanceNotFoundError({
              message: `Saved projection #${id} not found.`,
            });
          }
          const row = await db.queryOne<SavedProjectionDbRow>(
            `SELECT
               id, user_id, name, horizon_years, lookback_months,
               inflation_percent, quarterly_expense_cents,
               income_sources_json, one_offs_json, created_at, updated_at
             FROM saved_projections
             WHERE id = ?`,
            [id],
          );
          if (!row) {
            throw new Error("Updated saved projection could not be reloaded");
          }
          return mapSavedProjectionRow(row);
        },
        catch: (cause) =>
          cause instanceof FinanceNotFoundError
            ? cause
            : new FinanceRepositoryError({
                message: `Failed to update saved projection #${id}`,
                cause,
              }),
      }),

    deleteSavedProjection: (id) =>
      Effect.tryPromise({
        try: async () => {
          const res = await db.execute(
            "DELETE FROM saved_projections WHERE id = ?",
            [id],
          );
          return res.changes > 0;
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to delete saved projection #${id}`,
            cause,
          }),
      }),
  };
};

export const FinanceRepositoryLive = Layer.effect(
  FinanceRepository,
  Effect.map(AppDatabase, makeFinanceRepository),
);
