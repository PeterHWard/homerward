import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Effect, ManagedRuntime } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { makeAppConfig, makeAppConfigLayer } from "../src/config.js";
import { openSqliteAppDatabase } from "../src/db.js";
import { AuthService } from "../src/features/auth/service.js";
import {
  CsvParseError,
  parseBankCsv,
  parseCreditCardCsv,
} from "../src/features/finance/csv.js";
import {
  computeAccountStaleness,
  parseDollarsToCents,
  STALE_THRESHOLD_MS,
} from "../src/features/finance/domain.js";
import { FinanceService } from "../src/features/finance/service.js";
import { handleHttpRequest, makeAppLayer } from "../src/index.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("finance domain helpers", () => {
  it("parses dollar strings into integer cents", () => {
    expect(parseDollarsToCents("1250.50")).toBe(125050);
    expect(parseDollarsToCents("$1,250.50")).toBe(125050);
    expect(parseDollarsToCents("-42.10")).toBe(-4210);
    expect(parseDollarsToCents("0")).toBe(0);
    expect(parseDollarsToCents("abc")).toBeNull();
    expect(parseDollarsToCents("")).toBeNull();
  });

  it("flags accounts strictly more than 7 days since last transaction as stale", () => {
    const now = new Date("2026-12-26T12:00:00.000Z");

    const exactSevenDaysAgo = new Date(
      now.getTime() - STALE_THRESHOLD_MS,
    ).toISOString();
    expect(computeAccountStaleness(exactSevenDaysAgo, now).isStale).toBe(false);

    const overSevenDaysAgo = new Date(
      now.getTime() - STALE_THRESHOLD_MS - 1000,
    ).toISOString();
    expect(computeAccountStaleness(overSevenDaysAgo, now).isStale).toBe(true);

    const tenDaysAgo = new Date(
      now.getTime() - 10 * 24 * 60 * 60 * 1000,
    ).toISOString();
    const tenDayResult = computeAccountStaleness(tenDaysAgo, now);
    expect(tenDayResult.isStale).toBe(true);
    expect(tenDayResult.daysSinceLastTransaction).toBe(10);

    expect(computeAccountStaleness(null, now)).toEqual({
      isStale: false,
      daysSinceLastTransaction: null,
    });
  });
});

