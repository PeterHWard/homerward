import { Context, Data, Effect, Layer } from "effect";
import { AppDatabase, type SqlClient } from "../../db.js";

export interface StoredUserRecord {
  readonly id: number;
  readonly email: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly passwordHash: string;
  readonly salt: string;
  readonly isActive: boolean;
  readonly roles: ReadonlyArray<string>;
}

export interface UpsertUserInput {
  readonly email: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly passwordHash: string;
  readonly salt: string;
  readonly isActive: boolean;
  readonly roles: ReadonlyArray<string>;
}

export class AuthRepositoryError extends Data.TaggedError(
  "AuthRepositoryError",
)<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export interface AuthRepositoryApi {
  readonly findById: (
    id: number,
  ) => Effect.Effect<StoredUserRecord | null, AuthRepositoryError>;
  readonly findByEmail: (
    email: string,
  ) => Effect.Effect<StoredUserRecord | null, AuthRepositoryError>;
  readonly upsertUser: (
    input: UpsertUserInput,
  ) => Effect.Effect<StoredUserRecord, AuthRepositoryError>;
  readonly setActive: (
    email: string,
    isActive: boolean,
  ) => Effect.Effect<boolean, AuthRepositoryError>;
  readonly listUsers: () => Effect.Effect<
    ReadonlyArray<Omit<StoredUserRecord, "passwordHash" | "salt">>,
    AuthRepositoryError
  >;
  readonly ping: () => Effect.Effect<boolean, never>;
}

export class AuthRepository extends Context.Tag("AuthRepository")<
  AuthRepository,
  AuthRepositoryApi
>() {}

interface UserRow {
  readonly id: number;
  readonly email: string;
  readonly first_name: string;
  readonly last_name: string;
  readonly password_hash: string;
  readonly salt: string;
  readonly is_active: number;
  readonly roles_csv: string | null;
}

const parseRolesCsv = (csv: string | null): ReadonlyArray<string> => {
  if (!csv) return [];
  return csv
    .split(",")
    .map((r) => r.trim().toUpperCase())
    .filter(Boolean);
};

const mapRow = (row: UserRow): StoredUserRecord => ({
  id: Number(row.id),
  email: row.email,
  firstName: row.first_name ?? "",
  lastName: row.last_name ?? "",
  passwordHash: row.password_hash,
  salt: row.salt,
  isActive: Number(row.is_active) === 1,
  roles: parseRolesCsv(row.roles_csv),
});

const USER_SELECT = `
  SELECT
    u.id,
    u.email,
    u.first_name,
    u.last_name,
    u.password_hash,
    u.salt,
    u.is_active,
    (SELECT GROUP_CONCAT(role, ',') FROM user_roles WHERE user_id = u.id) AS roles_csv
  FROM users u
`;

export const makeAuthRepository = (db: SqlClient): AuthRepositoryApi => ({
  findById: (id) =>
    Effect.tryPromise({
      try: async () => {
        const row = await db.queryOne<UserRow>(`${USER_SELECT} WHERE u.id = ?`, [
          id,
        ]);
        return row ? mapRow(row) : null;
      },
      catch: (cause) =>
        new AuthRepositoryError({
          message: `Failed to load user #${id}`,
          cause,
        }),
    }),

  findByEmail: (email) =>
    Effect.tryPromise({
      try: async () => {
        const row = await db.queryOne<UserRow>(
          `${USER_SELECT} WHERE u.email = ? COLLATE NOCASE`,
          [email.trim()],
        );
        return row ? mapRow(row) : null;
      },
      catch: (cause) =>
        new AuthRepositoryError({
          message: `Failed to load user by email`,
          cause,
        }),
    }),

  upsertUser: (input) =>
    Effect.tryPromise({
      try: async () => {
        const now = new Date().toISOString();
        const email = input.email.trim().toLowerCase();
        const normalizedRoles = Array.from(
          new Set(
            input.roles
              .map((r) => r.trim().toUpperCase())
              .filter((r) => r.length > 0),
          ),
        );

        const userId = await db.withTransaction(async (tx) => {
          const existing = await tx.queryOne<{ readonly id: number }>(
            "SELECT id FROM users WHERE email = ? COLLATE NOCASE",
            [email],
          );

          let id: number;
          if (existing) {
            id = Number(existing.id);
            await tx.execute(
              `UPDATE users
               SET first_name = ?, last_name = ?, password_hash = ?, salt = ?, is_active = ?, updated_at = ?
               WHERE id = ?`,
              [
                input.firstName.trim(),
                input.lastName.trim(),
                input.passwordHash,
                input.salt,
                input.isActive ? 1 : 0,
                now,
                id,
              ],
            );
            await tx.execute("DELETE FROM user_roles WHERE user_id = ?", [id]);
          } else {
            const res = await tx.execute(
              `INSERT INTO users (email, first_name, last_name, password_hash, salt, is_active, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                email,
                input.firstName.trim(),
                input.lastName.trim(),
                input.passwordHash,
                input.salt,
                input.isActive ? 1 : 0,
                now,
                now,
              ],
            );
            id = res.lastInsertRowid;
          }

          for (const role of normalizedRoles) {
            await tx.execute(
              "INSERT OR IGNORE INTO user_roles (user_id, role) VALUES (?, ?)",
              [id, role],
            );
          }

          return id;
        });

        const saved = await db.queryOne<UserRow>(
          `${USER_SELECT} WHERE u.id = ?`,
          [userId],
        );
        if (!saved) {
          throw new Error("Upserted user could not be reloaded");
        }
        return mapRow(saved);
      },
      catch: (cause) =>
        new AuthRepositoryError({
          message: `Failed to save user ${input.email}`,
          cause,
        }),
    }),

  setActive: (email, isActive) =>
    Effect.tryPromise({
      try: async () => {
        const res = await db.execute(
          `UPDATE users SET is_active = ?, updated_at = ? WHERE email = ? COLLATE NOCASE`,
          [isActive ? 1 : 0, new Date().toISOString(), email.trim()],
        );
        return res.changes > 0;
      },
      catch: (cause) =>
        new AuthRepositoryError({
          message: `Failed to update active status for ${email}`,
          cause,
        }),
    }),

  listUsers: () =>
    Effect.tryPromise({
      try: async () => {
        const rows = await db.query<UserRow>(
          `${USER_SELECT} ORDER BY u.email COLLATE NOCASE ASC`,
        );
        return rows.map((row) => {
          const mapped = mapRow(row);
          return {
            id: mapped.id,
            email: mapped.email,
            firstName: mapped.firstName,
            lastName: mapped.lastName,
            isActive: mapped.isActive,
            roles: mapped.roles,
          };
        });
      },
      catch: (cause) =>
        new AuthRepositoryError({
          message: "Failed to list users",
          cause,
        }),
    }),

  ping: () =>
    Effect.tryPromise({
      try: async () => {
        await db.queryOne("SELECT 1 AS ok");
        return true;
      },
      catch: () => false,
    }).pipe(Effect.catchAll(() => Effect.succeed(false))),
});

export const AuthRepositoryLive = Layer.effect(
  AuthRepository,
  Effect.map(AppDatabase, makeAuthRepository),
);
