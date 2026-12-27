import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Context, Layer } from "effect";

export interface AuthConfig {
  readonly enabled: boolean;
  readonly cookieSecret: string;
  readonly cookieName: string;
  readonly cookieSecure: boolean;
  readonly cookieMaxAgeSeconds: number;
  readonly requiredRole: string;
  readonly passwordIterations: number;
  readonly passwordKeyLengthBits: number;
}

export interface AppConfigValue {
  readonly port: number;
  readonly host: string;
  readonly appRoot: string;
  readonly dbPath: string;
  readonly authSchemaPath: string;
  readonly financeSchemaPath: string;
  readonly publicDir: string;
  readonly auth: AuthConfig;
}

export class AppConfig extends Context.Tag("AppConfig")<
  AppConfig,
  AppConfigValue
>() {}

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const defaultAppRoot = path.resolve(currentDir, "..");

const parseAndLoadEnvFile = (filePath: string): void => {
  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    return;
  }
  const content = readFileSync(filePath, "utf-8");
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) {
      continue;
    }
    const withoutExport = trimmed.startsWith("export ")
      ? trimmed.slice("export ".length).trim()
      : trimmed;
    const eqIndex = withoutExport.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const key = withoutExport.slice(0, eqIndex).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      continue;
    }
    let value = withoutExport.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
};

export const makeAppConfig = (
  overrides?: Partial<AppConfigValue>,
): AppConfigValue => {
  const appRoot = overrides?.appRoot ?? defaultAppRoot;
  parseAndLoadEnvFile(path.join(appRoot, ".env"));

  const rawDbPath = process.env.DB_PATH ?? "./data/homerward.db";
  const dbPath =
    overrides?.dbPath ??
    (path.isAbsolute(rawDbPath) ? rawDbPath : path.resolve(appRoot, rawDbPath));

  const parsedPort = Number.parseInt(process.env.PORT ?? "3000", 10);
  const port = overrides?.port ?? (Number.isNaN(parsedPort) ? 3000 : parsedPort);
  const host = overrides?.host ?? process.env.HOST ?? "127.0.0.1";

  const authEnabledRaw = (process.env.AUTH_ENABLED ?? "true").trim().toLowerCase();
  const authEnabled = authEnabledRaw !== "false";

  return {
    port,
    host,
    appRoot,
    dbPath,
    authSchemaPath:
      overrides?.authSchemaPath ?? path.join(appRoot, "db", "auth-schema.sql"),
    financeSchemaPath:
      overrides?.financeSchemaPath ??
      path.join(appRoot, "db", "finance-schema.sql"),
    publicDir: overrides?.publicDir ?? path.join(appRoot, "public"),
    auth: overrides?.auth ?? {
      enabled: authEnabled,
      cookieSecret: process.env.AUTH_COOKIE_SECRET ?? "",
      cookieName: process.env.AUTH_COOKIE_NAME ?? "homerward_auth",
      cookieSecure:
        (process.env.AUTH_COOKIE_SECURE ?? "false").toLowerCase() === "true",
      cookieMaxAgeSeconds: 30 * 24 * 60 * 60,
      requiredRole: (process.env.AUTH_REQUIRED_ROLE ?? "USER")
        .trim()
        .toUpperCase(),
      passwordIterations:
        Number.parseInt(process.env.PASSWORD_ENC_ITERATIONS ?? "65536", 10) ||
        65536,
      passwordKeyLengthBits:
        Number.parseInt(process.env.PASSWORD_ENC_KEY_LEN ?? "512", 10) || 512,
    },
  };
};

export const AppConfigLive = Layer.sync(AppConfig, () => makeAppConfig());

export const makeAppConfigLayer = (
  overrides: Partial<AppConfigValue>,
): Layer.Layer<AppConfig> => Layer.succeed(AppConfig, makeAppConfig(overrides));
