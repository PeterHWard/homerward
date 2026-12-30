import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { Effect, ManagedRuntime } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { makeAppConfigLayer } from "../src/config.js";
import { AuthService } from "../src/features/auth/service.js";
import {
  extractLastFourFromAccountName,
  parseSofiRelayCsv,
} from "../src/features/finance/csv.js";
import { parseExpensesReportQuery } from "../src/features/finance/expenses.js";
import { RelayImportService } from "../src/features/finance/relay.js";
import { FinanceService } from "../src/features/finance/service.js";
import { handleHttpRequest, makeAppLayer } from "../src/index.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("SoFi Relay CSV parser", () => {
  it("extracts last 4 digits from Relay account names and parses rows", () => {
    expect(extractLastFourFromAccountName("Venture ***2699")).toBe("2699");
    expect(extractLastFourFromAccountName("SoFi Checking ••••4063")).toBe(
      "4063",
    );
    expect(extractLastFourFromAccountName("Cash Wallet")).toBeNull();

    const csv = [
      "Authorized Date,Posted Date,Status,Account Name,Description,Primary Category,Detailed Category,Amount",
      "2026-12-26,2026-12-26,Posted,Venture ***2699,Embassy Suites,Travel,Hotels,-87.44",
      "2026-12-27,,Pending,Venture ***2699,Pending Charge,Dining,Restaurants,-15.00",
    ].join("\r\n");

    const parsed = parseSofiRelayCsv(csv);
    expect(parsed.transactions.length).toBe(1);
    expect(parsed.skippedPendingCount).toBe(1);
    expect(parsed.transactions[0]).toMatchObject({
      date: "2026-12-26",
      postedDate: "2026-12-26",
      status: "Posted",
      accountName: "Venture ***2699",
      description: "Embassy Suites",
      primaryCategory: "Travel",
      detailedCategory: "Hotels",
      amountCents: -8744,
    });
  });
});

