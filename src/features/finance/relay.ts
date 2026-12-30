import { randomUUID } from "node:crypto";
import { Context, Effect, Layer } from "effect";
import { AppDatabase, type SqlClient } from "../../db.js";
import {
  CsvParseError,
  extractLastFourFromAccountName,
  parseSofiRelayCsv,
} from "./csv.js";
import {
  type AccountSummary,
  type BankTransactionType,
  type CreditCardSummary,
  type FinanceError,
  FinanceNotFoundError,
  FinanceRepositoryError,
  FinanceValidationError,
  parseDollarsToCents,
  parseTimestampMs,
} from "./domain.js";
import { isSuspectedBankSelfTransferText, normalizeToYmd } from "./expenses.js";
import {
  adjustOpeningBalanceForHistoricalRecords,
  recomputeBankAccountBalances,
  recomputeCreditCardBalances,
} from "./repository.js";

export type RelayTargetType = "bank" | "credit_card";
export type RelayResolutionStatus =
  | "mapped"
  | "auto_mapped"
  | "ambiguous"
  | "unmapped"
  | "skipped";

export interface RelayAccountMappingRecord {
  readonly id: number;
  readonly userId: number;
  readonly csvAccountName: string;
  readonly targetType: RelayTargetType;
  readonly targetId: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface RelayTargetOption {
  readonly targetType: RelayTargetType;
  readonly targetId: number;
  readonly label: string;
  readonly lastFour: string;
  readonly institutionName: string;
  readonly institutionLoginUrl: string;
}

export type RelayBalanceStatus =
  | "verified"
  | "derived_opening"
  | "mismatch"
  | "missing_balance"
  | "unmapped";

export interface RelayStagedAccountView {
  readonly csvAccountName: string;
  readonly extractedLastFour: string | null;
  readonly resolutionStatus: RelayResolutionStatus;
  readonly targetType: RelayTargetType | null;
  readonly targetId: number | null;
  readonly targetLabel: string | null;
  readonly institutionName: string;
  readonly institutionLoginUrl: string;
  readonly matchingCandidates: ReadonlyArray<RelayTargetOption>;
  readonly rowCount: number;
  readonly suspectedDuplicateCount: number;
  readonly newRowCount: number;
  readonly latestCsvDate: string | null;
  readonly hasPriorValue: boolean;
  readonly existingBalanceCents: number;
  readonly newRowsSumCents: number;
  readonly reportedBalanceCents: number | null;
  readonly computedOpeningBalanceCents: number | null;
  readonly projectedBalanceCents: number;
  readonly balanceDiscrepancyCents: number | null;
  readonly balanceStatus: RelayBalanceStatus;
}

export interface RelayStagingReviewData {
  readonly stagingId: string;
  readonly filename: string;
  readonly skippedPendingCount: number;
  readonly skippedOtherStatusCount: number;
  readonly totalRows: number;
  readonly unresolvedAccountCount: number;
  readonly missingBalanceCount: number;
  readonly balanceMismatchCount: number;
  readonly accounts: ReadonlyArray<RelayStagedAccountView>;
  readonly availableTargets: ReadonlyArray<RelayTargetOption>;
}

export interface RelayCommitResult {
  readonly importedCount: number;
  readonly skippedDuplicateCount: number;
  readonly accountsUpdatedCount: number;
  readonly skippedAccountCount: number;
  readonly candidateSelfTransferCount: number;
  readonly autoLinkStagingId: string | null;
}

export interface RelayImportServiceApi {
  readonly stageRelayCsv: (params: {
    readonly userId: number;
    readonly csvText: string;
    readonly filename?: string;
    readonly includePending?: boolean;
  }) => Effect.Effect<RelayStagingReviewData, FinanceError>;
  readonly getRelayStagingReview: (
    userId: number,
    stagingId: string,
  ) => Effect.Effect<RelayStagingReviewData, FinanceError>;
  readonly updateRelayAccountMapping: (params: {
    readonly userId: number;
    readonly stagingId: string;
    readonly csvAccountName: string;
    readonly target:
      | { readonly kind: "skip" }
      | { readonly kind: RelayTargetType; readonly targetId: number };
  }) => Effect.Effect<RelayStagingReviewData, FinanceError>;
  readonly updateRelayAccountBalance: (params: {
    readonly userId: number;
    readonly stagingId: string;
    readonly csvAccountName: string;
    readonly reportedBalanceDollars: string;
  }) => Effect.Effect<RelayStagingReviewData, FinanceError>;
  readonly updateRelayAccountStep: (params: {
    readonly userId: number;
    readonly stagingId: string;
    readonly csvAccountName: string;
    readonly target:
      | { readonly kind: "skip" }
      | { readonly kind: RelayTargetType; readonly targetId: number };
    readonly reportedBalanceDollars: string;
  }) => Effect.Effect<RelayStagingReviewData, FinanceError>;
  readonly commitRelayStaging: (params: {
    readonly userId: number;
    readonly stagingId: string;
    readonly skipDuplicates?: boolean;
    readonly isCurrent?: boolean;
    readonly forceUpload?: boolean;
  }) => Effect.Effect<RelayCommitResult, FinanceError>;
  readonly cancelRelayStaging: (
    userId: number,
    stagingId: string,
  ) => Effect.Effect<void, FinanceError>;
  readonly listUserMappings: (
    userId: number,
  ) => Effect.Effect<ReadonlyArray<RelayAccountMappingRecord>, FinanceError>;
}

export class RelayImportService extends Context.Tag("RelayImportService")<
  RelayImportService,
  RelayImportServiceApi
>() {}

interface MappingDbRow {
  readonly id: number;
  readonly user_id: number;
  readonly csv_account_name: string;
  readonly target_type: RelayTargetType;
  readonly target_id: number;
  readonly created_at: string;
  readonly updated_at: string;
}

interface RelayStagingDbRow {
  readonly staging_id: string;
  readonly user_id: number;
  readonly filename: string;
  readonly skipped_pending_count: number;
  readonly skipped_other_status_count: number;
  readonly created_at: string;
}

interface RelayStagingAccountDbRow {
  readonly id: number;
  readonly staging_id: string;
  readonly csv_account_name: string;
  readonly extracted_last_four: string | null;
  readonly resolution_status: RelayResolutionStatus;
  readonly target_type: RelayTargetType | null;
  readonly target_id: number | null;
  readonly reported_balance_cents: number | null;
}

interface RelayStagingRowDbRow {
  readonly id: number;
  readonly staging_id: string;
  readonly row_order: number;
  readonly csv_row_number: number;
  readonly csv_account_name: string;
  readonly date: string;
  readonly posted_date: string | null;
  readonly status: string;
  readonly description: string;
  readonly primary_category: string | null;
  readonly detailed_category: string | null;
  readonly amount_cents: number;
}

const mapMappingRow = (row: MappingDbRow): RelayAccountMappingRecord => ({
  id: Number(row.id),
  userId: Number(row.user_id),
  csvAccountName: row.csv_account_name,
  targetType: row.target_type,
  targetId: Number(row.target_id),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const loadAvailableTargets = async (
  db: SqlClient,
): Promise<{
  readonly targets: ReadonlyArray<RelayTargetOption>;
  readonly trackedIssuers: ReadonlyArray<string>;
}> => {
  const bankRows = await db.query<
    Pick<AccountSummary, "id" | "name"> & {
      readonly institution_name: string;
      readonly login_url: string;
      readonly last_four: string;
      readonly account_type: string;
    }
  >(
    `SELECT
       a.id,
       a.name,
       COALESCE(i.name, a.institution_name) AS institution_name,
       COALESCE(i.login_url, '') AS login_url,
       a.last_four,
       a.account_type
     FROM accounts a
     LEFT JOIN institutions i ON i.id = a.institution_id
     ORDER BY COALESCE(i.name, a.institution_name) COLLATE NOCASE ASC, a.name COLLATE NOCASE ASC`,
  );

  const cardRows = await db.query<
    Pick<CreditCardSummary, "id" | "name" | "issuer"> & {
      readonly login_url: string;
      readonly last_four_digits: string;
    }
  >(
    `SELECT
       c.id,
       c.name,
       COALESCE(i.name, c.issuer) AS issuer,
       COALESCE(i.login_url, '') AS login_url,
       c.last_four_digits
     FROM credit_cards c
     LEFT JOIN institutions i ON i.id = c.institution_id
     ORDER BY COALESCE(i.name, c.issuer) COLLATE NOCASE ASC, c.name COLLATE NOCASE ASC`,
  );

  const targets: RelayTargetOption[] = [
    ...bankRows.map((a) => ({
      targetType: "bank" as const,
      targetId: Number(a.id),
      label: `[Bank] ${a.institution_name} — ${a.name} (•••• ${a.last_four})`,
      lastFour: a.last_four,
      institutionName: a.institution_name,
      institutionLoginUrl: a.login_url ?? "",
    })),
    ...cardRows.map((c) => ({
      targetType: "credit_card" as const,
      targetId: Number(c.id),
      label: `[Card] ${c.issuer} — ${c.name} (•••• ${c.last_four_digits})`,
      lastFour: c.last_four_digits,
      institutionName: c.issuer,
      institutionLoginUrl: c.login_url ?? "",
    })),
  ];

  return {
    targets,
    trackedIssuers: cardRows.map((c) => c.issuer),
  };
};

const dateAmountKey = (date: string, amountCents: number): string =>
  `${normalizeToYmd(date)}|${amountCents}`;

const buildReviewData = async (
  db: SqlClient,
  userId: number,
  stagingId: string,
): Promise<RelayStagingReviewData | null> => {
  const staging = await db.queryOne<RelayStagingDbRow>(
    `SELECT staging_id, user_id, filename, skipped_pending_count, skipped_other_status_count, created_at
     FROM relay_csv_staging
     WHERE staging_id = ? AND user_id = ?`,
    [stagingId, userId],
  );
  if (!staging) return null;

  const stagedAccounts = await db.query<RelayStagingAccountDbRow>(
    `SELECT id, staging_id, csv_account_name, extracted_last_four, resolution_status, target_type, target_id, reported_balance_cents
     FROM relay_csv_staging_accounts
     WHERE staging_id = ?
     ORDER BY csv_account_name COLLATE NOCASE ASC`,
    [stagingId],
  );

  const stagedRows = await db.query<RelayStagingRowDbRow>(
    `SELECT id, staging_id, row_order, csv_row_number, csv_account_name,
            date, posted_date, status, description, primary_category,
            detailed_category, amount_cents
     FROM relay_csv_staging_rows
     WHERE staging_id = ?
     ORDER BY row_order ASC, id ASC`,
    [stagingId],
  );

  const { targets } = await loadAvailableTargets(db);
  const targetByKey = new Map(
    targets.map((t) => [`${t.targetType}:${t.targetId}`, t]),
  );

  const rowsByAccountName = new Map<string, RelayStagingRowDbRow[]>();
  for (const row of stagedRows) {
    const list = rowsByAccountName.get(row.csv_account_name);
    if (list) {
      list.push(row);
    } else {
      rowsByAccountName.set(row.csv_account_name, [row]);
    }
  }

  const accountViews: RelayStagedAccountView[] = [];
  let unresolvedAccountCount = 0;
  let missingBalanceCount = 0;
  let balanceMismatchCount = 0;

  for (const sa of stagedAccounts) {
    const rows = rowsByAccountName.get(sa.csv_account_name) ?? [];
    const targetOption =
      sa.target_type && sa.target_id !== null
        ? (targetByKey.get(`${sa.target_type}:${sa.target_id}`) ?? null)
        : null;

    let resolutionStatus = sa.resolution_status;
    if (
      (resolutionStatus === "mapped" || resolutionStatus === "auto_mapped") &&
      !targetOption
    ) {
      resolutionStatus = "unmapped";
    }
    if (
      resolutionStatus === "ambiguous" ||
      resolutionStatus === "unmapped"
    ) {
      unresolvedAccountCount += 1;
    }

    const matchingCandidates = sa.extracted_last_four
      ? targets.filter((t) => t.lastFour === sa.extracted_last_four)
      : [];

    let latestCsvDate: string | null = null;
    for (const r of rows) {
      const ymd = normalizeToYmd(r.date);
      if (!latestCsvDate || ymd > latestCsvDate) {
        latestCsvDate = ymd;
      }
    }

    const reportedBalanceCents =
      sa.reported_balance_cents === null ||
      sa.reported_balance_cents === undefined
        ? null
        : Number(sa.reported_balance_cents);

    let suspectedDuplicateCount = 0;
    let hasPriorValue = false;
    let existingOpeningCents = 0;
    let existingSumAllCents = 0;
    let existingSumUpToLatestCents = 0;
    let newRowsSumCents = 0;

    if (targetOption) {
      const existingCounts = new Map<string, number>();
      if (targetOption.targetType === "bank") {
        const acctMeta = await db.queryOne<{
          readonly opening_balance_cents: number;
        }>("SELECT opening_balance_cents FROM accounts WHERE id = ?", [
          targetOption.targetId,
        ]);
        existingOpeningCents = Number(acctMeta?.opening_balance_cents ?? 0);

        const existing = await db.query<{
          readonly occurred_at: string;
          readonly amount_cents: number;
        }>(
          "SELECT occurred_at, amount_cents FROM bank_transactions WHERE account_id = ?",
          [targetOption.targetId],
        );
        hasPriorValue = existing.length > 0 || existingOpeningCents !== 0;
        for (const ex of existing) {
          const amt = Number(ex.amount_cents);
          existingSumAllCents += amt;
          if (!latestCsvDate || normalizeToYmd(ex.occurred_at) <= latestCsvDate) {
            existingSumUpToLatestCents += amt;
          }
          const k = dateAmountKey(ex.occurred_at, amt);
          existingCounts.set(k, (existingCounts.get(k) ?? 0) + 1);
        }
        for (const r of rows) {
          const amt = Number(r.amount_cents);
          const k = dateAmountKey(r.date, amt);
          const rem = existingCounts.get(k) ?? 0;
          if (rem > 0) {
            existingCounts.set(k, rem - 1);
            suspectedDuplicateCount += 1;
          } else {
            newRowsSumCents += amt;
          }
        }
      } else {
        const cardMeta = await db.queryOne<{
          readonly opening_balance_cents: number;
        }>("SELECT opening_balance_cents FROM credit_cards WHERE id = ?", [
          targetOption.targetId,
        ]);
        existingOpeningCents = Number(cardMeta?.opening_balance_cents ?? 0);

        const existing = await db.query<{
          readonly id: number;
          readonly date: string;
          readonly posted_date: string | null;
          readonly amount_cents: number;
        }>(
          "SELECT id, date, posted_date, amount_cents FROM credit_card_transactions WHERE credit_card_id = ?",
          [targetOption.targetId],
        );
        hasPriorValue = existing.length > 0 || existingOpeningCents !== 0;
        const matchedExistingIds = new Set<number>();
        for (const ex of existing) {
          const amt = Number(ex.amount_cents);
          existingSumAllCents += amt;
          if (!latestCsvDate || normalizeToYmd(ex.date) <= latestCsvDate) {
            existingSumUpToLatestCents += amt;
          }
        }
        for (const r of rows) {
          // Credit cards store charges as positive, payments as negative (inverse of Relay sign)
          const ccAmount = -Number(r.amount_cents);
          const rDate = normalizeToYmd(r.date);
          const rPosted = r.posted_date ? normalizeToYmd(r.posted_date) : null;
          const dupMatch = existing.find((ex) => {
            if (matchedExistingIds.has(ex.id)) return false;
            if (Number(ex.amount_cents) !== ccAmount) return false;
            const exDate = normalizeToYmd(ex.date);
            const exPosted = ex.posted_date
              ? normalizeToYmd(ex.posted_date)
              : null;
            return (
              exDate === rDate ||
              (exPosted !== null && exPosted === rDate) ||
              (rPosted !== null && exDate === rPosted) ||
              (exPosted !== null && rPosted !== null && exPosted === rPosted)
            );
          });
          if (dupMatch) {
            matchedExistingIds.add(dupMatch.id);
            suspectedDuplicateCount += 1;
          } else {
            newRowsSumCents += ccAmount;
          }
        }
      }
    }

    const existingBalanceCents = existingOpeningCents + existingSumAllCents;
    let computedOpeningBalanceCents: number | null = null;
    let projectedBalanceCents =
      existingOpeningCents + existingSumUpToLatestCents + newRowsSumCents;
    let balanceDiscrepancyCents: number | null = null;
    let balanceStatus: RelayBalanceStatus = "unmapped";

    if (
      targetOption &&
      resolutionStatus !== "skipped" &&
      resolutionStatus !== "ambiguous" &&
      resolutionStatus !== "unmapped"
    ) {
      if (reportedBalanceCents === null) {
        balanceStatus = "missing_balance";
        missingBalanceCount += 1;
      } else if (!hasPriorValue) {
        computedOpeningBalanceCents = reportedBalanceCents - newRowsSumCents;
        projectedBalanceCents = reportedBalanceCents;
        balanceDiscrepancyCents = 0;
        balanceStatus = "derived_opening";
      } else {
        balanceDiscrepancyCents = projectedBalanceCents - reportedBalanceCents;
        if (balanceDiscrepancyCents === 0) {
          balanceStatus = "verified";
        } else {
          balanceStatus = "mismatch";
          balanceMismatchCount += 1;
        }
      }
    }

    const institutionName =
      targetOption?.institutionName ??
      matchingCandidates[0]?.institutionName ??
      "";
    const institutionLoginUrl =
      targetOption?.institutionLoginUrl ??
      matchingCandidates[0]?.institutionLoginUrl ??
      "";

    accountViews.push({
      csvAccountName: sa.csv_account_name,
      extractedLastFour: sa.extracted_last_four,
      resolutionStatus,
      targetType: targetOption?.targetType ?? null,
      targetId: targetOption?.targetId ?? null,
      targetLabel: targetOption?.label ?? null,
      institutionName,
      institutionLoginUrl,
      matchingCandidates,
      rowCount: rows.length,
      suspectedDuplicateCount,
      newRowCount: rows.length - suspectedDuplicateCount,
      latestCsvDate,
      hasPriorValue,
      existingBalanceCents,
      newRowsSumCents,
      reportedBalanceCents,
      computedOpeningBalanceCents,
      projectedBalanceCents,
      balanceDiscrepancyCents,
      balanceStatus,
    });
  }

  // Order steps by institution so multiple accounts at the same bank are grouped consecutively
  accountViews.sort((a, b) => {
    const aHasInst = a.institutionName.length > 0 ? 0 : 1;
    const bHasInst = b.institutionName.length > 0 ? 0 : 1;
    if (aHasInst !== bHasInst) return aHasInst - bHasInst;
    const instCmp = a.institutionName.localeCompare(
      b.institutionName,
      undefined,
      { sensitivity: "base" },
    );
    if (instCmp !== 0) return instCmp;
    return a.csvAccountName.localeCompare(b.csvAccountName, undefined, {
      sensitivity: "base",
    });
  });

  return {
    stagingId: staging.staging_id,
    filename: staging.filename,
    skippedPendingCount: Number(staging.skipped_pending_count ?? 0),
    skippedOtherStatusCount: Number(staging.skipped_other_status_count ?? 0),
    totalRows: stagedRows.length,
    unresolvedAccountCount,
    missingBalanceCount,
    balanceMismatchCount,
    accounts: accountViews,
    availableTargets: targets,
  };
};

export const makeRelayImportService = (
  db: SqlClient,
): RelayImportServiceApi => ({
  stageRelayCsv: (params) =>
    Effect.gen(function* () {
      const parsed = yield* Effect.try({
        try: () =>
          parseSofiRelayCsv(params.csvText, {
            includePending: params.includePending === true,
          }),
        catch: (err) =>
          new FinanceValidationError({
            message: err instanceof CsvParseError ? err.message : String(err),
          }),
      });

      if (parsed.transactions.length === 0) {
        return yield* Effect.fail(
          new FinanceValidationError({
            message:
              "No importable transactions found in the SoFi Relay CSV (all rows may be Pending or Cancelled).",
          }),
        );
      }

      // Order chronologically (oldest first)
      const chronological = [...parsed.transactions].reverse().sort((a, b) => {
        const diff = parseTimestampMs(a.date) - parseTimestampMs(b.date);
        if (diff !== 0) return diff;
        return b.rowNumber - a.rowNumber;
      });

      const stagingId = randomUUID();
      const now = new Date().toISOString();

      yield* Effect.tryPromise({
        try: async () => {
          const { targets } = await loadAvailableTargets(db);
          const targetByKey = new Map(
            targets.map((t) => [`${t.targetType}:${t.targetId}`, t]),
          );

          const savedRows = await db.query<MappingDbRow>(
            `SELECT id, user_id, csv_account_name, target_type, target_id, created_at, updated_at
             FROM relay_account_mappings
             WHERE user_id = ?`,
            [params.userId],
          );
          const savedMap = new Map(
            savedRows.map((r) => [r.csv_account_name.toLowerCase(), r]),
          );

          const uniqueAccountNames = Array.from(
            new Set(chronological.map((r) => r.accountName)),
          );

          await db.withTransaction(async (tx) => {
            const cutoff = new Date(
              Date.now() - 24 * 60 * 60 * 1000,
            ).toISOString();
            await tx.execute(
              "DELETE FROM relay_csv_staging WHERE created_at < ?",
              [cutoff],
            );

            await tx.execute(
              `INSERT INTO relay_csv_staging (
                 staging_id, user_id, filename, skipped_pending_count,
                 skipped_other_status_count, created_at
               ) VALUES (?, ?, ?, ?, ?, ?)`,
              [
                stagingId,
                params.userId,
                (params.filename ?? "").trim(),
                parsed.skippedPendingCount,
                parsed.skippedOtherStatusCount,
                now,
              ],
            );

            for (const accountName of uniqueAccountNames) {
              const lastFour = extractLastFourFromAccountName(accountName);
              const existingMapping = savedMap.get(accountName.toLowerCase());
              const validSavedTarget =
                existingMapping &&
                targetByKey.has(
                  `${existingMapping.target_type}:${existingMapping.target_id}`,
                );

              let status: RelayResolutionStatus;
              let targetType: RelayTargetType | null = null;
              let targetId: number | null = null;

              if (validSavedTarget && existingMapping) {
                status = "mapped";
                targetType = existingMapping.target_type;
                targetId = Number(existingMapping.target_id);
              } else if (lastFour) {
                const matches = targets.filter((t) => t.lastFour === lastFour);
                if (matches.length === 1) {
                  const match = matches[0]!;
                  status = "auto_mapped";
                  targetType = match.targetType;
                  targetId = match.targetId;
                  await tx.execute(
                    `INSERT INTO relay_account_mappings (
                       user_id, csv_account_name, target_type, target_id, created_at, updated_at
                     ) VALUES (?, ?, ?, ?, ?, ?)
                     ON CONFLICT(user_id, csv_account_name) DO UPDATE SET
                       target_type = excluded.target_type,
                       target_id = excluded.target_id,
                       updated_at = excluded.updated_at`,
                    [
                      params.userId,
                      accountName,
                      targetType,
                      targetId,
                      now,
                      now,
                    ],
                  );
                } else if (matches.length > 1) {
                  status = "ambiguous";
                } else {
                  status = "unmapped";
                }
              } else {
                status = "unmapped";
              }

              await tx.execute(
                `INSERT INTO relay_csv_staging_accounts (
                   staging_id, csv_account_name, extracted_last_four,
                   resolution_status, target_type, target_id
                 ) VALUES (?, ?, ?, ?, ?, ?)`,
                [
                  stagingId,
                  accountName,
                  lastFour,
                  status,
                  targetType,
                  targetId,
                ],
              );
            }

            for (let idx = 0; idx < chronological.length; idx += 1) {
              const row = chronological[idx]!;
              await tx.execute(
                `INSERT INTO relay_csv_staging_rows (
                   staging_id, row_order, csv_row_number, csv_account_name,
                   date, posted_date, status, description, primary_category,
                   detailed_category, amount_cents
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                  stagingId,
                  idx,
                  row.rowNumber,
                  row.accountName,
                  row.date,
                  row.postedDate,
                  row.status,
                  row.description,
                  row.primaryCategory,
                  row.detailedCategory,
                  row.amountCents,
                ],
              );
            }
          });
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to stage SoFi Relay CSV import",
            cause,
          }),
      });

      const review = yield* Effect.tryPromise({
        try: () => buildReviewData(db, params.userId, stagingId),
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to load staged SoFi Relay import",
            cause,
          }),
      });
      if (!review) {
        return yield* Effect.fail(
          new FinanceNotFoundError({
            message: "Staged SoFi Relay import could not be loaded.",
          }),
        );
      }
      return review;
    }),

  getRelayStagingReview: (userId, stagingId) =>
    Effect.gen(function* () {
      const review = yield* Effect.tryPromise({
        try: () => buildReviewData(db, userId, stagingId),
        catch: (cause) =>
          new FinanceRepositoryError({
            message: `Failed to load staged SoFi Relay import ${stagingId}`,
            cause,
          }),
      });
      if (!review) {
        return yield* Effect.fail(
          new FinanceNotFoundError({
            message:
              "Staged SoFi Relay import was not found or has already been completed.",
          }),
        );
      }
      return review;
    }),

  updateRelayAccountMapping: (params) =>
    Effect.gen(function* () {
      const now = new Date().toISOString();
      const updated = yield* Effect.tryPromise({
        try: async () => {
          const staging = await db.queryOne<RelayStagingDbRow>(
            `SELECT staging_id, user_id, filename, skipped_pending_count, skipped_other_status_count, created_at
             FROM relay_csv_staging
             WHERE staging_id = ? AND user_id = ?`,
            [params.stagingId, params.userId],
          );
          if (!staging) return false;

          if (params.target.kind === "skip") {
            const res = await db.execute(
              `UPDATE relay_csv_staging_accounts
               SET resolution_status = 'skipped', target_type = NULL, target_id = NULL
               WHERE staging_id = ? AND csv_account_name = ?`,
              [params.stagingId, params.csvAccountName],
            );
            return res.changes > 0;
          }

          const targetKind = params.target.kind;
          const targetId = params.target.targetId;
          const { targets } = await loadAvailableTargets(db);
          const exists = targets.some(
            (t) => t.targetType === targetKind && t.targetId === targetId,
          );
          if (!exists) {
            throw new FinanceNotFoundError({
              message: "Selected Homerward account or credit card was not found.",
            });
          }

          await db.withTransaction(async (tx) => {
            await tx.execute(
              `INSERT INTO relay_account_mappings (
                 user_id, csv_account_name, target_type, target_id, created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT(user_id, csv_account_name) DO UPDATE SET
                 target_type = excluded.target_type,
                 target_id = excluded.target_id,
                 updated_at = excluded.updated_at`,
              [
                params.userId,
                params.csvAccountName,
                targetKind,
                targetId,
                now,
                now,
              ],
            );

            await tx.execute(
              `UPDATE relay_csv_staging_accounts
               SET resolution_status = 'mapped', target_type = ?, target_id = ?
               WHERE staging_id = ? AND csv_account_name = ?`,
              [
                targetKind,
                targetId,
                params.stagingId,
                params.csvAccountName,
              ],
            );
          });
          return true;
        },
        catch: (cause) =>
          cause instanceof FinanceNotFoundError
            ? cause
            : new FinanceRepositoryError({
                message: "Failed to save account mapping",
                cause,
              }),
      });

      if (!updated) {
        return yield* Effect.fail(
          new FinanceNotFoundError({
            message: "Staged SoFi Relay import or account entry was not found.",
          }),
        );
      }

      const review = yield* Effect.tryPromise({
        try: () => buildReviewData(db, params.userId, params.stagingId),
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to reload staged SoFi Relay import",
            cause,
          }),
      });
      if (!review) {
        return yield* Effect.fail(
          new FinanceNotFoundError({
            message: "Staged SoFi Relay import was not found.",
          }),
        );
      }
      return review;
    }),

  updateRelayAccountBalance: (params) =>
    Effect.gen(function* () {
      const trimmed = params.reportedBalanceDollars.trim();
      let reportedBalanceCents: number | null = null;
      if (trimmed.length > 0) {
        const parsed = parseDollarsToCents(trimmed);
        if (parsed === null) {
          return yield* Effect.fail(
            new FinanceValidationError({
              message:
                "Balance must be a valid dollar amount (e.g. 5581.29).",
            }),
          );
        }
        reportedBalanceCents = parsed;
      }

      const updated = yield* Effect.tryPromise({
        try: async () => {
          const staging = await db.queryOne<RelayStagingDbRow>(
            `SELECT staging_id, user_id, filename, skipped_pending_count, skipped_other_status_count, created_at
             FROM relay_csv_staging
             WHERE staging_id = ? AND user_id = ?`,
            [params.stagingId, params.userId],
          );
          if (!staging) return false;
          const res = await db.execute(
            `UPDATE relay_csv_staging_accounts
             SET reported_balance_cents = ?
             WHERE staging_id = ? AND csv_account_name = ?`,
            [reportedBalanceCents, params.stagingId, params.csvAccountName],
          );
          return res.changes > 0;
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to save reported account balance",
            cause,
          }),
      });

      if (!updated) {
        return yield* Effect.fail(
          new FinanceNotFoundError({
            message: "Staged SoFi Relay import or account entry was not found.",
          }),
        );
      }

      const review = yield* Effect.tryPromise({
        try: () => buildReviewData(db, params.userId, params.stagingId),
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to reload staged SoFi Relay import",
            cause,
          }),
      });
      if (!review) {
        return yield* Effect.fail(
          new FinanceNotFoundError({
            message: "Staged SoFi Relay import was not found.",
          }),
        );
      }
      return review;
    }),

  updateRelayAccountStep: (params) =>
    Effect.gen(function* () {
      const now = new Date().toISOString();
      let reportedBalanceCents: number | null = null;
      if (params.target.kind !== "skip") {
        const trimmed = params.reportedBalanceDollars.trim();
        if (trimmed.length > 0) {
          const parsed = parseDollarsToCents(trimmed);
          if (parsed === null) {
            return yield* Effect.fail(
              new FinanceValidationError({
                message:
                  "Balance must be a valid dollar amount (e.g. 5581.29).",
              }),
            );
          }
          reportedBalanceCents = parsed;
        }
      }

      const updated = yield* Effect.tryPromise({
        try: async () => {
          const staging = await db.queryOne<RelayStagingDbRow>(
            `SELECT staging_id, user_id, filename, skipped_pending_count, skipped_other_status_count, created_at
             FROM relay_csv_staging
             WHERE staging_id = ? AND user_id = ?`,
            [params.stagingId, params.userId],
          );
          if (!staging) return false;

          if (params.target.kind === "skip") {
            const res = await db.execute(
              `UPDATE relay_csv_staging_accounts
               SET resolution_status = 'skipped', target_type = NULL, target_id = NULL, reported_balance_cents = NULL
               WHERE staging_id = ? AND csv_account_name = ?`,
              [params.stagingId, params.csvAccountName],
            );
            return res.changes > 0;
          }

          const targetKind = params.target.kind;
          const targetId = params.target.targetId;
          const { targets } = await loadAvailableTargets(db);
          const exists = targets.some(
            (t) => t.targetType === targetKind && t.targetId === targetId,
          );
          if (!exists) {
            throw new FinanceNotFoundError({
              message: "Selected Homerward account or credit card was not found.",
            });
          }

          await db.withTransaction(async (tx) => {
            await tx.execute(
              `INSERT INTO relay_account_mappings (
                 user_id, csv_account_name, target_type, target_id, created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT(user_id, csv_account_name) DO UPDATE SET
                 target_type = excluded.target_type,
                 target_id = excluded.target_id,
                 updated_at = excluded.updated_at`,
              [
                params.userId,
                params.csvAccountName,
                targetKind,
                targetId,
                now,
                now,
              ],
            );

            await tx.execute(
              `UPDATE relay_csv_staging_accounts
               SET resolution_status = 'mapped', target_type = ?, target_id = ?, reported_balance_cents = ?
               WHERE staging_id = ? AND csv_account_name = ?`,
              [
                targetKind,
                targetId,
                reportedBalanceCents,
                params.stagingId,
                params.csvAccountName,
              ],
            );
          });
          return true;
        },
        catch: (cause) =>
          cause instanceof FinanceNotFoundError
            ? cause
            : new FinanceRepositoryError({
                message: "Failed to save account mapping and balance",
                cause,
              }),
      });

      if (!updated) {
        return yield* Effect.fail(
          new FinanceNotFoundError({
            message: "Staged SoFi Relay import or account entry was not found.",
          }),
        );
      }

      const review = yield* Effect.tryPromise({
        try: () => buildReviewData(db, params.userId, params.stagingId),
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to reload staged SoFi Relay import",
            cause,
          }),
      });
      if (!review) {
        return yield* Effect.fail(
          new FinanceNotFoundError({
            message: "Staged SoFi Relay import was not found.",
          }),
        );
      }
      return review;
    }),

  commitRelayStaging: (params) =>
    Effect.gen(function* () {
      const review = yield* Effect.tryPromise({
        try: () => buildReviewData(db, params.userId, params.stagingId),
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to load staged SoFi Relay import",
            cause,
          }),
      });
      if (!review) {
        return yield* Effect.fail(
          new FinanceNotFoundError({
            message:
              "Staged SoFi Relay import was not found or has already been completed.",
          }),
        );
      }

      if (review.unresolvedAccountCount > 0) {
        return yield* Effect.fail(
          new FinanceValidationError({
            message: `Please map or skip all ${review.unresolvedAccountCount} unresolved account(s) before importing.`,
          }),
        );
      }

      const forceUpload = params.forceUpload === true;
      if (!forceUpload && review.missingBalanceCount > 0) {
        return yield* Effect.fail(
          new FinanceValidationError({
            message: `Please enter the balance as of the most recent CSV transaction for all ${review.missingBalanceCount} remaining mapped account(s), or use Force Import.`,
          }),
        );
      }
      if (!forceUpload && review.balanceMismatchCount > 0) {
        return yield* Effect.fail(
          new FinanceValidationError({
            message: `${review.balanceMismatchCount} account(s) do not sum to the entered balance. Verify the balance or use Force Import.`,
          }),
        );
      }

      const skipDuplicates = params.skipDuplicates !== false;
      const isCurrent = params.isCurrent !== false;
      const now = new Date().toISOString();

      return yield* Effect.tryPromise({
        try: async () => {
          const { trackedIssuers } = await loadAvailableTargets(db);
          const stagedRows = await db.query<RelayStagingRowDbRow>(
            `SELECT id, staging_id, row_order, csv_row_number, csv_account_name,
                    date, posted_date, status, description, primary_category,
                    detailed_category, amount_cents
             FROM relay_csv_staging_rows
             WHERE staging_id = ?
             ORDER BY row_order ASC, id ASC`,
            [params.stagingId],
          );

          const accountResolutionMap = new Map(
            review.accounts.map((a) => [a.csvAccountName, a]),
          );

          const grouped = new Map<
            string,
            {
              readonly targetType: RelayTargetType;
              readonly targetId: number;
              readonly rows: RelayStagingRowDbRow[];
            }
          >();

          let skippedAccountCount = 0;
          for (const acct of review.accounts) {
            if (acct.resolutionStatus === "skipped") {
              skippedAccountCount += 1;
            }
          }

          for (const row of stagedRows) {
            const res = accountResolutionMap.get(row.csv_account_name);
            if (
              !res ||
              res.resolutionStatus === "skipped" ||
              !res.targetType ||
              res.targetId === null
            ) {
              continue;
            }
            const key = `${res.targetType}:${res.targetId}`;
            let group = grouped.get(key);
            if (!group) {
              group = {
                targetType: res.targetType,
                targetId: res.targetId,
                rows: [],
              };
              grouped.set(key, group);
            }
            group.rows.push(row);
          }

          let importedCount = 0;
          let skippedDuplicateCount = 0;
          let accountsUpdatedCount = 0;
          let candidateSelfTransferCount = 0;
          let autoLinkStagingId: string | null = null;

          await db.withTransaction(async (tx) => {
            const newlyInsertedTxnIds = new Set<number>();
            const relayDatasource = `file:${(review.filename || "SoFi-Relay.csv").trim()}`;
            const historicalCheckByGroup = new Map<
              string,
              {
                readonly targetType: "bank" | "credit_card";
                readonly targetId: number;
                readonly previousOldestDate: string | null;
                readonly previousOpeningBalanceCents: number;
                readonly insertedItems: ReadonlyArray<{
                  readonly date: string;
                  readonly amountCents: number;
                }>;
              }
            >();

            for (const group of grouped.values()) {
              if (group.targetType === "bank") {
                const existingCounts = new Map<string, number>();
                if (skipDuplicates) {
                  const existing = await tx.query<{
                    readonly occurred_at: string;
                    readonly amount_cents: number;
                  }>(
                    "SELECT occurred_at, amount_cents FROM bank_transactions WHERE account_id = ?",
                    [group.targetId],
                  );
                  for (const ex of existing) {
                    const k = dateAmountKey(
                      ex.occurred_at,
                      Number(ex.amount_cents),
                    );
                    existingCounts.set(k, (existingCounts.get(k) ?? 0) + 1);
                  }
                }

                const toInsert: RelayStagingRowDbRow[] = [];
                for (const row of group.rows) {
                  const amt = Number(row.amount_cents);
                  if (skipDuplicates) {
                    const k = dateAmountKey(row.date, amt);
                    const rem = existingCounts.get(k) ?? 0;
                    if (rem > 0) {
                      existingCounts.set(k, rem - 1);
                      skippedDuplicateCount += 1;
                      continue;
                    }
                  }
                  toInsert.push(row);
                }

                if (toInsert.length > 0) {
                  const acctRow = await tx.queryOne<{
                    readonly institution_id: number | null;
                    readonly opening_balance_cents: number;
                  }>(
                    "SELECT institution_id, opening_balance_cents FROM accounts WHERE id = ?",
                    [group.targetId],
                  );
                  const prevOldest = await tx.queryOne<{
                    readonly oldest_at: string | null;
                  }>(
                    "SELECT MIN(occurred_at) AS oldest_at FROM bank_transactions WHERE account_id = ?",
                    [group.targetId],
                  );
                  historicalCheckByGroup.set(`bank:${group.targetId}`, {
                    targetType: "bank",
                    targetId: group.targetId,
                    previousOldestDate: prevOldest?.oldest_at ?? null,
                    previousOpeningBalanceCents: Number(
                      acctRow?.opening_balance_cents ?? 0,
                    ),
                    insertedItems: toInsert.map((r) => ({
                      date: r.date,
                      amountCents: Number(r.amount_cents),
                    })),
                  });
                  const institutionId = acctRow?.institution_id ?? null;
                  const importId = randomUUID();
                  await tx.execute(
                    `INSERT INTO transaction_imports (import_id, account_id, filename, imported_at)
                     VALUES (?, ?, ?, ?)`,
                    [
                      importId,
                      group.targetId,
                      review.filename || "SoFi-Relay.csv",
                      now,
                    ],
                  );
                  for (const row of toInsert) {
                    const amt = Number(row.amount_cents);
                    const commonRes = await tx.execute(
                      "INSERT INTO transactions (datasource, institution_id) VALUES (?, ?)",
                      [relayDatasource, institutionId],
                    );
                    const newTxnId = commonRes.lastInsertRowid;
                    newlyInsertedTxnIds.add(newTxnId);
                    const category = amt <= 0 ? row.primary_category : null;
                    const notes = [row.detailed_category, row.status]
                      .filter(Boolean)
                      .join(" • ");
                    const txnType: BankTransactionType =
                      amt > 0
                        ? "credit"
                        : isSuspectedBankSelfTransferText(
                              {
                                amountCents: amt,
                                description: row.description,
                                notes,
                                expensePrimaryCategory: category,
                                isCreditCardPayment: false,
                              },
                              trackedIssuers,
                            )
                          ? "self-transfer"
                          : "payment";
                    await tx.execute(
                      `INSERT INTO bank_transactions (
                         transaction_id, account_id, occurred_at, amount_cents,
                         description, notes, expense_primary_category, transaction_type,
                         import_id, created_at
                       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                      [
                        newTxnId,
                        group.targetId,
                        row.date,
                        amt,
                        row.description,
                        notes,
                        category,
                        txnType,
                        importId,
                        now,
                      ],
                    );
                    importedCount += 1;
                  }
                  accountsUpdatedCount += 1;
                }
              } else {
                const existing = skipDuplicates
                  ? await tx.query<{
                      readonly id: number;
                      readonly date: string;
                      readonly posted_date: string | null;
                      readonly amount_cents: number;
                    }>(
                      "SELECT id, date, posted_date, amount_cents FROM credit_card_transactions WHERE credit_card_id = ?",
                      [group.targetId],
                    )
                  : [];
                const matchedExistingIds = new Set<number>();

                const toInsert: RelayStagingRowDbRow[] = [];
                for (const row of group.rows) {
                  const ccAmt = -Number(row.amount_cents);
                  if (skipDuplicates) {
                    const rDate = normalizeToYmd(row.date);
                    const rPosted = row.posted_date
                      ? normalizeToYmd(row.posted_date)
                      : null;
                    const dupMatch = existing.find((ex) => {
                      if (matchedExistingIds.has(ex.id)) return false;
                      if (Number(ex.amount_cents) !== ccAmt) return false;
                      const exDate = normalizeToYmd(ex.date);
                      const exPosted = ex.posted_date
                        ? normalizeToYmd(ex.posted_date)
                        : null;
                      return (
                        exDate === rDate ||
                        (exPosted !== null && exPosted === rDate) ||
                        (rPosted !== null && exDate === rPosted) ||
                        (exPosted !== null &&
                          rPosted !== null &&
                          exPosted === rPosted)
                      );
                    });
                    if (dupMatch) {
                      matchedExistingIds.add(dupMatch.id);
                      skippedDuplicateCount += 1;
                      continue;
                    }
                  }
                  toInsert.push(row);
                }

                if (toInsert.length > 0) {
                  const cardRow = await tx.queryOne<{
                    readonly institution_id: number | null;
                    readonly opening_balance_cents: number;
                  }>(
                    "SELECT institution_id, opening_balance_cents FROM credit_cards WHERE id = ?",
                    [group.targetId],
                  );
                  const prevOldest = await tx.queryOne<{
                    readonly oldest_at: string | null;
                  }>(
                    "SELECT MIN(date) AS oldest_at FROM credit_card_transactions WHERE credit_card_id = ?",
                    [group.targetId],
                  );
                  historicalCheckByGroup.set(`credit_card:${group.targetId}`, {
                    targetType: "credit_card",
                    targetId: group.targetId,
                    previousOldestDate: prevOldest?.oldest_at ?? null,
                    previousOpeningBalanceCents: Number(
                      cardRow?.opening_balance_cents ?? 0,
                    ),
                    insertedItems: toInsert.map((r) => ({
                      date: r.date,
                      amountCents: -Number(r.amount_cents),
                    })),
                  });
                  const institutionId = cardRow?.institution_id ?? null;
                  const importId = randomUUID();
                  await tx.execute(
                    `INSERT INTO credit_card_imports (import_id, credit_card_id, filename, imported_at)
                     VALUES (?, ?, ?, ?)`,
                    [
                      importId,
                      group.targetId,
                      review.filename || "SoFi-Relay.csv",
                      now,
                    ],
                  );
                  for (const row of toInsert) {
                    const ccAmt = -Number(row.amount_cents);
                    const commonRes = await tx.execute(
                      "INSERT INTO transactions (datasource, institution_id) VALUES (?, ?)",
                      [relayDatasource, institutionId],
                    );
                    const newTxnId = commonRes.lastInsertRowid;
                    newlyInsertedTxnIds.add(newTxnId);
                    const category = ccAmt > 0 ? row.primary_category : null;
                    await tx.execute(
                      `INSERT INTO credit_card_transactions (
                         credit_card_id, transaction_id, amount_cents,
                         expense_primary_category, description, date, posted_date,
                         import_id, created_at
                       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                      [
                        group.targetId,
                        newTxnId,
                        ccAmt,
                        category,
                        row.description,
                        row.date,
                        row.posted_date,
                        importId,
                        now,
                      ],
                    );
                    importedCount += 1;
                  }
                  accountsUpdatedCount += 1;
                }
              }
            }

            // Stage candidate internal transfers and credit card payments (±3 day window, exact amount)
            // involving at least one newly imported transaction into the shared auto-link review view
            if (newlyInsertedTxnIds.size > 0) {
              const MS_PER_DAY = 24 * 60 * 60 * 1000;
              const MAX_DAYS = 3;

              const existingLinks = await tx.query<{
                readonly from_transaction_id: number;
                readonly to_transaction_id: number;
              }>(
                "SELECT from_transaction_id, to_transaction_id FROM self_transfers",
              );
              const linkedIds = new Set<number>();
              for (const l of existingLinks) {
                linkedIds.add(Number(l.from_transaction_id));
                linkedIds.add(Number(l.to_transaction_id));
              }

              const bankDebits = await tx.query<{
                readonly transaction_id: number;
                readonly account_id: number;
                readonly occurred_at: string;
                readonly amount_cents: number;
                readonly description: string;
              }>(
                `SELECT transaction_id, account_id, occurred_at, amount_cents, description
                 FROM bank_transactions
                 WHERE amount_cents < 0
                 ORDER BY occurred_at ASC, id ASC`,
              );

              const bankCredits = await tx.query<{
                readonly transaction_id: number;
                readonly account_id: number;
                readonly occurred_at: string;
                readonly amount_cents: number;
              }>(
                `SELECT transaction_id, account_id, occurred_at, amount_cents
                 FROM bank_transactions
                 WHERE amount_cents > 0
                 ORDER BY occurred_at ASC, id ASC`,
              );

              const ccPayments = await tx.query<{
                readonly transaction_id: number;
                readonly credit_card_id: number;
                readonly date: string;
                readonly amount_cents: number;
              }>(
                `SELECT transaction_id, credit_card_id, date, amount_cents
                 FROM credit_card_transactions
                 WHERE amount_cents < 0
                 ORDER BY date ASC, id ASC`,
              );

              const stagedPairs: Array<{
                readonly fromId: number;
                readonly toId: number;
                readonly description: string;
                readonly diffDays: number;
              }> = [];

              for (const debit of bankDebits) {
                const fromId = Number(debit.transaction_id);
                if (linkedIds.has(fromId)) continue;
                const absAmt = Math.abs(Number(debit.amount_cents));
                const debitMs = parseTimestampMs(
                  normalizeToYmd(debit.occurred_at),
                );
                if (Number.isNaN(debitMs)) continue;

                let bestToId: number | null = null;
                let bestDiff = Number.POSITIVE_INFINITY;

                // 1) Check credit card payment credits (money transferred TO a credit card)
                for (const cp of ccPayments) {
                  const toId = Number(cp.transaction_id);
                  if (linkedIds.has(toId)) continue;
                  if (
                    !newlyInsertedTxnIds.has(fromId) &&
                    !newlyInsertedTxnIds.has(toId)
                  ) {
                    continue;
                  }
                  if (Math.abs(Number(cp.amount_cents)) !== absAmt) continue;
                  const toMs = parseTimestampMs(normalizeToYmd(cp.date));
                  const diff = Math.round(Math.abs(debitMs - toMs) / MS_PER_DAY);
                  if (diff <= MAX_DAYS && diff < bestDiff) {
                    bestDiff = diff;
                    bestToId = toId;
                  }
                }

                // 2) Check credits in other bank accounts (internal bank-to-bank transfer)
                for (const bc of bankCredits) {
                  const toId = Number(bc.transaction_id);
                  if (linkedIds.has(toId)) continue;
                  if (Number(bc.account_id) === Number(debit.account_id)) {
                    continue;
                  }
                  if (
                    !newlyInsertedTxnIds.has(fromId) &&
                    !newlyInsertedTxnIds.has(toId)
                  ) {
                    continue;
                  }
                  if (Number(bc.amount_cents) !== absAmt) continue;
                  const toMs = parseTimestampMs(
                    normalizeToYmd(bc.occurred_at),
                  );
                  const diff = Math.round(Math.abs(debitMs - toMs) / MS_PER_DAY);
                  if (diff <= MAX_DAYS && diff < bestDiff) {
                    bestDiff = diff;
                    bestToId = toId;
                  }
                }

                if (bestToId !== null) {
                  linkedIds.add(fromId);
                  linkedIds.add(bestToId);
                  stagedPairs.push({
                    fromId,
                    toId: bestToId,
                    description: debit.description ?? "",
                    diffDays: bestDiff,
                  });
                }
              }

              if (stagedPairs.length > 0) {
                const cutoff = new Date(
                  Date.now() - 24 * 60 * 60 * 1000,
                ).toISOString();
                await tx.execute(
                  "DELETE FROM self_transfer_link_staging WHERE created_at < ?",
                  [cutoff],
                );
                autoLinkStagingId = randomUUID();
                await tx.execute(
                  "INSERT INTO self_transfer_link_staging (staging_id, created_at) VALUES (?, ?)",
                  [autoLinkStagingId, now],
                );
                for (const pair of stagedPairs) {
                  await tx.execute(
                    `INSERT INTO self_transfer_link_staging_rows (
                       staging_id, from_transaction_id, to_transaction_id,
                       description, date_diff_days, vetoed
                     ) VALUES (?, ?, ?, ?, ?, 0)`,
                    [
                      autoLinkStagingId,
                      pair.fromId,
                      pair.toId,
                      pair.description,
                      pair.diffDays,
                    ],
                  );
                }
                candidateSelfTransferCount = stagedPairs.length;
              }
            }

            const explicitOpeningTargets = new Set<string>();
            // Derive & persist de facto opening_balance_cents for accounts that had no prior value
            for (const acct of review.accounts) {
              if (
                acct.resolutionStatus === "skipped" ||
                !acct.targetType ||
                acct.targetId === null ||
                acct.hasPriorValue ||
                acct.reportedBalanceCents === null ||
                acct.computedOpeningBalanceCents === null
              ) {
                continue;
              }
              explicitOpeningTargets.add(`${acct.targetType}:${acct.targetId}`);
              if (acct.targetType === "bank") {
                await tx.execute(
                  `UPDATE accounts
                   SET opening_balance_cents = ?, updated_at = ?
                   WHERE id = ?`,
                  [acct.computedOpeningBalanceCents, now, acct.targetId],
                );
              } else {
                await tx.execute(
                  `UPDATE credit_cards
                   SET opening_balance_cents = ?, updated_at = ?
                   WHERE id = ?`,
                  [acct.computedOpeningBalanceCents, now, acct.targetId],
                );
              }
            }

            // Adjust initial adjustment when historical records older than previous oldest were imported
            for (const [key, hist] of historicalCheckByGroup.entries()) {
              if (explicitOpeningTargets.has(key)) continue;
              await adjustOpeningBalanceForHistoricalRecords(
                tx,
                hist.targetType,
                hist.targetId,
                hist.previousOldestDate,
                hist.previousOpeningBalanceCents,
                hist.insertedItems,
              );
            }

            // Compute & persist balance_cents (and sync initial adjustment) for every updated bank account and credit card
            for (const group of grouped.values()) {
              if (group.targetType === "bank") {
                await recomputeBankAccountBalances(tx, group.targetId);
              } else {
                await recomputeCreditCardBalances(tx, group.targetId);
              }
            }

            // Update sync_timestamp for all mapped accounts referenced in the SoFi Relay CSV
            if (isCurrent) {
              for (const group of grouped.values()) {
                await tx.execute(
                  `INSERT INTO account_sync_status (account_type, account_id, sync_timestamp)
                   VALUES (?, ?, ?)
                   ON CONFLICT(account_type, account_id) DO UPDATE SET
                     sync_timestamp = excluded.sync_timestamp`,
                  [group.targetType, group.targetId, now],
                );
              }
            }

            await tx.execute(
              "DELETE FROM relay_csv_staging WHERE staging_id = ? AND user_id = ?",
              [params.stagingId, params.userId],
            );
          });

          return {
            importedCount,
            skippedDuplicateCount,
            accountsUpdatedCount,
            skippedAccountCount,
            candidateSelfTransferCount,
            autoLinkStagingId,
          };
        },
        catch: (cause) =>
          new FinanceRepositoryError({
            message: "Failed to commit SoFi Relay CSV import",
            cause,
          }),
      });
    }),

  cancelRelayStaging: (userId, stagingId) =>
    Effect.tryPromise({
      try: async () => {
        await db.execute(
          "DELETE FROM relay_csv_staging WHERE staging_id = ? AND user_id = ?",
          [stagingId, userId],
        );
      },
      catch: (cause) =>
        new FinanceRepositoryError({
          message: `Failed to cancel staged SoFi Relay import ${stagingId}`,
          cause,
        }),
    }),

  listUserMappings: (userId) =>
    Effect.tryPromise({
      try: async () => {
        const rows = await db.query<MappingDbRow>(
          `SELECT id, user_id, csv_account_name, target_type, target_id, created_at, updated_at
           FROM relay_account_mappings
           WHERE user_id = ?
           ORDER BY csv_account_name COLLATE NOCASE ASC`,
          [userId],
        );
        return rows.map(mapMappingRow);
      },
      catch: (cause) =>
        new FinanceRepositoryError({
          message: "Failed to load saved SoFi Relay account mappings",
          cause,
        }),
    }),
});

export const RelayImportServiceLive = Layer.effect(
  RelayImportService,
  Effect.map(AppDatabase, makeRelayImportService),
);
