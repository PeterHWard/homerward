import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { Context, Data, Effect, Layer } from "effect";
import { AppConfig, type AppConfigValue } from "./config.js";

export class DatabaseInitError extends Data.TaggedError("DatabaseInitError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export interface SqlExecResult {
  readonly changes: number;
  readonly lastInsertRowid: number;
}

export interface SqlQueryExecutor {
  readonly query: <T = Record<string, unknown>>(
    sql: string,
    params?: ReadonlyArray<unknown>,
  ) => Promise<ReadonlyArray<T>>;
  readonly queryOne: <T = Record<string, unknown>>(
    sql: string,
    params?: ReadonlyArray<unknown>,
  ) => Promise<T | undefined>;
  readonly execute: (
    sql: string,
    params?: ReadonlyArray<unknown>,
  ) => Promise<SqlExecResult>;
  readonly exec: (sql: string) => Promise<void>;
}

export interface SqlClient extends SqlQueryExecutor {
  readonly withTransaction: <A>(
    fn: (tx: SqlQueryExecutor) => Promise<A>,
  ) => Promise<A>;
  readonly close: () => Promise<void>;
}

export class AppDatabase extends Context.Tag("AppDatabase")<
  AppDatabase,
  SqlClient
>() {}

export const isUniqueConstraintError = (err: unknown): boolean => {
  const msg = err instanceof Error ? err.message : String(err);
  return /UNIQUE constraint failed/i.test(msg);
};

export const isForeignKeyError = (err: unknown): boolean => {
  const msg = err instanceof Error ? err.message : String(err);
  return /FOREIGN KEY constraint failed/i.test(msg);
};

const toSqliteParams = (
  params: ReadonlyArray<unknown>,
): Array<SQLInputValue> =>
  params.map((p) => {
    if (p === undefined || p === null) return null;
    if (typeof p === "boolean") return p ? 1 : 0;
    if (
      typeof p === "string" ||
      typeof p === "number" ||
      typeof p === "bigint" ||
      p instanceof Uint8Array
    ) {
      return p;
    }
    return String(p);
  });

export const wrapSqliteDatabase = (instance: DatabaseSync): SqlClient => {
  const executor: SqlQueryExecutor = {
    query: async <T = Record<string, unknown>>(
      sql: string,
      params: ReadonlyArray<unknown> = [],
    ) =>
      instance
        .prepare(sql)
        .all(...toSqliteParams(params)) as unknown as ReadonlyArray<T>,
    queryOne: async <T = Record<string, unknown>>(
      sql: string,
      params: ReadonlyArray<unknown> = [],
    ) =>
      instance
        .prepare(sql)
        .get(...toSqliteParams(params)) as unknown as T | undefined,
    execute: async (sql: string, params: ReadonlyArray<unknown> = []) => {
      const res = instance.prepare(sql).run(...toSqliteParams(params));
      return {
        changes: Number(res.changes),
        lastInsertRowid: Number(res.lastInsertRowid),
      };
    },
    exec: async (sql: string) => {
      instance.exec(sql);
    },
  };

  return {
    ...executor,
    withTransaction: async <A>(fn: (tx: SqlQueryExecutor) => Promise<A>) => {
      instance.exec("BEGIN");
      try {
        const result = await fn(executor);
        instance.exec("COMMIT");
        return result;
      } catch (err) {
        instance.exec("ROLLBACK");
        throw err;
      }
    },
    close: async () => {
      instance.close();
    },
  };
};

