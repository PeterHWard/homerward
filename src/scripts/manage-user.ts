import { Effect, Layer, ManagedRuntime } from "effect";
import { AppConfigLive } from "../config.js";
import { AppDatabaseLive } from "../db.js";
import { encodePassword, generateSalt } from "../features/auth/crypto.js";
import {
  AuthRepository,
  AuthRepositoryLive,
} from "../features/auth/repository.js";

const usage = (): void => {
  console.log(`Usage:
  npm run manage-user -- upsert --email <email> --password <password> [--first <name>] [--last <name>] [--roles USER,ADMIN] [--inactive]
  npm run manage-user -- disable --email <email>
  npm run manage-user -- enable --email <email>
  npm run manage-user -- list`);
};

const parseFlags = (args: ReadonlyArray<string>): Record<string, string | boolean> => {
  const out: Record<string, string | boolean> = {};
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = args[i + 1];
    if (next && !next.startsWith("--")) {
      out[key] = next;
      i += 1;
    } else {
      out[key] = true;
    }
  }
  return out;
};

const main = async (): Promise<void> => {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === "--help" || command === "-h") {
    usage();
    return;
  }

  const dbLayer = AppDatabaseLive.pipe(Layer.provide(AppConfigLive));
  const repoLayer = AuthRepositoryLive.pipe(Layer.provide(dbLayer));
  const runtime = ManagedRuntime.make(repoLayer);

  try {
    const flags = parseFlags(rest);
    if (command === "list") {
      const users = await runtime.runPromise(
        Effect.flatMap(AuthRepository, (repo) => repo.listUsers()),
      );
      if (users.length === 0) {
        console.log("No users found.");
      } else {
        for (const u of users) {
          console.log(
            `#${u.id}  ${u.email}  active=${u.isActive}  roles=[${u.roles.join(", ")}]`,
          );
        }
      }
      return;
    }

    if (command === "upsert") {
      const email = typeof flags.email === "string" ? flags.email.trim() : "";
      const password =
        typeof flags.password === "string" ? flags.password : "";
      if (!email || !password) {
        console.error("Both --email and --password are required.");
        usage();
        process.exitCode = 1;
        return;
      }
      if (password.length < 8) {
        console.error("Password must be at least 8 characters long.");
        process.exitCode = 1;
        return;
      }
      const rolesRaw =
        typeof flags.roles === "string" ? flags.roles : "USER";
      const roles = rolesRaw
        .split(",")
        .map((r) => r.trim().toUpperCase())
        .filter(Boolean);
      const salt = generateSalt();
      const passwordHash = encodePassword(password, salt);

      const saved = await runtime.runPromise(
        Effect.flatMap(AuthRepository, (repo) =>
          repo.upsertUser({
            email,
            firstName: typeof flags.first === "string" ? flags.first : "",
            lastName: typeof flags.last === "string" ? flags.last : "",
            passwordHash,
            salt,
            isActive: flags.inactive !== true,
            roles,
          }),
        ),
      );
      console.log(
        `Saved user #${saved.id}: ${saved.email} (active=${saved.isActive}, roles=[${saved.roles.join(", ")}])`,
      );
      return;
    }

    if (command === "disable" || command === "enable") {
      const email = typeof flags.email === "string" ? flags.email.trim() : "";
      if (!email) {
        console.error("--email is required.");
        usage();
        process.exitCode = 1;
        return;
      }
      const updated = await runtime.runPromise(
        Effect.flatMap(AuthRepository, (repo) =>
          repo.setActive(email, command === "enable"),
        ),
      );
      if (!updated) {
        console.error(`No user found with email ${email}`);
        process.exitCode = 1;
      } else {
        console.log(
          `${command === "enable" ? "Enabled" : "Disabled"} user ${email}`,
        );
      }
      return;
    }

    console.error(`Unknown command: ${command}`);
    usage();
    process.exitCode = 1;
  } finally {
    await runtime.dispose();
  }
};

void main();
