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

export const openSqliteAppDatabase = (config: AppConfigValue): SqlClient => {
  mkdirSync(path.dirname(config.dbPath), { recursive: true });
  const instance = new DatabaseSync(config.dbPath);
  instance.exec("PRAGMA journal_mode = WAL;");
  instance.exec("PRAGMA foreign_keys = ON;");
  instance.exec(readFileSync(config.authSchemaPath, "utf-8"));
  instance.exec(readFileSync(config.financeSchemaPath, "utf-8"));

  // Lightweight column migration for existing SQLite databases created before import tracking
  const txnCols = instance
    .prepare("PRAGMA table_info(transactions)")
    .all() as unknown as ReadonlyArray<{ readonly name: string }>;
  if (!txnCols.some((c) => c.name === "import_id")) {
    instance.exec(
      "ALTER TABLE transactions ADD COLUMN import_id TEXT REFERENCES transaction_imports(import_id) ON DELETE CASCADE;",
    );
    instance.exec(
      "CREATE INDEX IF NOT EXISTS idx_transactions_import_id ON transactions (import_id);",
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
