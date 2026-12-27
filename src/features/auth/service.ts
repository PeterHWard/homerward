import type { IncomingMessage } from "node:http";
import { Context, Data, Effect, Layer } from "effect";
import { AppConfig } from "../../config.js";
import type { AuthenticatedPrincipal } from "../../http/router.js";
import {
  buildAuthCookie,
  buildClearAuthCookie,
  encodePassword,
  generateSalt,
  parseCookies,
  signAuthToken,
  verifyAuthToken,
  verifyPassword,
} from "./crypto.js";
import { AuthRepository, type StoredUserRecord } from "./repository.js";

export type AuthUser = AuthenticatedPrincipal;

export class AuthError extends Data.TaggedError("AuthError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export interface AuthServiceApi {
  readonly enabled: boolean;
  readonly verifyLogin: (
    email: string,
    password: string,
  ) => Effect.Effect<AuthUser | null, AuthError>;
  readonly authenticateRequest: (
    req: IncomingMessage,
  ) => Effect.Effect<AuthUser | null, AuthError>;
  readonly createSessionCookie: (userId: number, req: IncomingMessage) => string;
  readonly clearSessionCookie: (req: IncomingMessage) => string;
  readonly createOrUpdateUser: (params: {
    readonly email: string;
    readonly password: string;
    readonly firstName?: string;
    readonly lastName?: string;
    readonly roles: ReadonlyArray<string>;
    readonly isActive?: boolean;
  }) => Effect.Effect<AuthUser, AuthError>;
  readonly checkReady: () => Effect.Effect<boolean, never>;
}

export class AuthService extends Context.Tag("AuthService")<
  AuthService,
  AuthServiceApi
>() {}

const isHttpsRequest = (
  req: IncomingMessage,
  configuredSecure: boolean,
): boolean => {
  if (configuredSecure) return true;
  const proto = req.headers["x-forwarded-proto"];
  if (typeof proto === "string") {
    return proto.split(",")[0]?.trim().toLowerCase() === "https";
  }
  return false;
};

const toPrincipal = (record: StoredUserRecord): AuthUser => ({
  id: record.id,
  email: record.email,
  firstName: record.firstName,
  lastName: record.lastName,
  roles: record.roles,
});

const isPermitted = (
  record: StoredUserRecord,
  requiredRole: string,
): boolean => {
  if (!record.isActive) return false;
  if (record.roles.length === 0) return false;
  if (!requiredRole) return true;
  return (
    record.roles.includes(requiredRole) || record.roles.includes("ADMIN")
  );
};

export const AuthServiceLive = Layer.effect(
  AuthService,
  Effect.gen(function* () {
    const config = yield* AppConfig;
    const repo = yield* AuthRepository;
    const authCfg = config.auth;

    const createOrUpdateUser: AuthServiceApi["createOrUpdateUser"] = (params) =>
      Effect.gen(function* () {
        const email = params.email.trim().toLowerCase();
        if (!email || !email.includes("@")) {
          return yield* Effect.fail(
            new AuthError({ message: "A valid email address is required." }),
          );
        }
        if (params.password.length < 8) {
          return yield* Effect.fail(
            new AuthError({
              message: "Password must be at least 8 characters long.",
            }),
          );
        }
        const salt = generateSalt();
        const passwordHash = encodePassword(
          params.password,
          salt,
          authCfg.passwordIterations,
          authCfg.passwordKeyLengthBits,
        );
        const saved = yield* repo
          .upsertUser({
            email,
            firstName: params.firstName ?? "",
            lastName: params.lastName ?? "",
            passwordHash,
            salt,
            isActive: params.isActive ?? true,
            roles: params.roles,
          })
          .pipe(
            Effect.mapError(
              (err) =>
                new AuthError({
                  message: err.message,
                  cause: err,
                }),
            ),
          );
        return toPrincipal(saved);
      });

    if (!authCfg.enabled) {
      return {
        enabled: false,
        verifyLogin: () => Effect.succeed(null),
        authenticateRequest: () => Effect.succeed(null),
        createSessionCookie: () => "",
        clearSessionCookie: () => "",
        createOrUpdateUser,
        checkReady: () => repo.ping(),
      } satisfies AuthServiceApi;
    }

    if (!authCfg.cookieSecret) {
      return yield* Effect.fail(
        new AuthError({
          message:
            "AUTH_ENABLED=true requires AUTH_COOKIE_SECRET to be set in the environment.",
        }),
      );
    }

    const verifyLogin: AuthServiceApi["verifyLogin"] = (email, password) =>
      Effect.gen(function* () {
        const trimmedEmail = email.trim();
        if (!trimmedEmail || !password) return null;
        const record = yield* repo.findByEmail(trimmedEmail).pipe(
          Effect.mapError(
            (err) =>
              new AuthError({
                message: "Failed to verify credentials.",
                cause: err,
              }),
          ),
        );
        if (!record) return null;
        const valid = verifyPassword(
          password,
          record.passwordHash,
          record.salt,
          authCfg.passwordIterations,
          authCfg.passwordKeyLengthBits,
        );
        if (!valid) return null;
        return isPermitted(record, authCfg.requiredRole)
          ? toPrincipal(record)
          : null;
      });

    const authenticateRequest: AuthServiceApi["authenticateRequest"] = (req) =>
      Effect.gen(function* () {
        const cookies = parseCookies(req.headers.cookie);
        const token = cookies[authCfg.cookieName];
        if (!token) return null;
        const userId = verifyAuthToken(token, authCfg.cookieSecret);
        if (userId === null) return null;
        const record = yield* repo.findById(userId).pipe(
          Effect.mapError(
            (err) =>
              new AuthError({
                message: "Failed to authenticate session.",
                cause: err,
              }),
          ),
        );
        if (!record) return null;
        return isPermitted(record, authCfg.requiredRole)
          ? toPrincipal(record)
          : null;
      });

    const createSessionCookie: AuthServiceApi["createSessionCookie"] = (
      userId,
      req,
    ) => {
      const token = signAuthToken(
        userId,
        authCfg.cookieSecret,
        authCfg.cookieMaxAgeSeconds,
      );
      return buildAuthCookie({
        name: authCfg.cookieName,
        value: token,
        maxAgeSeconds: authCfg.cookieMaxAgeSeconds,
        secure: isHttpsRequest(req, authCfg.cookieSecure),
      });
    };

    const clearSessionCookie: AuthServiceApi["clearSessionCookie"] = (req) =>
      buildClearAuthCookie({
        name: authCfg.cookieName,
        secure: isHttpsRequest(req, authCfg.cookieSecure),
      });

    return {
      enabled: true,
      verifyLogin,
      authenticateRequest,
      createSessionCookie,
      clearSessionCookie,
      createOrUpdateUser,
      checkReady: () => repo.ping(),
    } satisfies AuthServiceApi;
  }),
);
