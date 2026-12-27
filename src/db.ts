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
          transaction_id INTEGER PRIMARY KEY AUTOINCREMENT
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

  // Ensure staging rows table has expense_primary_category for existing DBs
  const stagingRowCols = instance
    .prepare("PRAGMA table_info(csv_import_staging_rows)")
    .all() as unknown as ReadonlyArray<{ readonly name: string }>;
  if (
    stagingRowCols.length > 0 &&
    !stagingRowCols.some((c) => c.name === "expense_primary_category")
  ) {
    instance.exec(
      "ALTER TABLE csv_import_staging_rows ADD COLUMN expense_primary_category TEXT;",
    );
  }

  // Ensure bank_transactions has is_credit_card_payment for existing DBs
  const bankTxnCols = instance
    .prepare("PRAGMA table_info(bank_transactions)")
    .all() as unknown as ReadonlyArray<{ readonly name: string }>;
  if (
    bankTxnCols.length > 0 &&
    !bankTxnCols.some((c) => c.name === "is_credit_card_payment")
  ) {
    instance.exec(
      "ALTER TABLE bank_transactions ADD COLUMN is_credit_card_payment INTEGER NOT NULL DEFAULT 0 CHECK (is_credit_card_payment IN (0, 1));",
    );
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