const migrateLegacyTransactionsTableIfNeeded = (
  instance: DatabaseSync,
): void => {
  const txnCols = instance
    .prepare("PRAGMA table_info(transactions)")
    .all() as unknown as ReadonlyArray<{ readonly name: string }>;

  // If `transactions` exists and has `account_id`, it is the legacy bank-transactions table.
  // Migrate it losslessly into common `transactions(transaction_id)` + `bank_transactions`.
  if (txnCols.some((c) => c.name === "account_id")) {
    const hasImportId = txnCols.some((c) => c.name === "import_id");
    instance.exec("PRAGMA foreign_keys = OFF;");
    instance.exec("BEGIN;");
    try {
      instance.exec("DROP INDEX IF EXISTS idx_transactions_account_occurred;");
      instance.exec("DROP INDEX IF EXISTS idx_transactions_import_id;");
      instance.exec("ALTER TABLE transactions RENAME TO bank_transactions_legacy;");

      instance.exec(`
        CREATE TABLE IF NOT EXISTS transactions (
          transaction_id INTEGER PRIMARY KEY AUTOINCREMENT,
          datasource TEXT NOT NULL DEFAULT 'manual-add'
        );
      `);

      instance.exec(`
        CREATE TABLE IF NOT EXISTS transaction_imports (
          import_id TEXT PRIMARY KEY,
          account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
          filename TEXT NOT NULL DEFAULT '',
          imported_at TEXT NOT NULL
        );
      `);

      instance.exec(`
        CREATE TABLE IF NOT EXISTS bank_transactions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          transaction_id INTEGER NOT NULL UNIQUE REFERENCES transactions(transaction_id) ON DELETE CASCADE,
          account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
          occurred_at TEXT NOT NULL,
          amount_cents INTEGER NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          expense_primary_category TEXT,
          import_id TEXT REFERENCES transaction_imports(import_id) ON DELETE CASCADE,
          created_at TEXT NOT NULL,
          CHECK (amount_cents <= 0 OR expense_primary_category IS NULL)
        );
      `);

      const legacyRows = instance
        .prepare(
          hasImportId
            ? `SELECT id, account_id, occurred_at, amount_cents, description, notes, import_id, created_at
               FROM bank_transactions_legacy
               ORDER BY id ASC`
            : `SELECT id, account_id, occurred_at, amount_cents, description, notes, NULL AS import_id, created_at
               FROM bank_transactions_legacy
               ORDER BY id ASC`,
        )
        .all() as unknown as ReadonlyArray<{
        readonly id: number;
        readonly account_id: number;
        readonly occurred_at: string;
        readonly amount_cents: number;
        readonly description: string;
        readonly notes: string;
        readonly import_id: string | null;
        readonly created_at: string;
      }>;

      const insertCommon = instance.prepare(
        "INSERT INTO transactions (transaction_id) VALUES (?)",
      );
      const insertBank = instance.prepare(
        `INSERT INTO bank_transactions (
           id, transaction_id, account_id, occurred_at, amount_cents,
           description, notes, expense_primary_category, import_id, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      );

      for (const row of legacyRows) {
        insertCommon.run(row.id);
        insertBank.run(
          row.id,
          row.id,
          row.account_id,
          row.occurred_at,
          row.amount_cents,
          row.description ?? "",
          row.notes ?? "",
          row.import_id ?? null,
          row.created_at,
        );
      }

      instance.exec("DROP TABLE bank_transactions_legacy;");
      instance.exec("COMMIT;");
    } catch (err) {
      instance.exec("ROLLBACK;");
      throw err;
    } finally {
      instance.exec("PRAGMA foreign_keys = ON;");
    }
  }
};

export const openSqliteAppDatabase = (config: AppConfigValue): SqlClient => {
  mkdirSync(path.dirname(config.dbPath), { recursive: true });
  const instance = new DatabaseSync(config.dbPath);
  instance.exec("PRAGMA journal_mode = WAL;");
  instance.exec("PRAGMA foreign_keys = ON;");
  instance.exec(readFileSync(config.authSchemaPath, "utf-8"));

  migrateLegacyTransactionsTableIfNeeded(instance);

  instance.exec(readFileSync(config.financeSchemaPath, "utf-8"));

  // Ensure common transactions table has datasource and institution_id columns for existing DBs
  const commonTxnCols = instance
    .prepare("PRAGMA table_info(transactions)")
    .all() as unknown as ReadonlyArray<{ readonly name: string }>;
  if (commonTxnCols.length > 0) {
    if (!commonTxnCols.some((c) => c.name === "datasource")) {
      instance.exec(
        "ALTER TABLE transactions ADD COLUMN datasource TEXT NOT NULL DEFAULT 'manual-add';",
      );
    }
    if (!commonTxnCols.some((c) => c.name === "institution_id")) {
      instance.exec(
        "ALTER TABLE transactions ADD COLUMN institution_id INTEGER REFERENCES institutions(id) ON DELETE SET NULL;",
      );
    }
  }
  instance.exec(
    "CREATE INDEX IF NOT EXISTS idx_transactions_institution_id ON transactions (institution_id);",
  );

  // Ensure staging rows table has expense_primary_category, transaction_type, and self-transfer columns for existing DBs
  const stagingRowCols = instance
    .prepare("PRAGMA table_info(csv_import_staging_rows)")
    .all() as unknown as ReadonlyArray<{ readonly name: string }>;
  if (stagingRowCols.length > 0) {
    if (!stagingRowCols.some((c) => c.name === "expense_primary_category")) {
      instance.exec(
        "ALTER TABLE csv_import_staging_rows ADD COLUMN expense_primary_category TEXT;",
      );
    }
    if (!stagingRowCols.some((c) => c.name === "transaction_type")) {
      instance.exec(
        "ALTER TABLE csv_import_staging_rows ADD COLUMN transaction_type TEXT NOT NULL DEFAULT 'payment';",
      );
    }
    if (!stagingRowCols.some((c) => c.name === "is_suspected_self_transfer")) {
      instance.exec(
        "ALTER TABLE csv_import_staging_rows ADD COLUMN is_suspected_self_transfer INTEGER NOT NULL DEFAULT 0;",
      );
    }
    if (!stagingRowCols.some((c) => c.name === "linked_transaction_id")) {
      instance.exec(
        "ALTER TABLE csv_import_staging_rows ADD COLUMN linked_transaction_id INTEGER REFERENCES transactions(transaction_id) ON DELETE SET NULL;",
      );
    }
  }

  // Ensure credit card staging rows table has self-transfer columns for existing DBs
  const ccStagingRowCols = instance
    .prepare("PRAGMA table_info(credit_card_csv_staging_rows)")
    .all() as unknown as ReadonlyArray<{ readonly name: string }>;
  if (ccStagingRowCols.length > 0) {
    if (!ccStagingRowCols.some((c) => c.name === "is_suspected_self_transfer")) {
      instance.exec(
        "ALTER TABLE credit_card_csv_staging_rows ADD COLUMN is_suspected_self_transfer INTEGER NOT NULL DEFAULT 0;",
      );
    }
    if (!ccStagingRowCols.some((c) => c.name === "linked_transaction_id")) {
      instance.exec(
        "ALTER TABLE credit_card_csv_staging_rows ADD COLUMN linked_transaction_id INTEGER REFERENCES transactions(transaction_id) ON DELETE SET NULL;",
      );
    }
  }

  // Ensure bank_transactions has is_credit_card_payment and transaction_type for existing DBs
  const bankTxnCols = instance
    .prepare("PRAGMA table_info(bank_transactions)")
    .all() as unknown as ReadonlyArray<{ readonly name: string }>;
  if (bankTxnCols.length > 0) {
    if (!bankTxnCols.some((c) => c.name === "is_credit_card_payment")) {
      instance.exec(
        "ALTER TABLE bank_transactions ADD COLUMN is_credit_card_payment INTEGER NOT NULL DEFAULT 0 CHECK (is_credit_card_payment IN (0, 1));",
      );
    }
    if (!bankTxnCols.some((c) => c.name === "transaction_type")) {
      instance.exec(
        "ALTER TABLE bank_transactions ADD COLUMN transaction_type TEXT NOT NULL DEFAULT 'payment' CHECK (transaction_type IN ('credit', 'payment', 'self-transfer'));",
      );
      instance.exec(
        "UPDATE bank_transactions SET transaction_type = 'credit' WHERE amount_cents > 0;",
      );
      instance.exec(
        "UPDATE bank_transactions SET transaction_type = 'self-transfer' WHERE amount_cents <= 0 AND is_credit_card_payment = 1;",
      );
    }
  }

  // Ensure staging header tables have is_current for existing DBs
  const bankStagingCols = instance
    .prepare("PRAGMA table_info(csv_import_staging)")
    .all() as unknown as ReadonlyArray<{ readonly name: string }>;
  if (
    bankStagingCols.length > 0 &&
    !bankStagingCols.some((c) => c.name === "is_current")
  ) {
    instance.exec(
      "ALTER TABLE csv_import_staging ADD COLUMN is_current INTEGER NOT NULL DEFAULT 1 CHECK (is_current IN (0, 1));",
    );
  }

  const ccStagingCols = instance
    .prepare("PRAGMA table_info(credit_card_csv_staging)")
    .all() as unknown as ReadonlyArray<{ readonly name: string }>;
  if (
    ccStagingCols.length > 0 &&
    !ccStagingCols.some((c) => c.name === "is_current")
  ) {
    instance.exec(
      "ALTER TABLE credit_card_csv_staging ADD COLUMN is_current INTEGER NOT NULL DEFAULT 1 CHECK (is_current IN (0, 1));",
    );
  }

  // Ensure accounts & credit_cards have opening_balance_cents and fold any legacy synthetic Opening Balance rows
  const acctCols = instance
    .prepare("PRAGMA table_info(accounts)")
    .all() as unknown as ReadonlyArray<{ readonly name: string }>;
  if (
    acctCols.length > 0 &&
    !acctCols.some((c) => c.name === "opening_balance_cents")
  ) {
    instance.exec(
      "ALTER TABLE accounts ADD COLUMN opening_balance_cents INTEGER NOT NULL DEFAULT 0;",
    );
    const legacyOpeningRows = instance
      .prepare(
        `SELECT transaction_id, account_id, amount_cents
         FROM bank_transactions
         WHERE lower(trim(description)) IN ('opening balance', 'opening balance (csv)')`,
      )
      .all() as unknown as ReadonlyArray<{
      readonly transaction_id: number;
      readonly account_id: number;
      readonly amount_cents: number;
    }>;
    if (legacyOpeningRows.length > 0) {
      instance.exec("BEGIN;");
      try {
        const addOpening = instance.prepare(
          "UPDATE accounts SET opening_balance_cents = opening_balance_cents + ? WHERE id = ?",
        );
        const delTxn = instance.prepare(
          "DELETE FROM transactions WHERE transaction_id = ?",
        );
        for (const r of legacyOpeningRows) {
          addOpening.run(r.amount_cents, r.account_id);
          delTxn.run(r.transaction_id);
        }
        instance.exec("COMMIT;");
      } catch (err) {
        instance.exec("ROLLBACK;");
        throw err;
      }
    }
  }

  const ccCols = instance
    .prepare("PRAGMA table_info(credit_cards)")
    .all() as unknown as ReadonlyArray<{ readonly name: string }>;
  if (
    ccCols.length > 0 &&
    !ccCols.some((c) => c.name === "opening_balance_cents")
  ) {
    instance.exec(
      "ALTER TABLE credit_cards ADD COLUMN opening_balance_cents INTEGER NOT NULL DEFAULT 0;",
    );
  }

  // Ensure accounts & credit_cards have institution_id and derive/backfill institutions from existing banks & CC issuers
  if (
    acctCols.length > 0 &&
    !acctCols.some((c) => c.name === "institution_id")
  ) {
    instance.exec(
      "ALTER TABLE accounts ADD COLUMN institution_id INTEGER REFERENCES institutions(id) ON DELETE RESTRICT;",
    );
  }
  if (
    ccCols.length > 0 &&
    !ccCols.some((c) => c.name === "institution_id")
  ) {
    instance.exec(
      "ALTER TABLE credit_cards ADD COLUMN institution_id INTEGER REFERENCES institutions(id) ON DELETE RESTRICT;",
    );
  }

  const nowIso = new Date().toISOString();
  const distinctNames = instance
    .prepare(
      `SELECT DISTINCT trim(name) AS name FROM (
         SELECT institution_name AS name FROM accounts WHERE institution_name IS NOT NULL AND trim(institution_name) != ''
         UNION
         SELECT issuer AS name FROM credit_cards WHERE issuer IS NOT NULL AND trim(issuer) != ''
       )`,
    )
    .all() as unknown as ReadonlyArray<{ readonly name: string }>;

  if (distinctNames.length > 0) {
    const insertInst = instance.prepare(
      `INSERT OR IGNORE INTO institutions (name, login_url, created_at, updated_at)
       VALUES (?, '', ?, ?)`,
    );
    for (const row of distinctNames) {
      insertInst.run(row.name, nowIso, nowIso);
    }
  }

  instance.exec(`
    UPDATE accounts
    SET institution_id = (
      SELECT i.id FROM institutions i WHERE i.name = accounts.institution_name COLLATE NOCASE LIMIT 1
    )
    WHERE institution_id IS NULL;
  `);
  instance.exec(`
    UPDATE credit_cards
    SET institution_id = (
      SELECT i.id FROM institutions i WHERE i.name = credit_cards.issuer COLLATE NOCASE LIMIT 1
    )
    WHERE institution_id IS NULL;
  `);
  instance.exec(`
    UPDATE transactions
    SET institution_id = (
      SELECT a.institution_id
      FROM bank_transactions bt
      JOIN accounts a ON a.id = bt.account_id
      WHERE bt.transaction_id = transactions.transaction_id
      LIMIT 1
    )
    WHERE institution_id IS NULL
      AND EXISTS (SELECT 1 FROM bank_transactions bt WHERE bt.transaction_id = transactions.transaction_id);
  `);
  instance.exec(`
    UPDATE transactions
    SET institution_id = (
      SELECT c.institution_id
      FROM credit_card_transactions ct
      JOIN credit_cards c ON c.id = ct.credit_card_id
      WHERE ct.transaction_id = transactions.transaction_id
      LIMIT 1
    )
    WHERE institution_id IS NULL
      AND EXISTS (SELECT 1 FROM credit_card_transactions ct WHERE ct.transaction_id = transactions.transaction_id);
  `);

  const relayAcctCols = instance
    .prepare("PRAGMA table_info(relay_csv_staging_accounts)")
    .all() as unknown as ReadonlyArray<{ readonly name: string }>;
  if (
    relayAcctCols.length > 0 &&
    !relayAcctCols.some((c) => c.name === "reported_balance_cents")
  ) {
    instance.exec(
      "ALTER TABLE relay_csv_staging_accounts ADD COLUMN reported_balance_cents INTEGER;",
    );
  }

  // Relax bank_transactions CHECK constraint so positive self-transfer receiving legs can be tagged 'self-transfer'
  const bankTableMeta = instance
    .prepare(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'bank_transactions'",
    )
    .get() as { readonly sql?: string } | undefined;
  if (
    bankTableMeta?.sql &&
    bankTableMeta.sql.includes("amount_cents > 0 AND transaction_type = 'credit'")
  ) {
    instance.exec("PRAGMA foreign_keys = OFF;");
    instance.exec("BEGIN;");
    try {
      instance.exec("DROP INDEX IF EXISTS idx_bank_transactions_account_occurred;");
      instance.exec("DROP INDEX IF EXISTS idx_bank_transactions_import_id;");
      instance.exec("ALTER TABLE bank_transactions RENAME TO bank_transactions_old_chk;");
      instance.exec(`
        CREATE TABLE bank_transactions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          transaction_id INTEGER NOT NULL UNIQUE REFERENCES transactions(transaction_id) ON DELETE CASCADE,
          account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
          occurred_at TEXT NOT NULL,
          amount_cents INTEGER NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          expense_primary_category TEXT,
          transaction_type TEXT NOT NULL DEFAULT 'payment' CHECK (transaction_type IN ('credit', 'payment', 'self-transfer')),
          is_credit_card_payment INTEGER NOT NULL DEFAULT 0 CHECK (is_credit_card_payment IN (0, 1)),
          import_id TEXT REFERENCES transaction_imports(import_id) ON DELETE CASCADE,
          created_at TEXT NOT NULL,
          CHECK (amount_cents <= 0 OR expense_primary_category IS NULL),
          CHECK (
            (amount_cents > 0 AND transaction_type IN ('credit', 'self-transfer')) OR
            (amount_cents <= 0 AND transaction_type IN ('payment', 'self-transfer'))
          )
        );
      `);
      instance.exec(`
        INSERT INTO bank_transactions (
          id, transaction_id, account_id, occurred_at, amount_cents,
          description, notes, expense_primary_category, transaction_type,
          is_credit_card_payment, import_id, created_at
        )
        SELECT
          id, transaction_id, account_id, occurred_at, amount_cents,
          description, notes, expense_primary_category, transaction_type,
          is_credit_card_payment, import_id, created_at
        FROM bank_transactions_old_chk;
      `);
      instance.exec("DROP TABLE bank_transactions_old_chk;");
      instance.exec(
        "CREATE INDEX IF NOT EXISTS idx_bank_transactions_account_occurred ON bank_transactions (account_id, occurred_at DESC, id DESC);",
      );
      instance.exec(
        "CREATE INDEX IF NOT EXISTS idx_bank_transactions_import_id ON bank_transactions (import_id);",
      );
      instance.exec("COMMIT;");
    } catch (err) {
      instance.exec("ROLLBACK;");
      throw err;
    } finally {
      instance.exec("PRAGMA foreign_keys = ON;");
    }
  }

  // Ensure both legs of any existing self_transfers link are tagged 'self-transfer' in bank_transactions
  instance.exec(`
    UPDATE bank_transactions
    SET transaction_type = 'self-transfer'
    WHERE transaction_type != 'self-transfer'
      AND (
        transaction_id IN (SELECT from_transaction_id FROM self_transfers)
        OR transaction_id IN (SELECT to_transaction_id FROM self_transfers)
      );
  `);

  // Ensure balance_cents exists on bank_transactions and credit_card_transactions and backfill working backward from current balance
  const txnBaseCols = instance
    .prepare("PRAGMA table_info(transactions)")
    .all() as unknown as ReadonlyArray<{ readonly name: string }>;
  if (
    txnBaseCols.length > 0 &&
    !txnBaseCols.some((c) => c.name === "sort_order")
  ) {
    instance.exec(
      "ALTER TABLE transactions ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;",
    );
  }

  const latestBankCols = instance
    .prepare("PRAGMA table_info(bank_transactions)")
    .all() as unknown as ReadonlyArray<{ readonly name: string }>;
  if (
    latestBankCols.length > 0 &&
    !latestBankCols.some((c) => c.name === "balance_cents")
  ) {
    instance.exec(
      "ALTER TABLE bank_transactions ADD COLUMN balance_cents INTEGER;",
    );
  }

  const latestCcTxnCols = instance
    .prepare("PRAGMA table_info(credit_card_transactions)")
    .all() as unknown as ReadonlyArray<{ readonly name: string }>;
  if (
    latestCcTxnCols.length > 0 &&
    !latestCcTxnCols.some((c) => c.name === "balance_cents")
  ) {
    instance.exec(
      "ALTER TABLE credit_card_transactions ADD COLUMN balance_cents INTEGER;",
    );
  }

  // One-off backfill for any accounts with NULL balance_cents (working backward from current balance)
  const bankAccountsNeedingBackfill = instance
    .prepare(
      `SELECT DISTINCT a.id, a.opening_balance_cents
       FROM accounts a
       JOIN bank_transactions bt ON bt.account_id = a.id
       WHERE bt.balance_cents IS NULL`,
    )
    .all() as unknown as ReadonlyArray<{
    readonly id: number;
    readonly opening_balance_cents: number;
  }>;

  if (bankAccountsNeedingBackfill.length > 0) {
    const updateBankBal = instance.prepare(
      "UPDATE bank_transactions SET balance_cents = ? WHERE id = ?",
    );
    instance.exec("BEGIN;");
    try {
      for (const acct of bankAccountsNeedingBackfill) {
        const rows = instance
          .prepare(
            `SELECT id, amount_cents
             FROM bank_transactions
             WHERE account_id = ?
             ORDER BY occurred_at DESC, id DESC`,
          )
          .all(acct.id) as unknown as ReadonlyArray<{
          readonly id: number;
          readonly amount_cents: number;
        }>;
        const txnSum = rows.reduce((s, r) => s + Number(r.amount_cents), 0);
        let running = Number(acct.opening_balance_cents ?? 0) + txnSum;
        for (const r of rows) {
          updateBankBal.run(running, r.id);
          running -= Number(r.amount_cents);
        }
      }
      instance.exec("COMMIT;");
    } catch (err) {
      instance.exec("ROLLBACK;");
      throw err;
    }
  }

  const ccNeedingBackfill = instance
    .prepare(
      `SELECT DISTINCT c.id, c.opening_balance_cents
       FROM credit_cards c
       JOIN credit_card_transactions ct ON ct.credit_card_id = c.id
       WHERE ct.balance_cents IS NULL`,
    )
    .all() as unknown as ReadonlyArray<{
    readonly id: number;
    readonly opening_balance_cents: number;
  }>;

  if (ccNeedingBackfill.length > 0) {
    const updateCcBal = instance.prepare(
      "UPDATE credit_card_transactions SET balance_cents = ? WHERE id = ?",
    );
    instance.exec("BEGIN;");
    try {
      for (const card of ccNeedingBackfill) {
        const rows = instance
          .prepare(
            `SELECT id, amount_cents
             FROM credit_card_transactions
             WHERE credit_card_id = ?
             ORDER BY date DESC, id DESC`,
          )
          .all(card.id) as unknown as ReadonlyArray<{
          readonly id: number;
          readonly amount_cents: number;
        }>;
        const txnSum = rows.reduce((s, r) => s + Number(r.amount_cents), 0);
        let running = Number(card.opening_balance_cents ?? 0) + txnSum;
        for (const r of rows) {
          updateCcBal.run(running, r.id);
          running -= Number(r.amount_cents);
        }
      }
      instance.exec("COMMIT;");
    } catch (err) {
      instance.exec("ROLLBACK;");
      throw err;
    }
  }

  // Ensure every existing bank account and credit card has an initial adjustment_transactions row (from 0 to opening_balance_cents)
  const dayBeforeYmdLocal = (dateStr: string): string => {
    const ymd = dateStr.slice(0, 10);
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
    if (!m) return ymd;
    const d = new Date(
      Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - 1),
    );
    return d.toISOString().slice(0, 10);
  };

  const bankAccountsNeedingInitialAdj = instance
    .prepare(
      `SELECT
         a.id,
         a.institution_id,
         a.opening_balance_cents,
         (SELECT MIN(bt.occurred_at) FROM bank_transactions bt WHERE bt.account_id = a.id) AS oldest_at
       FROM accounts a
       WHERE NOT EXISTS (
         SELECT 1 FROM adjustment_transactions adj
         WHERE adj.account_type = 'bank' AND adj.account_id = a.id AND adj.is_initial = 1
       )`,
    )
    .all() as unknown as ReadonlyArray<{
    readonly id: number;
    readonly institution_id: number | null;
    readonly opening_balance_cents: number;
    readonly oldest_at: string | null;
  }>;

  const ccNeedingInitialAdj = instance
    .prepare(
      `SELECT
         c.id,
         c.institution_id,
         c.opening_balance_cents,
         (SELECT MIN(ct.date) FROM credit_card_transactions ct WHERE ct.credit_card_id = c.id) AS oldest_at
       FROM credit_cards c
       WHERE NOT EXISTS (
         SELECT 1 FROM adjustment_transactions adj
         WHERE adj.account_type = 'credit_card' AND adj.account_id = c.id AND adj.is_initial = 1
       )`,
    )
    .all() as unknown as ReadonlyArray<{
    readonly id: number;
    readonly institution_id: number | null;
    readonly opening_balance_cents: number;
    readonly oldest_at: string | null;
  }>;

  if (
    bankAccountsNeedingInitialAdj.length > 0 ||
    ccNeedingInitialAdj.length > 0
  ) {
    const nowIso = new Date().toISOString();
    const todayYmd = nowIso.slice(0, 10);
    const insertTxn = instance.prepare(
      "INSERT INTO transactions (datasource, institution_id) VALUES ('system-adjustment', ?)",
    );
    const insertAdj = instance.prepare(
      `INSERT INTO adjustment_transactions (
         transaction_id, account_type, account_id, occurred_at,
         is_initial, description, amount_cents, balance_cents,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, 1, 'Initial Balance Adjustment', ?, ?, ?, ?)`,
    );
    instance.exec("BEGIN;");
    try {
      for (const acct of bankAccountsNeedingInitialAdj) {
        const opening = Number(acct.opening_balance_cents ?? 0);
        const occurredAt = acct.oldest_at
          ? dayBeforeYmdLocal(acct.oldest_at)
          : todayYmd;
        const tRes = insertTxn.run(acct.institution_id ?? null);
        insertAdj.run(
          Number(tRes.lastInsertRowid),
          "bank",
          acct.id,
          occurredAt,
          opening,
          opening,
          nowIso,
          nowIso,
        );
      }
      for (const card of ccNeedingInitialAdj) {
        const opening = Number(card.opening_balance_cents ?? 0);
        const occurredAt = card.oldest_at
          ? dayBeforeYmdLocal(card.oldest_at)
          : todayYmd;
        const tRes = insertTxn.run(card.institution_id ?? null);
        insertAdj.run(
          Number(tRes.lastInsertRowid),
          "credit_card",
          card.id,
          occurredAt,
          opening,
          opening,
          nowIso,
          nowIso,
        );
      }
      instance.exec("COMMIT;");
    } catch (err) {
      instance.exec("ROLLBACK;");
      throw err;
    }
  }

  return wrapSqliteDatabase(instance);
};

export const AppDatabaseLive = Layer.scoped(
  AppDatabase,
  Effect.gen(function* () {
    const config = yield* AppConfig;

    return yield* Effect.acquireRelease(
      Effect.try({
        try: () => openSqliteAppDatabase(config),
        catch: (cause) =>
          new DatabaseInitError({
            message: `Failed to initialize SQLite database at ${config.dbPath}`,
            cause,
          }),
      }),
      (instance) => Effect.promise(() => instance.close().catch(() => {})),
    );
  }),
);