describe("finance service & SQLite constraints", () => {
  it("enforces unique account names, unique per-institution last 4 digits, bank grouping, and transaction history", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "homerward-finance-"));
    tempDirs.push(dir);

    const configLayer = makeAppConfigLayer({
      dbPath: path.join(dir, "finance.db"),
      auth: {
        enabled: false,
        cookieSecret: "",
        cookieName: "homerward_auth",
        cookieSecure: false,
        cookieMaxAgeSeconds: 3600,
        requiredRole: "USER",
        passwordIterations: 1000,
        passwordKeyLengthBits: 512,
      },
    });
    const runtime = ManagedRuntime.make(makeAppLayer(configLayer));

    try {
      const now = new Date("2026-12-26T12:00:00.000Z");
      const freshTime = new Date(
        now.getTime() - 2 * 24 * 60 * 60 * 1000,
      ).toISOString();
      const staleTime = new Date(
        now.getTime() - 10 * 24 * 60 * 60 * 1000,
      ).toISOString();

      await runtime.runPromise(
        Effect.gen(function* () {
          const finance = yield* FinanceService;

          // Create two accounts at Chase
          const chaseChecking = yield* finance.createAccount({
            name: "Household Checking",
            institutionName: "Chase",
            lastFour: "1234",
            accountType: "checking",
            openingBalanceDollars: "1000.00",
            openingBalanceAt: freshTime,
          });
          const chaseSavings = yield* finance.createAccount({
            name: "Emergency Fund",
            institutionName: "Chase",
            lastFour: "5678",
            accountType: "savings",
            openingBalanceDollars: "5000.00",
            openingBalanceAt: staleTime,
          });

          // Same last four at a DIFFERENT bank is allowed
          const allySavings = yield* finance.createAccount({
            name: "Ally Reserve",
            institutionName: "Ally Bank",
            lastFour: "1234",
            accountType: "savings",
            openingBalanceDollars: "2500.50",
            openingBalanceAt: freshTime,
          });
          expect(allySavings.lastFour).toBe("1234");

          // Duplicate account name (case-insensitive) is rejected
          const dupName = yield* finance
            .createAccount({
              name: "household checking",
              institutionName: "Citi",
              lastFour: "9999",
              accountType: "checking",
            })
            .pipe(Effect.either);
          expect(dupName._tag).toBe("Left");
          if (dupName._tag === "Left") {
            expect(dupName.left._tag).toBe("FinanceConflictError");
          }

          // Duplicate last four at the SAME bank (case-insensitive) is rejected
          const dupLastFour = yield* finance
            .createAccount({
              name: "Chase Secondary",
              institutionName: "chase",
              lastFour: "1234",
              accountType: "checking",
            })
            .pipe(Effect.either);
          expect(dupLastFour._tag).toBe("Left");
          if (dupLastFour._tag === "Left") {
            expect(dupLastFour.left._tag).toBe("FinanceConflictError");
          }

          // Invalid last four & invalid account type rejected
          const badLastFour = yield* finance
            .createAccount({
              name: "Bad Four",
              institutionName: "Citi",
              lastFour: "12a4",
              accountType: "checking",
            })
            .pipe(Effect.either);
          expect(badLastFour._tag).toBe("Left");

          const badType = yield* finance
            .createAccount({
              name: "Bad Type",
              institutionName: "Citi",
              lastFour: "4321",
              accountType: "investment",
            })
            .pipe(Effect.either);
          expect(badType._tag).toBe("Left");

          // Record a debit transaction on Chase Checking
          const txn = yield* finance.createTransaction({
            accountId: chaseChecking.id,
            occurredAt: new Date(now.getTime() - 3600 * 1000).toISOString(),
            amountDollars: "150.25",
            direction: "debit",
            description: "Groceries",
            notes: "Weekly market run",
          });
          expect(txn.amountCents).toBe(-15025);

          // Dashboard groups into 2 bank cards: Ally Bank (1 acct) and Chase (2 accts)
          const dashboard = yield* finance.getDashboard({ now });
          expect(dashboard.totalAccounts).toBe(3);
          expect(dashboard.staleAccounts).toBe(1);
          expect(dashboard.bankCards.length).toBe(2);

          const chaseCard = dashboard.bankCards.find(
            (c) => c.institutionName === "Chase",
          )!;
          expect(chaseCard.accounts.length).toBe(2);
          expect(chaseCard.totalBalanceCents).toBe(100000 - 15025 + 500000);
          expect(chaseCard.staleAccountCount).toBe(1);

          const savingsVm = chaseCard.accounts.find(
            (a) => a.id === chaseSavings.id,
          )!;
          expect(savingsVm.isStale).toBe(true);
          expect(savingsVm.daysSinceLastTransaction).toBe(10);

          const checkingVm = chaseCard.accounts.find(
            (a) => a.id === chaseChecking.id,
          )!;
          expect(checkingVm.isStale).toBe(false);
          expect(checkingVm.currentBalanceCents).toBe(84975);

          // Account detail computes running balances accurately
          const detail = yield* finance.getAccountDetail(chaseChecking.id, now);
          expect(detail.transactions.length).toBe(2);
          expect(detail.transactions[0]!.description).toBe("Groceries");
          expect(detail.transactions[0]!.runningBalanceCents).toBe(84975);
          expect(detail.transactions[1]!.description).toBe("Opening Balance");
          expect(detail.transactions[1]!.runningBalanceCents).toBe(100000);

          // Deleting a transaction recalculates the current balance
          yield* finance.deleteTransaction(chaseChecking.id, txn.id);
          const afterDelete = yield* finance.getAccountDetail(
            chaseChecking.id,
            now,
          );
          expect(afterDelete.account.currentBalanceCents).toBe(100000);
          expect(afterDelete.transactions.length).toBe(1);
        }),
      );
    } finally {
      await runtime.dispose();
    }
  });

  it("renders bank cards, stale flags, and handles Datastar SSE mutations over HTTP", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "homerward-http-"));
    tempDirs.push(dir);

    const configLayer = makeAppConfigLayer({
      dbPath: path.join(dir, "http.db"),
      auth: {
        enabled: true,
        cookieSecret: "http-test-secret",
        cookieName: "homerward_auth",
        cookieSecure: false,
        cookieMaxAgeSeconds: 3600,
        requiredRole: "USER",
        passwordIterations: 1000,
        passwordKeyLengthBits: 512,
      },
    });
    const runtime = ManagedRuntime.make(makeAppLayer(configLayer));
    const server = createServer((req, res) => {
      void runtime.runPromise(handleHttpRequest(req, res));
    });

    try {
      await runtime.runPromise(
        Effect.flatMap(AuthService, (auth) =>
          auth.createOrUpdateUser({
            email: "owner@example.com",
            password: "OwnerPassword123!",
            firstName: "Peter",
            lastName: "Ward",
            roles: ["USER"],
          }),
        ),
      );

      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      // Sign in
      const loginRes = await fetch(`${base}/login`, {
        method: "POST",
        redirect: "manual",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          email: "owner@example.com",
          password: "OwnerPassword123!",
          next: "/finance",
        }),
      });
      const cookie = (loginRes.headers.get("set-cookie") ?? "").split(";")[0]!;

      // Create an account with a 10-day-old opening balance via Datastar POST
      const tenDaysAgo = new Date(
        Date.now() - 10 * 24 * 60 * 60 * 1000,
      ).toISOString();
      const createRes = await fetch(`${base}/finance/accounts`, {
        method: "POST",
        headers: {
          Cookie: cookie,
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify({
          acctName: "Main Checking",
          acctInstitution: "Capital One",
          acctLastFour: "4821",
          acctType: "checking",
          acctOpeningBalance: "3200.00",
          acctOpeningAt: tenDaysAgo,
          financeSearch: "",
          financeStaleOnly: false,
        }),
      });
      expect(createRes.status).toBe(200);
      const sseBody = await createRes.text();
      expect(sseBody).toContain("Capital One");
      expect(sseBody).toContain("Main Checking");
      expect(sseBody).toContain("4821");
      expect(sseBody).toContain("$3,200.00");
      expect(sseBody).toContain("Stale (10d)");

      // Load dashboard page directly and verify bank card + stale flag
      const dashRes = await fetch(`${base}/finance`, {
        headers: { Cookie: cookie },
      });
      expect(dashRes.status).toBe(200);
      const dashHtml = await dashRes.text();
      expect(dashHtml).toContain('data-bank-card="Capital One"');
      expect(dashHtml).toContain('data-stale="true"');
      expect(dashHtml).toContain("Balance as of");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await runtime.dispose();
    }
  });
});