describe("SoFi Relay multi-account import & user-scoped mappings", () => {
  it("auto-maps unique last-4, prompts on ambiguous/unmapped, scopes mappings per user, and imports across bank & credit card", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "homerward-relay-"));
    tempDirs.push(dir);

    const configLayer = makeAppConfigLayer({
      dbPath: path.join(dir, "relay.db"),
      auth: {
        enabled: true,
        cookieSecret: "relay-test-secret",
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
      const { userAId, userBId, sofiCheckingId, allySavingsId, ventureCardId } =
        await runtime.runPromise(
          Effect.gen(function* () {
            const auth = yield* AuthService;
            const userA = yield* auth.createOrUpdateUser({
              email: "alice@example.com",
              password: "AlicePassword123!",
              roles: ["USER"],
            });
            const userB = yield* auth.createOrUpdateUser({
              email: "bob@example.com",
              password: "BobPassword123!",
              roles: ["USER"],
            });
            const finance = yield* FinanceService;
            const capOneInst = yield* finance.createInstitution({
              name: "Capital One",
              loginUrl: "https://verified.capitalone.com/auth/signin",
            });
            // Unique last-4 (2699) -> should auto-map!
            const venture = yield* finance.createCreditCard({
              name: "Venture X",
              institutionId: capOneInst.id,
              lastFourDigits: "2699",
            });
            // Ambiguous last-4 (4063) -> exists on TWO accounts!
            const sofiChecking = yield* finance.createAccount({
              name: "SoFi Checking",
              institutionName: "SoFi",
              lastFour: "4063",
              accountType: "checking",
            });
            const allySavings = yield* finance.createAccount({
              name: "Ally Savings",
              institutionName: "Ally",
              lastFour: "4063",
              accountType: "savings",
            });
            return {
              userAId: userA.id,
              userBId: userB.id,
              sofiCheckingId: sofiChecking.id,
              allySavingsId: allySavings.id,
              ventureCardId: venture.id,
            };
          }),
        );

      await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
      );
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      // Sign in as Alice
      const loginRes = await fetch(`${base}/login`, {
        method: "POST",
        redirect: "manual",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          email: "alice@example.com",
          password: "AlicePassword123!",
          next: "/finance",
        }),
      });
      const aliceCookie = (loginRes.headers.get("set-cookie") ?? "").split(
        ";",
      )[0]!;

      // Dashboard has Import SoFi Relay CSV button
      const dashRes = await fetch(`${base}/finance`, {
        headers: { Cookie: aliceCookie },
      });
      expect(await dashRes.text()).toContain("Import SoFi Relay CSV");

      // Upload multi-account SoFi Relay CSV:
      // 1) "Venture ***2699" -> auto-maps to Venture X (unique last 4)
      // 2) "Checking ***4063" -> ambiguous (matches SoFi Checking & Ally Savings)
      // 3) "External Brokerage ***9999" -> unmapped (no matching last 4)
      const relayCsv = [
        "Authorized Date,Posted Date,Status,Account Name,Description,Primary Category,Detailed Category,Amount",
        "2026-12-26,2026-12-26,Posted,Venture ***2699,Embassy Suites,Travel,Hotels,-87.44",
        "2026-12-25,2026-12-25,Posted,Venture ***2699,Autopay Thank You,Payment,,50.00",
        "2026-12-24,2026-12-24,Posted,Checking ***4063,Payroll Deposit,Income,Paycheck,2000.00",
        "2026-12-25,2026-12-25,Posted,Checking ***4063,Whole Foods,Groceries,Supermarkets,-120.50",
        "2026-12-24,2026-12-24,Posted,External Brokerage ***9999,Dividend,Income,Dividends,10.00",
      ].join("\n");

      const form = new FormData();
      form.append(
        "file",
        new File([relayCsv], "SoFi-Relay.csv", { type: "text/csv" }),
      );

      const uploadRes = await fetch(`${base}/finance/imports/relay`, {
        method: "POST",
        redirect: "manual",
        headers: { Cookie: aliceCookie },
        body: form,
      });
      expect(uploadRes.status).toBe(303);
      const stageLoc = uploadRes.headers.get("location") ?? "";
      expect(stageLoc).toMatch(/^\/finance\/imports\/relay\/stage\//);
      const stagingId = decodeURIComponent(stageLoc.split("/").pop()!);

      const review = await runtime.runPromise(
        Effect.flatMap(RelayImportService, (r) =>
          r.getRelayStagingReview(userAId, stagingId),
        ),
      );
      expect(review.unresolvedAccountCount).toBe(2);

      const ventureAcct = review.accounts.find(
        (a) => a.csvAccountName === "Venture ***2699",
      )!;
      expect(ventureAcct.resolutionStatus).toBe("auto_mapped");
      expect(ventureAcct.targetType).toBe("credit_card");
      expect(ventureAcct.targetId).toBe(ventureCardId);

      const checkingAcct = review.accounts.find(
        (a) => a.csvAccountName === "Checking ***4063",
      )!;
      expect(checkingAcct.resolutionStatus).toBe("ambiguous");
      expect(checkingAcct.matchingCandidates.length).toBe(2);

      const externalAcct = review.accounts.find(
        (a) => a.csvAccountName === "External Brokerage ***9999",
      )!;
      expect(externalAcct.resolutionStatus).toBe("unmapped");

      // Stepper orders mapped/candidate institutions before unmapped accounts, and step modal shows bank login link in new tab
      expect(review.accounts[review.accounts.length - 1]!.csvAccountName).toBe(
        "External Brokerage ***9999",
      );
      const ventureIdx = review.accounts.findIndex(
        (a) => a.csvAccountName === "Venture ***2699",
      );
      const stepPageRes = await fetch(
        `${base}/finance/imports/relay/stage/${encodeURIComponent(stagingId)}?step=${ventureIdx}`,
        { headers: { Cookie: aliceCookie } },
      );
      expect(stepPageRes.status).toBe(200);
      const stepPageHtml = await stepPageRes.text();
      expect(stepPageHtml).toContain('id="relay-step-modal"');
      expect(stepPageHtml).toContain(
        "https://verified.capitalone.com/auth/signin",
      );
      expect(stepPageHtml).toContain('target="_blank"');

      // Commit blocked while unresolved accounts exist
      const blockedCommit = await fetch(
        `${base}/finance/imports/relay/stage/${encodeURIComponent(stagingId)}/commit`,
        {
          method: "POST",
          redirect: "manual",
          headers: { Cookie: aliceCookie },
        },
      );
      expect(blockedCommit.status).toBe(303);
      expect(
        decodeURIComponent(blockedCommit.headers.get("location") ?? ""),
      ).toContain("unresolved account");

      // Resolve "Checking ***4063" -> SoFi Checking (persists for Alice)
      const mapChecking = await fetch(
        `${base}/finance/imports/relay/stage/${encodeURIComponent(stagingId)}/mapping`,
        {
          method: "POST",
          redirect: "manual",
          headers: {
            Cookie: aliceCookie,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            csvAccountName: "Checking ***4063",
            target: `bank:${sofiCheckingId}`,
          }),
        },
      );
      expect(mapChecking.status).toBe(303);

      // Skip "External Brokerage ***9999"
      const skipExt = await fetch(
        `${base}/finance/imports/relay/stage/${encodeURIComponent(stagingId)}/mapping`,
        {
          method: "POST",
          redirect: "manual",
          headers: {
            Cookie: aliceCookie,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            csvAccountName: "External Brokerage ***9999",
            target: "skip",
          }),
        },
      );
      expect(skipExt.status).toBe(303);

      // Commit blocked while balances are missing
      const missingBalCommit = await fetch(
        `${base}/finance/imports/relay/stage/${encodeURIComponent(stagingId)}/commit`,
        {
          method: "POST",
          redirect: "manual",
          headers: {
            Cookie: aliceCookie,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({ skipDuplicates: "true" }),
        },
      );
      expect(missingBalCommit.status).toBe(303);
      expect(
        decodeURIComponent(missingBalCommit.headers.get("location") ?? ""),
      ).toContain("enter the balance");

      // Enter reported balances as of latest CSV transaction for both mapped accounts:
      // - Venture ***2699 (no prior value): newRowsSum = +87.44 - 50.00 = +37.44.
      //   Reported balance = $237.44 -> de facto opening balance derived backward = $200.00!
      // - Checking ***4063 (no prior value): newRowsSum = +2000.00 - 120.50 = +1879.50.
      //   Reported balance = $5000.00 -> de facto opening balance derived backward = $3120.50!
      const balVenture = await fetch(
        `${base}/finance/imports/relay/stage/${encodeURIComponent(stagingId)}/balance`,
        {
          method: "POST",
          redirect: "manual",
          headers: {
            Cookie: aliceCookie,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            csvAccountName: "Venture ***2699",
            reportedBalance: "237.44",
          }),
        },
      );
      expect(balVenture.status).toBe(303);

      const balChecking = await fetch(
        `${base}/finance/imports/relay/stage/${encodeURIComponent(stagingId)}/balance`,
        {
          method: "POST",
          redirect: "manual",
          headers: {
            Cookie: aliceCookie,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            csvAccountName: "Checking ***4063",
            reportedBalance: "5000.00",
          }),
        },
      );
      expect(balChecking.status).toBe(303);

      const readyReview = await runtime.runPromise(
        Effect.flatMap(RelayImportService, (r) =>
          r.getRelayStagingReview(userAId, stagingId),
        ),
      );
      expect(readyReview.missingBalanceCount).toBe(0);
      expect(readyReview.balanceMismatchCount).toBe(0);
      const vReview = readyReview.accounts.find(
        (a) => a.csvAccountName === "Venture ***2699",
      )!;
      expect(vReview.balanceStatus).toBe("derived_opening");
      expect(vReview.computedOpeningBalanceCents).toBe(20000);
      const cReview = readyReview.accounts.find(
        (a) => a.csvAccountName === "Checking ***4063",
      )!;
      expect(cReview.balanceStatus).toBe("derived_opening");
      expect(cReview.computedOpeningBalanceCents).toBe(312050);

      // Commit now succeeds
      const commitRes = await fetch(
        `${base}/finance/imports/relay/stage/${encodeURIComponent(stagingId)}/commit`,
        {
          method: "POST",
          redirect: "manual",
          headers: {
            Cookie: aliceCookie,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({ skipDuplicates: "true" }),
        },
      );
      expect(commitRes.status).toBe(303);
      const commitLoc = decodeURIComponent(
        commitRes.headers.get("location") ?? "",
      );
      expect(commitLoc).toContain(
        "Imported 4 transaction(s) across 2 account(s)",
      );

      // Verify Credit Card sign inversion, derived de facto opening balance ($200.00), & category rule:
      // Embassy Suites (-87.44 Relay -> +8744 cents charge, category "Travel")
      // Autopay (+50.00 Relay -> -5000 cents credit, category null)
      const ccDetail = await runtime.runPromise(
        Effect.flatMap(FinanceService, (f) =>
          f.getCreditCardDetail(ventureCardId),
        ),
      );
      expect(ccDetail.card.openingBalanceCents).toBe(20000);
      expect(ccDetail.card.currentBalanceCents).toBe(23744); // 200.00 + 87.44 - 50.00
      expect(ccDetail.card.lastSyncedAt).not.toBeNull();
      expect(ccDetail.card.isStale).toBe(false);
      expect(ccDetail.imports.length).toBe(1);
      const embassy = ccDetail.transactions.find(
        (t) => t.description === "Embassy Suites",
      )!;
      expect(embassy.amountCents).toBe(8744);
      expect(embassy.expensePrimaryCategory).toBe("Travel");
      expect(embassy.datasource).toBe("file:SoFi-Relay.csv");
      const autopay = ccDetail.transactions.find(
        (t) => t.description === "Autopay Thank You",
      )!;
      expect(autopay.amountCents).toBe(-5000);
      expect(autopay.expensePrimaryCategory).toBeNull();

      // Verify Bank Account import & derived de facto opening balance ($3,120.50 -> $5,000.00 current):
      // Payroll (+2000.00 -> credit, category null), Whole Foods (-120.50 -> payment, category "Groceries")
      const bankDetail = await runtime.runPromise(
        Effect.flatMap(FinanceService, (f) =>
          f.getAccountDetail(sofiCheckingId),
        ),
      );
      expect(bankDetail.account.openingBalanceCents).toBe(312050);
      expect(bankDetail.account.currentBalanceCents).toBe(500000);
      expect(bankDetail.account.lastSyncedAt).not.toBeNull();
      expect(bankDetail.account.isStale).toBe(false);
      expect(bankDetail.imports.length).toBe(1);

      // Follow-up Relay upload for existing account validates existing + new == reported balance!
      const relayCsv2 = [
        "Authorized Date,Posted Date,Status,Account Name,Description,Primary Category,Detailed Category,Amount",
        "2026-12-27,2026-12-27,Posted,Checking ***4063,Coffee,Food & drink,Coffee,-10.00",
      ].join("\n");
      const staged2 = await runtime.runPromise(
        Effect.flatMap(RelayImportService, (r) =>
          r.stageRelayCsv({
            userId: userAId,
            csvText: relayCsv2,
            filename: "SoFi-Relay-2.csv",
          }),
        ),
      );
      // Wrong balance ($4,900.00 instead of $4,990.00) -> mismatch & commit rejected
      const badBal = await runtime.runPromise(
        Effect.flatMap(RelayImportService, (r) =>
          r.updateRelayAccountBalance({
            userId: userAId,
            stagingId: staged2.stagingId,
            csvAccountName: "Checking ***4063",
            reportedBalanceDollars: "4900.00",
          }),
        ),
      );
      expect(badBal.balanceMismatchCount).toBe(1);
      expect(badBal.accounts[0]!.balanceStatus).toBe("mismatch");
      expect(badBal.accounts[0]!.balanceDiscrepancyCents).toBe(9000);

      const rejected2 = await runtime.runPromise(
        Effect.flatMap(RelayImportService, (r) =>
          r
            .commitRelayStaging({
              userId: userAId,
              stagingId: staged2.stagingId,
            })
            .pipe(Effect.either),
        ),
      );
      expect(rejected2._tag).toBe("Left");

      // Correct balance ($4,990.00) -> verified & commits cleanly
      const goodBal = await runtime.runPromise(
        Effect.flatMap(RelayImportService, (r) =>
          r.updateRelayAccountBalance({
            userId: userAId,
            stagingId: staged2.stagingId,
            csvAccountName: "Checking ***4063",
            reportedBalanceDollars: "4990.00",
          }),
        ),
      );
      expect(goodBal.balanceMismatchCount).toBe(0);
      expect(goodBal.accounts[0]!.balanceStatus).toBe("verified");
      await runtime.runPromise(
        Effect.flatMap(RelayImportService, (r) =>
          r.commitRelayStaging({
            userId: userAId,
            stagingId: staged2.stagingId,
          }),
        ),
      );
      const bankAfter2 = await runtime.runPromise(
        Effect.flatMap(FinanceService, (f) =>
          f.getAccountDetail(sofiCheckingId),
        ),
      );
      expect(bankAfter2.account.currentBalanceCents).toBe(499000);
      const payroll = bankDetail.transactions.find(
        (t) => t.description === "Payroll Deposit",
      )!;
      expect(payroll.transactionType).toBe("credit");
      expect(payroll.expensePrimaryCategory).toBeNull();
      const groceries = bankDetail.transactions.find(
        (t) => t.description === "Whole Foods",
      )!;
      expect(groceries.transactionType).toBe("payment");
      expect(groceries.expensePrimaryCategory).toBe("Groceries");

      // Verify user-scoping:
      // - Alice has 2 saved mappings (Venture ***2699 & Checking ***4063)
      // - Bob has 0 saved mappings, so "Checking ***4063" is still ambiguous for Bob!
      const aliceMappings = await runtime.runPromise(
        Effect.flatMap(RelayImportService, (r) => r.listUserMappings(userAId)),
      );
      expect(aliceMappings.length).toBe(2);

      const bobStage = await runtime.runPromise(
        Effect.flatMap(RelayImportService, (r) =>
          r.stageRelayCsv({
            userId: userBId,
            csvText: relayCsv,
            filename: "bob.csv",
          }),
        ),
      );
      const bobChecking = bobStage.accounts.find(
        (a) => a.csvAccountName === "Checking ***4063",
      )!;
      expect(bobChecking.resolutionStatus).toBe("ambiguous");

      // Verify Ally Savings remained untouched (not referenced in Relay CSV, so lastSyncedAt is still null)
      const allyDetail = await runtime.runPromise(
        Effect.flatMap(FinanceService, (f) =>
          f.getAccountDetail(allySavingsId),
        ),
      );
      expect(allyDetail.transactions.length).toBe(0);
      expect(allyDetail.account.lastSyncedAt).toBeNull();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await runtime.dispose();
    }
  });

  it("auto-detects and links credit card payments and internal transfers within +/-3 days in SoFi Relay CSV and excludes them from expenses", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "homerward-relay-st-"));
    tempDirs.push(dir);

    const configLayer = makeAppConfigLayer({
      dbPath: path.join(dir, "relay-st.db"),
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
          const relay = yield* RelayImportService;

          const savings = yield* finance.createAccount({
            name: "SoFi Savings",
            institutionName: "SoFi",
            lastFour: "7344",
            accountType: "savings",
          });
          const checking = yield* finance.createAccount({
            name: "SoFi Checking",
            institutionName: "SoFi",
            lastFour: "4063",
            accountType: "checking",
          });
          const venture = yield* finance.createCreditCard({
            name: "Venture",
            issuer: "Capital One",
            lastFourDigits: "2699",
          });

          // Pre-existing DB transaction in Checking (+$500 on 2026-12-17) to verify CSV <-> Existing DB matching!
          yield* finance.createTransaction({
            accountId: checking.id,
            occurredAt: "2026-12-17",
            amountDollars: "500.00",
            direction: "credit",
            description: "Existing Checking Credit",
          });

          const csv = [
            "Authorized Date,Posted Date,Status,Account Name,Description,Primary Category,Detailed Category,Amount",
            // Exact user example (CSV <-> CSV): CC payment 1 day apart (2026-12-13 vs 2026-12-12)
            "2026-12-13,2026-12-13,Posted,Savings - 7344,Capital One Card,Debt payments,Credit card payments,-3455.98",
            "2026-12-12,2026-12-12,Posted,Venture ***2699,Capital One Card,Debt payments,Credit card payments,3455.98",
            // CSV <-> Existing DB match: internal bank-to-bank transfer 2 days apart (2026-12-15 vs existing 2026-12-17)
            "2026-12-15,2026-12-15,Posted,Savings - 7344,Online Move,Transfer,Account transfer,-500.00",
            // Genuine expense on credit card ($25.00)
            "2026-12-18,2026-12-18,Posted,Venture ***2699,Coffee Roasters,Food & drink,Coffee,-25.00",
          ].join("\n");

          const staged = yield* relay.stageRelayCsv({
            userId: 0,
            csvText: csv,
            filename: "SoFi-Relay-All-Transactions.csv",
          });
          expect(staged.unresolvedAccountCount).toBe(0);

          const result = yield* relay.commitRelayStaging({
            userId: 0,
            stagingId: staged.stagingId,
            forceUpload: true,
          });
          expect(result.importedCount).toBe(4);
          expect(result.candidateSelfTransferCount).toBe(2);
          expect(result.autoLinkStagingId).not.toBeNull();

          // Pairs are staged in the shared auto-link review view (not committed until user reviews/confirms)
          expect((yield* finance.listSelfTransfers()).length).toBe(0);
          const autoReview = yield* finance.getStagedAutoLinkReview(
            result.autoLinkStagingId!,
          );
          expect(autoReview.pairs.length).toBe(2);

          // Confirm staged auto-links
          const linkOutcome = yield* finance.commitStagedAutoLinks(
            result.autoLinkStagingId!,
          );
          expect(linkOutcome.linkedCount).toBe(2);

          // Both bank debits in Savings are tagged self-transfer
          const savingsDetail = yield* finance.getAccountDetail(savings.id);
          for (const txn of savingsDetail.transactions) {
            expect(txn.transactionType).toBe("self-transfer");
          }

          // self_transfers contains both links (CSV<->CSV and CSV<->Existing DB)
          const transfers = yield* finance.listSelfTransfers();
          expect(transfers.length).toBe(2);
          const ccLink = transfers.find(
            (st) => st.description === "Capital One Card",
          )!;
          expect(ccLink).toBeDefined();

          const ventureDetail = yield* finance.getCreditCardDetail(venture.id);
          const venturePayment = ventureDetail.transactions.find(
            (t) => t.description === "Capital One Card",
          )!;
          expect(ccLink.toTransactionId).toBe(venturePayment.transactionId);

          const checkingDetail = yield* finance.getAccountDetail(checking.id);
          expect(checkingDetail.transactions.length).toBe(1);

          // Expenses report ONLY includes the $25.00 Coffee Roasters purchase!
          const report = yield* finance.getExpensesReport(
            parseExpensesReportQuery(
              new URLSearchParams(),
              new Date(2026, 11, 27),
            ),
            new Date(2026, 11, 27),
          );
          expect(report.items.length).toBe(1);
          expect(report.totalExpenseCents).toBe(2500);
          expect(report.items[0]!.description).toBe("Coffee Roasters");

          // Bulk delete by filename removes all 4 imported CSV transactions & cascaded self_transfers,
          // while leaving the 1 manual-add Existing Checking Credit untouched!
          const files = yield* finance.listImportedFilenames();
          expect(files).toEqual([
            { filename: "SoFi-Relay-All-Transactions.csv", count: 4 },
          ]);

          const bulkResult = yield* finance.deleteTransactionsByFilename(
            "SoFi-Relay-All-Transactions.csv",
          );
          expect(bulkResult.deletedCount).toBe(4);
          expect((yield* finance.listSelfTransfers()).length).toBe(0);
          expect((yield* finance.listImportedFilenames()).length).toBe(0);

          const remaining = yield* finance.listAllUnifiedTransactions();
          expect(remaining.length).toBe(1);
          expect(remaining[0]!.description).toBe("Existing Checking Credit");
          expect(remaining[0]!.datasource).toBe("manual-add");
        }),
      );
    } finally {
      await runtime.dispose();
    }
  });

  it("detects duplicates between SoFi Relay CSV and Capital One CSV when Transaction Date vs Posted Date differ", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "homerward-relay-dup-"));
    tempDirs.push(dir);

    const configLayer = makeAppConfigLayer({
      dbPath: path.join(dir, "relay-dup.db"),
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
          const relay = yield* RelayImportService;

          const venture = yield* finance.createCreditCard({
            name: "Venture",
            issuer: "Capital One",
            lastFourDigits: "2699",
          });

          // 1) Import via SoFi Relay (Authorized Date = 2026-12-23, Posted Date = 2026-12-23, Amount = -10.98)
          const relayCsv = [
            "Authorized Date,Posted Date,Status,Account Name,Description,Primary Category,Detailed Category,Amount",
            "2026-12-23,2026-12-23,Posted,Venture ***2699,Ideal Food Basket,Food & drink,Groceries,-10.98",
          ].join("\n");
          const stagedRelay = yield* relay.stageRelayCsv({
            userId: 0,
            csvText: relayCsv,
            filename: "relay.csv",
          });
          yield* relay.commitRelayStaging({
            userId: 0,
            stagingId: stagedRelay.stagingId,
            forceUpload: true,
          });

          // 2) Stage Capital One CSV (Transaction Date = 2026-12-22, Posted Date = 2026-12-23, Debit = 10.98)
          const capOneCsv = [
            "Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit",
            "2026-12-22,2026-12-23,2699,IDEAL FOOD BASKET,Merchandise,10.98,",
          ].join("\n");
          const stagedCapOne = yield* finance.stageCreditCardCsv({
            creditCardId: venture.id,
            csvText: capOneCsv,
            filename: "capone.csv",
          });
          expect(stagedCapOne.duplicates.length).toBe(1);
          expect(stagedCapOne.duplicates[0]!.matchingExisting.length).toBe(1);

          // 3) Reverse direction: card with Capital One row (2026-12-22 / posted 2026-12-23), then Relay CSV (2026-12-23 / 2026-12-23)
          const card2 = yield* finance.createCreditCard({
            name: "Venture 2",
            issuer: "Capital One",
            lastFourDigits: "7777",
          });
          yield* finance.createCreditCardTransaction({
            creditCardId: card2.id,
            date: "2026-12-22",
            postedDate: "2026-12-23",
            amountDollars: "10.98",
            direction: "debit",
            description: "IDEAL FOOD BASKET",
          });
          const relayCsv2 = [
            "Authorized Date,Posted Date,Status,Account Name,Description,Primary Category,Detailed Category,Amount",
            "2026-12-23,2026-12-23,Posted,Venture 2 ***7777,Ideal Food Basket,Food & drink,Groceries,-10.98",
          ].join("\n");
          const stagedRelay2 = yield* relay.stageRelayCsv({
            userId: 0,
            csvText: relayCsv2,
            filename: "relay2.csv",
          });
          expect(stagedRelay2.accounts[0]!.suspectedDuplicateCount).toBe(1);
          expect(stagedRelay2.accounts[0]!.newRowCount).toBe(0);
        }),
      );
    } finally {
      await runtime.dispose();
    }
  });
});