describe("CSV transaction import", () => {
  it("parses Date,Description,Type,Amount,Current balance,Status CSV including quoted fields and pending filtering", () => {
    const csv = [
      "\uFEFFDate,Description,Type,Amount,Current balance,Status",
      "2026-12-14,Mobile Check Deposit,CHECK_DEPOSIT,1362.5,5581.29,Posted",
      '2026-12-13,"Coffee, Bagels & Co.",DEBIT_CARD,-14.75,4218.79,Posted',
      "2026-12-15,Pending Hold,DEBIT_CARD,-20.00,,Pending",
    ].join("\r\n");

    const skippedPending = parseBankCsv(csv);
    expect(skippedPending.format).toBe("sofi");
    expect(skippedPending.transactions.length).toBe(2);
    expect(skippedPending.skippedPendingCount).toBe(1);
    expect(skippedPending.transactions[0]).toMatchObject({
      occurredAt: "2026-12-14",
      description: "Mobile Check Deposit",
      type: "CHECK_DEPOSIT",
      amountCents: 136250,
      currentBalanceCents: 558129,
      status: "Posted",
      notes: "CHECK_DEPOSIT • Posted",
    });
    expect(skippedPending.transactions[1]).toMatchObject({
      occurredAt: "2026-12-13",
      description: "Coffee, Bagels & Co.",
      amountCents: -1475,
      currentBalanceCents: 421879,
    });

    const withPending = parseBankCsv(csv, { includePending: true });
    expect(withPending.transactions.length).toBe(3);
    expect(withPending.skippedPendingCount).toBe(0);

    expect(() => parseBankCsv("Wrong,Header\n1,2")).toThrow(CsvParseError);
  });

  it("migrates an existing legacy SQLite database into common transactions + bank_transactions losslessly", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "homerward-migrate-"));
    tempDirs.push(dir);
    const dbPath = path.join(dir, "legacy.db");

    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        institution_name TEXT NOT NULL COLLATE NOCASE,
        last_four TEXT NOT NULL,
        account_type TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (institution_name, last_four)
      );
      CREATE TABLE transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        occurred_at TEXT NOT NULL,
        amount_cents INTEGER NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
      INSERT INTO accounts (id, name, institution_name, last_four, account_type, created_at, updated_at)
        VALUES (1, 'Legacy Checking', 'Chase', '1111', 'checking', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
      INSERT INTO transactions (id, account_id, occurred_at, amount_cents, description, notes, created_at)
        VALUES (10, 1, '2026-12-01', -2500, 'Legacy Coffee', '', '2026-12-01T00:00:00Z');
    `);
    legacy.close();

    const db = openSqliteAppDatabase(makeAppConfig({ dbPath }));
    try {
      const commonCols = await db.query<{ readonly name: string }>(
        "PRAGMA table_info(transactions)",
      );
      expect(commonCols.map((c) => c.name)).toEqual(["transaction_id"]);

      const bankCols = await db.query<{ readonly name: string }>(
        "PRAGMA table_info(bank_transactions)",
      );
      expect(bankCols.some((c) => c.name === "transaction_id")).toBe(true);
      expect(bankCols.some((c) => c.name === "import_id")).toBe(true);
      expect(bankCols.some((c) => c.name === "expense_primary_category")).toBe(
        true,
      );

      const migrated = await db.queryOne<{
        readonly transaction_id: number;
        readonly description: string;
        readonly amount_cents: number;
      }>("SELECT transaction_id, description, amount_cents FROM bank_transactions WHERE id = 10");
      expect(migrated).toEqual({
        transaction_id: 10,
        description: "Legacy Coffee",
        amount_cents: -2500,
      });
    } finally {
      await db.close();
    }
  });

  it("seeds opening balance on empty accounts, deduplicates overlapping re-uploads, and handles multipart HTTP upload", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "homerward-csv-"));
    tempDirs.push(dir);

    const configLayer = makeAppConfigLayer({
      dbPath: path.join(dir, "csv.db"),
      auth: {
        enabled: true,
        cookieSecret: "csv-test-secret",
        cookieName: "homerward_auth",
        cookieSecure: false,
        cookieMaxAgeSeconds: 3600,
        requiredRole: "USER",
        passwordIterations: 1000,
        passwordKeyLengthBits: 512,
      },
    });
    const runtime = ManagedRuntime.make(makeAppLayer(configLayer));
    const server = createServer((req, res) => {
      void runtime.runPromise(handleHttpRequest(req, res));
    });

    try {
      const accountId = await runtime.runPromise(
        Effect.gen(function* () {
          const auth = yield* AuthService;
          yield* auth.createOrUpdateUser({
            email: "csv@example.com",
            password: "CsvPassword123!",
            roles: ["USER"],
          });
          const finance = yield* FinanceService;
          const acct = yield* finance.createAccount({
            name: "SoFi Checking",
            institutionName: "SoFi",
            lastFour: "4063",
            accountType: "checking",
          });
          return acct.id;
        }),
      );

      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      const loginRes = await fetch(`${base}/login`, {
        method: "POST",
        redirect: "manual",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          email: "csv@example.com",
          password: "CsvPassword123!",
          next: `/finance/accounts/${accountId}`,
        }),
      });
      const cookie = (loginRes.headers.get("set-cookie") ?? "").split(";")[0]!;

      const csv1 = [
        "Date,Description,Type,Amount,Current balance,Status",
        "2026-12-14,Mobile Check Deposit,CHECK_DEPOSIT,1362.5,5581.29,Posted",
        "2026-12-12,Coffee Shop,DEBIT_CARD,-5.00,4218.79,Posted",
        "2026-12-12,Coffee Shop,DEBIT_CARD,-5.00,4223.79,Posted",
      ].join("\n");

      // Step 1: Upload stages the CSV (in-file duplicates with no DB match are NOT flagged)
      const form1 = new FormData();
      form1.append(
        "file",
        new File([csv1], "SOFI-Checking.csv", { type: "text/csv" }),
      );
      form1.append("seedOpeningBalance", "true");

      const upload1 = await fetch(
        `${base}/finance/accounts/${accountId}/import-csv`,
        {
          method: "POST",
          redirect: "manual",
          headers: { Cookie: cookie },
          body: form1,
        },
      );
      expect(upload1.status).toBe(303);
      const stageLoc1 = upload1.headers.get("location") ?? "";
      expect(stageLoc1).toMatch(
        new RegExp(`^/finance/accounts/${accountId}/imports/stage/`),
      );
      const stagingId1 = decodeURIComponent(stageLoc1.split("/").pop()!);

      // Review page shows 0 suspected duplicates and Balance Verified
      const review1Res = await fetch(`${base}${stageLoc1}`, {
        headers: { Cookie: cookie },
      });
      expect(review1Res.status).toBe(200);
      const review1Html = await review1Res.text();
      expect(review1Html).toContain("No suspected duplicates found");
      expect(review1Html).toContain("Balance Verified");

      // Commit staged import 1
      const commit1 = await fetch(
        `${base}/finance/accounts/${accountId}/imports/stage/${encodeURIComponent(stagingId1)}/commit`,
        {
          method: "POST",
          redirect: "manual",
          headers: { Cookie: cookie },
        },
      );
      expect(commit1.status).toBe(303);
      const commitLoc1 = decodeURIComponent(
        commit1.headers.get("location") ?? "",
      );
      expect(commitLoc1).toContain("Imported 3 transaction(s)");
      expect(commitLoc1).toContain("opening balance");

      // Verify current balance matches the CSV's latest Current balance ($5,581.29)
      const detail1 = await runtime.runPromise(
        Effect.flatMap(FinanceService, (f) => f.getAccountDetail(accountId)),
      );
      expect(detail1.account.currentBalanceCents).toBe(558129);
      expect(detail1.account.lastTransactionAt).toBe("2026-12-14");
      expect(detail1.transactions.length).toBe(4); // Opening Balance + 3 CSV rows
      expect(detail1.imports.length).toBe(1);
      const firstImport = detail1.imports[0]!;
      expect(firstImport.importId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );
      expect(firstImport.filename).toBe("SOFI-Checking.csv");
      expect(firstImport.transactionCount).toBe(4);
      expect(Date.parse(firstImport.importedAt)).not.toBeNaN();
      for (const txn of detail1.transactions) {
        expect(txn.importId).toBe(firstImport.importId);
      }

      // Step 2: Upload overlapping CSV with existing date+amount matches
      // Includes:
      // - 2026-12-15 Grocery Store (-81.29) -> new
      // - 2026-12-14 Mobile Check Deposit (+1362.50) -> suspected duplicate (drop)
      // - 2026-12-12 Coffee Shop (-5.00) -> suspected duplicate (keep: a 3rd coffee that day!)
      // Projected balance after dropping Check Deposit and keeping Grocery + 3rd Coffee:
      // 5581.29 - 81.29 - 5.00 = 5495.00 (matches CSV Current balance 5495.00!)
      const csv2 = [
        "Date,Description,Type,Amount,Current balance,Status",
        "2026-12-15,Grocery Store,DEBIT_CARD,-81.29,5495.00,Posted",
        "2026-12-14,Mobile Check Deposit,CHECK_DEPOSIT,1362.5,5576.29,Posted",
        "2026-12-12,Coffee Shop,DEBIT_CARD,-5.00,4213.79,Posted",
      ].join("\n");

      const form2 = new FormData();
      form2.append(
        "file",
        new File([csv2], "SOFI-Checking-2.csv", { type: "text/csv" }),
      );
      form2.append("seedOpeningBalance", "true");

      const upload2 = await fetch(
        `${base}/finance/accounts/${accountId}/import-csv`,
        {
          method: "POST",
          redirect: "manual",
          headers: { Cookie: cookie },
          body: form2,
        },
      );
      expect(upload2.status).toBe(303);
      const stageLoc2 = upload2.headers.get("location") ?? "";
      const stagingId2 = decodeURIComponent(stageLoc2.split("/").pop()!);

      const review2 = await runtime.runPromise(
        Effect.flatMap(FinanceService, (f) =>
          f.getStagedImportReview(accountId, stagingId2),
        ),
      );
      expect(review2.duplicates.length).toBe(2);
      expect(review2.pendingDuplicateCount).toBe(2);

      // Attempting to commit while duplicates are pending is rejected
      const blockedCommit = await fetch(
        `${base}/finance/accounts/${accountId}/imports/stage/${encodeURIComponent(stagingId2)}/commit`,
        {
          method: "POST",
          redirect: "manual",
          headers: { Cookie: cookie },
        },
      );
      expect(blockedCommit.status).toBe(303);
      expect(
        decodeURIComponent(blockedCommit.headers.get("location") ?? ""),
      ).toContain("remaining suspected duplicate");

      // Step through duplicates via Datastar SSE decision endpoint:
      // 1) Keep the -5.00 Coffee Shop row
      const coffeeDup = review2.duplicates.find(
        (d) => d.row.amountCents === -500,
      )!;
      const checkDup = review2.duplicates.find(
        (d) => d.row.amountCents === 136250,
      )!;

      const dec1 = await fetch(
        `${base}/finance/accounts/${accountId}/imports/stage/${encodeURIComponent(stagingId2)}/rows/${coffeeDup.row.id}/decision?decision=keep&index=0`,
        {
          method: "POST",
          headers: { Cookie: cookie, Accept: "text/event-stream" },
        },
      );
      expect(dec1.status).toBe(200);

      // 2) Keep Check Deposit temporarily -> causes balance mismatch -> commit blocked without acknowledgement
      await fetch(
        `${base}/finance/accounts/${accountId}/imports/stage/${encodeURIComponent(stagingId2)}/rows/${checkDup.row.id}/decision?decision=keep&index=1`,
        {
          method: "POST",
          headers: { Cookie: cookie, Accept: "text/event-stream" },
        },
      );
      const mismatchCommit = await fetch(
        `${base}/finance/accounts/${accountId}/imports/stage/${encodeURIComponent(stagingId2)}/commit`,
        {
          method: "POST",
          redirect: "manual",
          headers: { Cookie: cookie },
        },
      );
      expect(mismatchCommit.status).toBe(303);
      expect(
        decodeURIComponent(mismatchCommit.headers.get("location") ?? ""),
      ).toContain("Projected balance does not match");

      // 3) Drop the duplicate Check Deposit -> projected balance now matches $5,495.00!
      const dec2 = await fetch(
        `${base}/finance/accounts/${accountId}/imports/stage/${encodeURIComponent(stagingId2)}/rows/${checkDup.row.id}/decision?decision=drop&index=1`,
        {
          method: "POST",
          headers: { Cookie: cookie, Accept: "text/event-stream" },
        },
      );
      expect(dec2.status).toBe(200);
      const dec2Body = await dec2.text();
      expect(dec2Body).toContain("Balance Verified");

      // Commit succeeds now that duplicates are resolved and balance agrees
      const commit2 = await fetch(
        `${base}/finance/accounts/${accountId}/imports/stage/${encodeURIComponent(stagingId2)}/commit`,
        {
          method: "POST",
          redirect: "manual",
          headers: { Cookie: cookie },
        },
      );
      expect(commit2.status).toBe(303);
      const loc2 = decodeURIComponent(commit2.headers.get("location") ?? "");
      expect(loc2).toContain("Imported 2 transaction(s)");
      expect(loc2).toContain("1 duplicate(s) dropped");

      const detail2 = await runtime.runPromise(
        Effect.flatMap(FinanceService, (f) => f.getAccountDetail(accountId)),
      );
      expect(detail2.account.currentBalanceCents).toBe(549500);
      expect(detail2.transactions.length).toBe(6);
      expect(detail2.imports.length).toBe(2);

      // Undo only the second import via HTTP DELETE and verify balance & rows revert to first import
      const secondImport = detail2.imports.find(
        (imp) => imp.importId !== firstImport.importId,
      )!;
      expect(secondImport.transactionCount).toBe(2);

      const undoRes = await fetch(
        `${base}/finance/accounts/${accountId}/imports/${encodeURIComponent(secondImport.importId)}`,
        {
          method: "DELETE",
          headers: {
            Cookie: cookie,
            Accept: "text/event-stream",
          },
        },
      );
      expect(undoRes.status).toBe(200);
      const undoBody = await undoRes.text();
      expect(undoBody).toContain("Undid CSV import (2 transaction(s) removed).");

      const detailAfterUndo = await runtime.runPromise(
        Effect.flatMap(FinanceService, (f) => f.getAccountDetail(accountId)),
      );
      expect(detailAfterUndo.account.currentBalanceCents).toBe(558129);
      expect(detailAfterUndo.transactions.length).toBe(4);
      expect(detailAfterUndo.imports.length).toBe(1);
      expect(detailAfterUndo.imports[0]!.importId).toBe(firstImport.importId);

      // Step 3: Cancelling a staged import leaves transactions untouched
      const form3 = new FormData();
      form3.append(
        "file",
        new File([csv2], "SOFI-Cancel.csv", { type: "text/csv" }),
      );
      const upload3 = await fetch(
        `${base}/finance/accounts/${accountId}/import-csv`,
        {
          method: "POST",
          redirect: "manual",
          headers: { Cookie: cookie },
          body: form3,
        },
      );
      const stagingId3 = decodeURIComponent(
        (upload3.headers.get("location") ?? "").split("/").pop()!,
      );
      const cancelRes = await fetch(
        `${base}/finance/accounts/${accountId}/imports/stage/${encodeURIComponent(stagingId3)}/cancel`,
        {
          method: "POST",
          redirect: "manual",
          headers: { Cookie: cookie },
        },
      );
      expect(cancelRes.status).toBe(303);
      const detailAfterCancel = await runtime.runPromise(
        Effect.flatMap(FinanceService, (f) => f.getAccountDetail(accountId)),
      );
      expect(detailAfterCancel.transactions.length).toBe(4);
      expect(detailAfterCancel.imports.length).toBe(1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await runtime.dispose();
    }
  });

  it("warns on misaligned existing records, locates oldest misaligned transaction, and supports force upload", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "homerward-val-"));
    tempDirs.push(dir);

    const configLayer = makeAppConfigLayer({
      dbPath: path.join(dir, "val.db"),
      auth: {
        enabled: false,
        cookieSecret: "",
        cookieName: "homerward_auth",
        cookieSecure: false,
        cookieMaxAgeSeconds: 3600,
        requiredRole: "USER",
        passwordIterations: 1000,
        passwordKeyLengthBits: 512,
      },
    });
    const runtime = ManagedRuntime.make(makeAppLayer(configLayer));

    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const finance = yield* FinanceService;
          const acct = yield* finance.createAccount({
            name: "Validation Checking",
            institutionName: "SoFi",
            lastFour: "7777",
            accountType: "checking",
            openingBalanceDollars: "1000.00",
            openingBalanceAt: "2026-12-01",
          });

          // Upload a CSV where existing records ($1,000.00) do NOT match CSV starting balance ($1,050.00)
          // AND row 3 is already misaligned ($1,000 - $50 = $950 vs CSV $1,000)
          const badCsv = [
            "Date,Description,Type,Amount,Current balance,Status",
            "2026-12-14,Deposit,ACH,100.00,1100.00,Posted",
            "2026-12-12,Dinner,DEBIT_CARD,-50.00,1000.00,Posted",
          ].join("\n");

          const staged = yield* finance.stageTransactionsCsv({
            accountId: acct.id,
            csvText: badCsv,
            filename: "misaligned.csv",
          });

          // Existing records warning triggered ($1000 existing vs $1050 expected before Dec 12)
          expect(staged.balanceValidation.existingBalanceWarning).not.toBeNull();
          expect(
            staged.balanceValidation.existingBalanceWarning!.discrepancyCents,
          ).toBe(-5000);

          // Merged balance is not balanced
          expect(staged.balanceValidation.isBalanced).toBe(false);
          expect(staged.balanceValidation.discrepancyCents).toBe(-5000);

          // Oldest misaligned transaction is CSV Row #3 (2026-12-12 Dinner)
          expect(
            staged.balanceValidation.oldestMisalignedTransaction,
          ).toMatchObject({
            csvRowNumber: 3,
            occurredAt: "2026-12-12",
            description: "Dinner",
            computedBalanceCents: 95000,
            csvCurrentBalanceCents: 100000,
            discrepancyCents: -5000,
          });

          // Normal commit rejects
          const rejected = yield* finance
            .commitStagedImport(acct.id, staged.staging.stagingId)
            .pipe(Effect.either);
          expect(rejected._tag).toBe("Left");

          // Force upload commits as-is despite validation errors
          const forced = yield* finance.commitStagedImport(
            acct.id,
            staged.staging.stagingId,
            { forceUpload: true },
          );
          expect(forced.importedCount).toBe(2);
          expect(forced.importId).not.toBeNull();

          const detail = yield* finance.getAccountDetail(acct.id);
          expect(detail.transactions.length).toBe(3);
          expect(detail.account.currentBalanceCents).toBe(105000);
        }),
      );
    } finally {
      await runtime.dispose();
    }
  });

  it("enforces expense_primary_category (user-defined on debits, always null on credits) and common transaction_id", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "homerward-cat-"));
    tempDirs.push(dir);

    const configLayer = makeAppConfigLayer({
      dbPath: path.join(dir, "cat.db"),
      auth: {
        enabled: false,
        cookieSecret: "",
        cookieName: "homerward_auth",
        cookieSecure: false,
        cookieMaxAgeSeconds: 3600,
        requiredRole: "USER",
        passwordIterations: 1000,
        passwordKeyLengthBits: 512,
      },
    });
    const runtime = ManagedRuntime.make(makeAppLayer(configLayer));

    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const finance = yield* FinanceService;
          const acct = yield* finance.createAccount({
            name: "Daily Checking",
            institutionName: "Chase",
            lastFour: "2222",
            accountType: "checking",
          });
          const card = yield* finance.createCreditCard({
            name: "Venture X",
            issuer: "Capital One",
            lastFourDigits: "2699",
          });

          const bankDebit = yield* finance.createTransaction({
            accountId: acct.id,
            occurredAt: "2026-12-20",
            amountDollars: "45.00",
            direction: "debit",
            description: "Supermarket",
            expensePrimaryCategory: "Groceries",
          });
          expect(bankDebit.expensePrimaryCategory).toBe("Groceries");

          const bankCredit = yield* finance.createTransaction({
            accountId: acct.id,
            occurredAt: "2026-12-21",
            amountDollars: "1000.00",
            direction: "credit",
            description: "Payroll",
            expensePrimaryCategory: "ShouldBeIgnored",
          });
          expect(bankCredit.expensePrimaryCategory).toBeNull();

          // Attempting to set category on a bank credit keeps it null
          const updatedCredit = yield* finance.updateBankTransactionCategory(
            acct.id,
            bankCredit.id,
            "Income",
          );
          expect(updatedCredit.expensePrimaryCategory).toBeNull();

          const ccCharge = yield* finance.createCreditCardTransaction({
            creditCardId: card.id,
            date: "2026-12-20",
            amountDollars: "3.00",
            direction: "debit",
            description: "MTA*NYCT PAYGO",
            expensePrimaryCategory: "Transit",
          });
          expect(ccCharge.expensePrimaryCategory).toBe("Transit");

          const ccPayment = yield* finance.createCreditCardTransaction({
            creditCardId: card.id,
            date: "2026-12-22",
            amountDollars: "3.00",
            direction: "credit",
            description: "Autopay",
            expensePrimaryCategory: "ShouldBeNull",
          });
          expect(ccPayment.expensePrimaryCategory).toBeNull();

          // All transaction_ids are unique across bank & credit card tables
          const ids = new Set([
            bankDebit.transactionId,
            bankCredit.transactionId,
            ccCharge.transactionId,
            ccPayment.transactionId,
          ]);
          expect(ids.size).toBe(4);

          const categories = yield* finance.listExpenseCategories();
          expect(categories).toEqual(["Groceries", "Transit"]);
        }),
      );
    } finally {
      await runtime.dispose();
    }
  });
});

describe("Credit cards & credit card CSV import", () => {
  it("parses Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit CSV", () => {
    const csv = [
      "Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit",
      "2026-12-20,2026-12-22,2699,MTA*NYCT PAYGO,Other Travel,3.00,",
      "2026-12-21,2026-12-23,2699,CAPITAL ONE AUTOPAY,Payment/Credit,,50.00",
    ].join("\n");

    const parsed = parseCreditCardCsv(csv);
    expect(parsed.format).toBe("capital_one");
    expect(parsed.transactions.length).toBe(2);
    expect(parsed.transactions[0]).toMatchObject({
      date: "2026-12-20",
      postedDate: "2026-12-22",
      cardNo: "2699",
      description: "MTA*NYCT PAYGO",
      expensePrimaryCategory: "Other Travel",
      amountCents: 300,
    });
    expect(parsed.transactions[1]).toMatchObject({
      date: "2026-12-21",
      postedDate: "2026-12-23",
      cardNo: "2699",
      description: "CAPITAL ONE AUTOPAY",
      expensePrimaryCategory: null,
      amountCents: -5000,
    });
  });

  it("enforces credit card constraints, stages CSV with duplicate & balance checks, supports force upload and undo over HTTP", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "homerward-cc-"));
    tempDirs.push(dir);

    const configLayer = makeAppConfigLayer({
      dbPath: path.join(dir, "cc.db"),
      auth: {
        enabled: true,
        cookieSecret: "cc-test-secret",
        cookieName: "homerward_auth",
        cookieSecure: false,
        cookieMaxAgeSeconds: 3600,
        requiredRole: "USER",
        passwordIterations: 1000,
        passwordKeyLengthBits: 512,
      },
    });
    const runtime = ManagedRuntime.make(makeAppLayer(configLayer));
    const server = createServer((req, res) => {
      void runtime.runPromise(handleHttpRequest(req, res));
    });

    try {
      const cardId = await runtime.runPromise(
        Effect.gen(function* () {
          const auth = yield* AuthService;
          yield* auth.createOrUpdateUser({
            email: "cc@example.com",
            password: "CcPassword123!",
            roles: ["USER"],
          });
          const finance = yield* FinanceService;
          const card = yield* finance.createCreditCard({
            name: "Capital One Savor",
            issuer: "Capital One",
            lastFourDigits: "2699",
          });

          // Duplicate name rejected
          const dupName = yield* finance
            .createCreditCard({
              name: "capital one savor",
              issuer: "Chase",
              lastFourDigits: "9999",
            })
            .pipe(Effect.either);
          expect(dupName._tag).toBe("Left");

          // Duplicate (issuer, last_four_digits) rejected
          const dupIssuerLast4 = yield* finance
            .createCreditCard({
              name: "Another CapOne",
              issuer: "capital one",
              lastFourDigits: "2699",
            })
            .pipe(Effect.either);
          expect(dupIssuerLast4._tag).toBe("Left");

          // Same last 4 at different issuer allowed
          const otherIssuer = yield* finance.createCreditCard({
            name: "Chase Freedom",
            issuer: "Chase",
            lastFourDigits: "2699",
          });
          expect(otherIssuer.lastFourDigits).toBe("2699");

          return card.id;
        }),
      );

      await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
      );
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      const loginRes = await fetch(`${base}/login`, {
        method: "POST",
        redirect: "manual",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          email: "cc@example.com",
          password: "CcPassword123!",
          next: `/finance/credit-cards/${cardId}`,
        }),
      });
      const cookie = (loginRes.headers.get("set-cookie") ?? "").split(";")[0]!;

      // Upload CSV with expected balance $28.00 (3.00 + 25.00 = 28.00)
      const csv1 = [
        "Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit",
        "2026-12-20,2026-12-22,2699,MTA*NYCT PAYGO,Other Travel,3.00,",
        "2026-12-21,2026-12-22,2699,BISTRO,Dining,25.00,",
      ].join("\n");

      const form1 = new FormData();
      form1.append("file", new File([csv1], "capone.csv", { type: "text/csv" }));
      form1.append("expectedBalance", "28.00");

      const upload1 = await fetch(
        `${base}/finance/credit-cards/${cardId}/import-csv`,
        {
          method: "POST",
          redirect: "manual",
          headers: { Cookie: cookie },
          body: form1,
        },
      );
      expect(upload1.status).toBe(303);
      const stageLoc1 = upload1.headers.get("location") ?? "";
      const stagingId1 = decodeURIComponent(stageLoc1.split("/").pop()!);

      const commit1 = await fetch(
        `${base}/finance/credit-cards/${cardId}/imports/stage/${encodeURIComponent(stagingId1)}/commit`,
        {
          method: "POST",
          redirect: "manual",
          headers: { Cookie: cookie },
        },
      );
      expect(commit1.status).toBe(303);

      const detail1 = await runtime.runPromise(
        Effect.flatMap(FinanceService, (f) => f.getCreditCardDetail(cardId)),
      );
      expect(detail1.card.currentBalanceCents).toBe(2800);
      expect(detail1.transactions.length).toBe(2);
      expect(detail1.imports.length).toBe(1);

      // Re-upload overlapping CSV with a duplicate ($3.00 on 2026-12-20) + a new $10.00 payment
      // Expected balance: $18.00 (28.00 - 10.00)
      const csv2 = [
        "Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit",
        "2026-12-20,2026-12-22,2699,MTA*NYCT PAYGO,Other Travel,3.00,",
        "2026-12-23,2026-12-24,2699,PAYMENT,Payment/Credit,,10.00",
      ].join("\n");

      const form2 = new FormData();
      form2.append(
        "file",
        new File([csv2], "capone-2.csv", { type: "text/csv" }),
      );
      form2.append("expectedBalance", "18.00");

      const upload2 = await fetch(
        `${base}/finance/credit-cards/${cardId}/import-csv`,
        {
          method: "POST",
          redirect: "manual",
          headers: { Cookie: cookie },
          body: form2,
        },
      );
      const stagingId2 = decodeURIComponent(
        (upload2.headers.get("location") ?? "").split("/").pop()!,
      );

      const review2 = await runtime.runPromise(
        Effect.flatMap(FinanceService, (f) =>
          f.getStagedCreditCardImportReview(cardId, stagingId2),
        ),
      );
      expect(review2.duplicates.length).toBe(1);
      expect(review2.balanceValidation.isBalanced).toBe(true); // pending dup excluded from kept sum

      // Drop the duplicate via SSE decision endpoint
      const dupRowId = review2.duplicates[0]!.row.id;
      const decRes = await fetch(
        `${base}/finance/credit-cards/${cardId}/imports/stage/${encodeURIComponent(stagingId2)}/rows/${dupRowId}/decision?decision=drop&index=0`,
        {
          method: "POST",
          headers: { Cookie: cookie, Accept: "text/event-stream" },
        },
      );
      expect(decRes.status).toBe(200);

      const commit2 = await fetch(
        `${base}/finance/credit-cards/${cardId}/imports/stage/${encodeURIComponent(stagingId2)}/commit`,
        {
          method: "POST",
          redirect: "manual",
          headers: { Cookie: cookie },
        },
      );
      expect(commit2.status).toBe(303);

      const detail2 = await runtime.runPromise(
        Effect.flatMap(FinanceService, (f) => f.getCreditCardDetail(cardId)),
      );
      expect(detail2.card.currentBalanceCents).toBe(1800);
      expect(detail2.transactions.length).toBe(3);

      // Undo second import restores $28.00
      const secondImp = detail2.imports.find(
        (imp) => imp.importId !== detail1.imports[0]!.importId,
      )!;
      const undoRes = await fetch(
        `${base}/finance/credit-cards/${cardId}/imports/${encodeURIComponent(secondImp.importId)}`,
        {
          method: "DELETE",
          headers: { Cookie: cookie, Accept: "text/event-stream" },
        },
      );
      expect(undoRes.status).toBe(200);

      const detailAfterUndo = await runtime.runPromise(
        Effect.flatMap(FinanceService, (f) => f.getCreditCardDetail(cardId)),
      );
      expect(detailAfterUndo.card.currentBalanceCents).toBe(2800);
      expect(detailAfterUndo.transactions.length).toBe(2);

      // Dashboard renders the Credit Cards section with issuer card
      const dashRes = await fetch(`${base}/finance`, {
        headers: { Cookie: cookie },
      });
      expect(dashRes.status).toBe(200);
      const dashHtml = await dashRes.text();
      expect(dashHtml).toContain('data-issuer-card="Capital One"');
      expect(dashHtml).toContain("Capital One Savor");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await runtime.dispose();
    }
  });
});
