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
  buildExpensesReportUrl,
  computeWeeklyExpensesVsBalance,
  getDefaultExpensesDateRange,
  isBankCreditCardPayment,
  parseExpensesReportQuery,
  UNCATEGORIZED_FILTER_VALUE,
} from "../src/features/finance/expenses.js";
import { FinanceService } from "../src/features/finance/service.js";
import { handleHttpRequest, makeAppLayer } from "../src/index.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("expenses analytics & URL helpers", () => {
  it("detects credit card payments on bank debits via flag, category, or description/issuer", () => {
    expect(
      isBankCreditCardPayment(
        {
          amountCents: -25000,
          description: "CAPITAL ONE MOBILE PMT",
          expensePrimaryCategory: null,
          isCreditCardPayment: false,
        },
        ["Capital One"],
      ),
    ).toBe(true);

    expect(
      isBankCreditCardPayment(
        {
          amountCents: -10000,
          description: "ACH Transfer",
          expensePrimaryCategory: "Credit Card Payment",
          isCreditCardPayment: false,
        },
        [],
      ),
    ).toBe(true);

    expect(
      isBankCreditCardPayment(
        {
          amountCents: -4500,
          description: "Whole Foods Market",
          expensePrimaryCategory: "Groceries",
          isCreditCardPayment: false,
        },
        ["Capital One", "Chase"],
      ),
    ).toBe(false);
  });

  it("computes 52 weekly expenses vs end-of-week bank balances excluding CC payments", () => {
    const now = new Date(2026, 11, 27); // 2026-12-27
    const bankTxns = [
      {
        id: 1,
        transactionId: 1,
        accountId: 1,
        occurredAt: "2026-01-01",
        amountCents: 100000, // +$1,000.00
        description: "Opening Balance",
        notes: "",
        expensePrimaryCategory: null,
        transactionType: "credit" as const,
        isCreditCardPayment: false,
        importId: null,
        createdAt: "2026-01-01T00:00:00Z",
      },
      {
        id: 2,
        transactionId: 2,
        accountId: 2,
        occurredAt: "2026-12-10",
        amountCents: 50000, // +$500.00 in second bank account
        description: "Deposit",
        notes: "",
        expensePrimaryCategory: null,
        transactionType: "credit" as const,
        isCreditCardPayment: false,
        importId: null,
        createdAt: "2026-12-10T00:00:00Z",
      },
      {
        id: 3,
        transactionId: 3,
        accountId: 1,
        occurredAt: "2026-12-22",
        amountCents: -8000, // -$80.00 bank debit (expense)
        description: "Electric Bill",
        notes: "",
        expensePrimaryCategory: "Utilities",
        transactionType: "payment" as const,
        isCreditCardPayment: false,
        importId: null,
        createdAt: "2026-12-22T00:00:00Z",
      },
      {
        id: 4,
        transactionId: 4,
        accountId: 1,
        occurredAt: "2026-12-23",
        amountCents: -20000, // -$200.00 CC payment (excluded from expenses, DOES reduce bank balance)
        description: "CAPITAL ONE AUTOPAY",
        notes: "",
        expensePrimaryCategory: null,
        transactionType: "self-transfer" as const,
        isCreditCardPayment: false,
        importId: null,
        createdAt: "2026-12-23T00:00:00Z",
      },
    ];
    const ccTxns = [
      {
        id: 1,
        creditCardId: 1,
        transactionId: 5,
        amountCents: 3500, // $35.00 CC purchase (expense)
        expensePrimaryCategory: "Dining",
        description: "Bistro",
        date: "2026-12-24",
        postedDate: "2026-12-25",
        importId: null,
        createdAt: "2026-12-24T00:00:00Z",
      },
      {
        id: 2,
        creditCardId: 1,
        transactionId: 6,
        amountCents: -20000, // -$200.00 CC payment credit (not an expense)
        expensePrimaryCategory: null,
        description: "PAYMENT",
        date: "2026-12-23",
        postedDate: "2026-12-24",
        importId: null,
        createdAt: "2026-12-23T00:00:00Z",
      },
    ];

    const series = computeWeeklyExpensesVsBalance(
      bankTxns,
      ccTxns,
      ["Capital One"],
      { weeks: 52, now },
    );

    expect(series.points.length).toBe(52);
    // Latest week (2026-12-21..2026-12-27): expenses = $80 bank debit + $35 CC charge = $115
    const latest = series.points[series.points.length - 1]!;
    expect(latest.weekEnd).toBe("2026-12-27");
    expect(latest.expenseCents).toBe(11500);
    // Latest bank balance across both accounts: 1000 + 500 - 80 - 200 = $1,220.00
    expect(latest.bankBalanceCents).toBe(122000);

    // Prior week (ending 2026-12-20): bank balance should be $1,500.00 (1000 + 500)
    const prevWeek = series.points[series.points.length - 2]!;
    expect(prevWeek.weekEnd).toBe("2026-12-20");
    expect(prevWeek.bankBalanceCents).toBe(150000);
    expect(prevWeek.expenseCents).toBe(0);
  });

  it("omits default query params in expenses report URL and reflects non-default filters", () => {
    const now = new Date(2026, 11, 27);
    const defaults = getDefaultExpensesDateRange(now);

    const defaultFilter = parseExpensesReportQuery(new URLSearchParams(), now);
    expect(
      buildExpensesReportUrl(defaultFilter, defaults.from, defaults.to),
    ).toBe("/finance/expenses");

    const customParams = new URLSearchParams(
      "q=MTA&from=2026-10-01&price=0-20&price=20-100&category=Transit&category=__uncategorized__&sort=amount&dir=asc",
    );
    const parsed = parseExpensesReportQuery(customParams, now);
    expect(parsed.search).toBe("MTA");
    expect(parsed.from).toBe("2026-10-01");
    expect(parsed.isCustomDateRange).toBe(true);
    expect(parsed.priceBuckets).toEqual(["0-20", "20-100"]);
    expect(parsed.categories).toEqual(["Transit", UNCATEGORIZED_FILTER_VALUE]);
    expect(parsed.sort).toBe("amount");
    expect(parsed.dir).toBe("asc");

    const built = buildExpensesReportUrl(parsed, defaults.from, defaults.to);
    expect(built).toBe(
      "/finance/expenses?q=MTA&from=2026-10-01&price=0-20&price=20-100&category=Transit&category=__uncategorized__&sort=amount&dir=asc",
    );
  });
});

describe("Dashboard chart widget & Expenses report HTTP integration", () => {
  it("renders dashboard weekly chart and supports full expenses report filtering, sorting, searching, and URL canonicalization", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "homerward-exp-"));
    tempDirs.push(dir);

    const configLayer = makeAppConfigLayer({
      dbPath: path.join(dir, "exp.db"),
      auth: {
        enabled: true,
        cookieSecret: "exp-test-secret",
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
        Effect.gen(function* () {
          const auth = yield* AuthService;
          yield* auth.createOrUpdateUser({
            email: "exp@example.com",
            password: "ExpPassword123!",
            roles: ["USER"],
          });
          const finance = yield* FinanceService;
          const checking = yield* finance.createAccount({
            name: "Main Checking",
            institutionName: "SoFi",
            lastFour: "4063",
            accountType: "checking",
            openingBalanceDollars: "5000.00",
            openingBalanceAt: "2026-01-01",
          });
          const card = yield* finance.createCreditCard({
            name: "Savor",
            issuer: "Capital One",
            lastFourDigits: "2699",
          });

          // Older than 12 months -> excluded from default 12-month view
          yield* finance.createTransaction({
            accountId: checking.id,
            occurredAt: "2024-06-01",
            amountDollars: "75.00",
            direction: "debit",
            description: "Old Expense",
            expensePrimaryCategory: "Misc",
          });

          // Bank debit: $12.50 (0-20 bucket), Uncategorized, same date as CC txn below
          yield* finance.createTransaction({
            accountId: checking.id,
            occurredAt: "2026-12-20",
            amountDollars: "12.50",
            direction: "debit",
            description: "Corner Deli",
          });

          // Bank debit CC payment -> must be excluded from expenses!
          yield* finance.createTransaction({
            accountId: checking.id,
            occurredAt: "2026-12-21",
            amountDollars: "300.00",
            direction: "debit",
            description: "CAPITAL ONE AUTOPAY",
          });

          // Bank debit: $650.00 (500+ bucket), Housing
          yield* finance.createTransaction({
            accountId: checking.id,
            occurredAt: "2026-12-15",
            amountDollars: "650.00",
            direction: "debit",
            description: "Monthly Rent Share",
            expensePrimaryCategory: "Housing",
          });

          // Credit card charge: $3.00 (0-20 bucket), Other Travel, same date 2026-12-20 with higher transactionId
          yield* finance.createCreditCardTransaction({
            creditCardId: card.id,
            date: "2026-12-20",
            amountDollars: "3.00",
            direction: "debit",
            description: "MTA*NYCT PAYGO",
            expensePrimaryCategory: "Other Travel",
          });

          // Credit card charge: $45.00 (20-100 bucket), Dining
          yield* finance.createCreditCardTransaction({
            creditCardId: card.id,
            date: "2026-12-18",
            amountDollars: "45.00",
            direction: "debit",
            description: "Neighborhood Bistro",
            expensePrimaryCategory: "Dining",
          });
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
          email: "exp@example.com",
          password: "ExpPassword123!",
          next: "/finance",
        }),
      });
      const cookie = (loginRes.headers.get("set-cookie") ?? "").split(";")[0]!;

      // Dashboard renders the Weekly Expenses vs Bank Balance card, SVG, hover inspector, and date-range transaction links
      const dashRes = await fetch(`${base}/finance`, {
        headers: { Cookie: cookie },
      });
      expect(dashRes.status).toBe(200);
      const dashHtml = await dashRes.text();
      expect(dashHtml).toContain("Weekly Expenses vs. Bank Balance");
      expect(dashHtml).toContain("<svg");
      expect(dashHtml).toContain('id="chart-week-inspector"');
      expect(dashHtml).toContain("/finance/transactions?from=");
      expect(dashHtml).toContain("/finance/expenses");

      // Transactions view filters by from/to date range, shows Balance column (no Txn ID / Link), and validates post-range balance
      const rangedTxnsRes = await fetch(
        `${base}/finance/transactions?from=2026-12-18&to=2026-12-20`,
        { headers: { Cookie: cookie } },
      );
      expect(rangedTxnsRes.status).toBe(200);
      const rangedTxnsHtml = await rangedTxnsRes.text();
      expect(rangedTxnsHtml).toContain("Neighborhood Bistro");
      expect(rangedTxnsHtml).toContain("MTA*NYCT PAYGO");
      expect(rangedTxnsHtml).not.toContain("Monthly Rent Share");
      expect(rangedTxnsHtml).toContain("Clear date filter");
      expect(rangedTxnsHtml).toContain('<th class="text-end">Balance</th>');
      expect(rangedTxnsHtml).not.toContain("<th>Txn ID</th>");
      expect(rangedTxnsHtml).not.toContain("<th>Link</th>");
      expect(rangedTxnsHtml).not.toContain("Balance validation warning:");
      expect(rangedTxnsHtml).toContain("Expenditures by Type");
      expect(rangedTxnsHtml).toContain("Card Charges (2)");
      expect(rangedTxnsHtml).toContain("$48.00");
      expect(rangedTxnsHtml).toContain("Bank Payments (1)");
      expect(rangedTxnsHtml).toContain("$12.50");

      // When a search filter omits transactions inside the date range, post-range balance validation shows an alert with the delta
      const partialRangeRes = await fetch(
        `${base}/finance/transactions?from=2026-12-18&to=2026-12-20&q=bistro`,
        { headers: { Cookie: cookie } },
      );
      expect(partialRangeRes.status).toBe(200);
      const partialRangeHtml = await partialRangeRes.text();
      expect(partialRangeHtml).toContain("Balance validation warning:");
      expect(partialRangeHtml).toContain("+$15.50"); // omitted $12.50 Corner Deli + $3.00 MTA -> computed ending is $15.50 higher than post-range balance!

      // Default expenses report: 4 expenses in last 12 months (excludes Old Expense & CAPITAL ONE AUTOPAY)
      const repRes = await fetch(`${base}/finance/expenses`, {
        headers: { Cookie: cookie },
      });
      expect(repRes.status).toBe(200);
      const repHtml = await repRes.text();
      expect(repHtml).toContain("Expenses (4)");
      expect(repHtml).toContain("MTA*NYCT PAYGO");
      expect(repHtml).toContain("Corner Deli");
      expect(repHtml).toContain("Monthly Rent Share");
      expect(repHtml).not.toContain("CAPITAL ONE AUTOPAY");
      expect(repHtml).not.toContain("Old Expense");

      // Secondary sort check: on 2026-12-20, MTA*NYCT PAYGO (higher transactionId) appears before Corner Deli
      expect(repHtml.indexOf("MTA*NYCT PAYGO")).toBeLessThan(
        repHtml.indexOf("Corner Deli"),
      );

      // Filter by price bucket 500+
      const bigRes = await fetch(`${base}/finance/expenses?price=500%2B`, {
        headers: { Cookie: cookie },
      });
      expect(bigRes.status).toBe(200);
      const bigHtml = await bigRes.text();
      expect(bigHtml).toContain("Expenses (1)");
      expect(bigHtml).toContain("Monthly Rent Share");
      expect(bigHtml).not.toContain("Corner Deli");

      // Filter by Uncategorized
      const uncatRes = await fetch(
        `${base}/finance/expenses?category=${UNCATEGORIZED_FILTER_VALUE}`,
        { headers: { Cookie: cookie } },
      );
      expect(uncatRes.status).toBe(200);
      const uncatHtml = await uncatRes.text();
      expect(uncatHtml).toContain("Expenses (1)");
      expect(uncatHtml).toContain("Corner Deli");

      // Search by description + sort by amount ascending
      const searchRes = await fetch(
        `${base}/finance/expenses?q=bistro&sort=amount&dir=asc`,
        { headers: { Cookie: cookie } },
      );
      expect(searchRes.status).toBe(200);
      const searchHtml = await searchRes.text();
      expect(searchHtml).toContain("Expenses (1)");
      expect(searchHtml).toContain("Neighborhood Bistro");

      // Custom date range includes the 2024 expense
      const customRangeRes = await fetch(
        `${base}/finance/expenses?from=2024-01-01&to=2024-12-31`,
        { headers: { Cookie: cookie } },
      );
      expect(customRangeRes.status).toBe(200);
      const customRangeHtml = await customRangeRes.text();
      expect(customRangeHtml).toContain("Expenses (1)");
      expect(customRangeHtml).toContain("Old Expense");

      // Canonicalization strips empty/default params
      const messyRes = await fetch(
        `${base}/finance/expenses?q=&sort=date&dir=desc`,
        { redirect: "manual", headers: { Cookie: cookie } },
      );
      expect(messyRes.status).toBe(302);
      expect(messyRes.headers.get("location")).toBe("/finance/expenses");

      // Bulk categorize selected transactions via Actions -> Categorize modal & POST /finance/transactions/bulk-categorize
      expect(rangedTxnsHtml).toContain("Actions");
      expect(rangedTxnsHtml).toContain("Categorize");
      expect(rangedTxnsHtml).toContain("txn-row-select");

      const allTxns = await runtime.runPromise(
        Effect.flatMap(FinanceService, (f) => f.listAllUnifiedTransactions()),
      );
      const deliId = allTxns.find(
        (t) => t.description === "Corner Deli",
      )!.transactionId;
      const mtaId = allTxns.find(
        (t) => t.description === "MTA*NYCT PAYGO",
      )!.transactionId;

      const bulkCatRes = await fetch(
        `${base}/finance/transactions/bulk-categorize`,
        {
          method: "POST",
          headers: {
            Cookie: cookie,
            "Content-Type": "application/json",
            Accept: "text/event-stream",
          },
          body: JSON.stringify({
            selectedTxnIds: `${deliId},${mtaId}`,
            bulkCategory: "Daily Commute",
            txnGridSearch: "",
            txnGridFrom: "2026-12-18",
            txnGridTo: "2026-12-20",
          }),
        },
      );
      expect(bulkCatRes.status).toBe(200);
      const bulkCatBody = await bulkCatRes.text();
      expect(bulkCatBody).toContain(
        'Applied category &quot;Daily Commute&quot; to 2 expense transaction(s).',
      );
      expect(bulkCatBody).toContain("Daily Commute");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await runtime.dispose();
    }
  });
});

describe("transaction_type and self_transfers linking", () => {
  it("defaults debits to payment, credits to credit, excludes self-transfers from expenses, and auto-links bank & credit card CSV transfers", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "homerward-st-"));
    tempDirs.push(dir);

    const configLayer = makeAppConfigLayer({
      dbPath: path.join(dir, "st.db"),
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

          const checking = yield* finance.createAccount({
            name: "Checking",
            institutionName: "SoFi",
            lastFour: "4063",
            accountType: "checking",
          });
          const savings = yield* finance.createAccount({
            name: "Savings",
            institutionName: "Ally",
            lastFour: "9001",
            accountType: "savings",
          });
          const card = yield* finance.createCreditCard({
            name: "Venture X",
            issuer: "Capital One",
            lastFourDigits: "2699",
          });

          // Existing credit in Savings (+$500 on 2026-12-20)
          const savingsCredit = yield* finance.createTransaction({
            accountId: savings.id,
            occurredAt: "2026-12-20",
            amountDollars: "500.00",
            direction: "credit",
            description: "Incoming Transfer",
          });
          expect(savingsCredit.transactionType).toBe("credit");

          // Existing bank debit in Checking (-$120 on 2026-12-22) that will later match a CC payment CSV row
          const ccPayBankDebit = yield* finance.createTransaction({
            accountId: checking.id,
            occurredAt: "2026-12-22",
            amountDollars: "120.00",
            direction: "debit",
            description: "ACH Withdrawal 2699",
          });
          expect(ccPayBankDebit.transactionType).toBe("payment");

          // 1) Stage Bank CSV into Checking containing:
          //    - 2026-12-20 -$500.00 "Transfer to Ally Savings" -> matches savingsCredit by date & amount!
          //    - 2026-12-21 -$40.00 "Grocery Store" -> regular payment
          const bankCsv = [
            "Date,Description,Type,Amount,Current balance,Status",
            "2026-12-21,Grocery Store,DEBIT_CARD,-40.00,340.00,Posted",
            "2026-12-20,Transfer to Ally Savings,TRANSFER,-500.00,380.00,Posted",
          ].join("\n");

          const stagedBank = yield* finance.stageTransactionsCsv({
            accountId: checking.id,
            csvText: bankCsv,
            filename: "checking.csv",
            seedOpeningBalance: false,
          });

          expect(stagedBank.selfTransfers.length).toBe(1);
          const flaggedBankRow = stagedBank.selfTransfers[0]!;
          expect(flaggedBankRow.row.description).toBe(
            "Transfer to Ally Savings",
          );
          expect(flaggedBankRow.row.transactionType).toBe("self-transfer");
          expect(flaggedBankRow.row.linkedTransactionId).toBe(
            savingsCredit.transactionId,
          );
          expect(flaggedBankRow.candidates.length).toBe(1);
          expect(flaggedBankRow.candidates[0]!.transactionId).toBe(
            savingsCredit.transactionId,
          );

          yield* finance.commitStagedImport(
            checking.id,
            stagedBank.staging.stagingId,
            { forceUpload: true },
          );

          // Verify self_transfers row was created with description defaulting to the "from" transaction
          const transfersAfterBank = yield* finance.listSelfTransfers();
          expect(transfersAfterBank.length).toBe(1);
          expect(transfersAfterBank[0]!.toTransactionId).toBe(
            savingsCredit.transactionId,
          );
          expect(transfersAfterBank[0]!.description).toBe(
            "Transfer to Ally Savings",
          );

          // 2) Stage Credit Card CSV containing:
          //    - 2026-12-22 Credit $120.00 "AUTOPAY" -> matches ccPayBankDebit by date & amount!
          //    - 2026-12-21 Debit $40.00 "Same Amount Charge" -> NOT flagged (money only transfers TO credit card)
          const ccCsv = [
            "Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit",
            "2026-12-22,2026-12-23,2699,AUTOPAY,Payment/Credit,,120.00",
            "2026-12-21,2026-12-22,2699,Same Amount Charge,Shopping,40.00,",
          ].join("\n");

          const stagedCc = yield* finance.stageCreditCardCsv({
            creditCardId: card.id,
            csvText: ccCsv,
            filename: "cc.csv",
          });

          expect(stagedCc.selfTransfers.length).toBe(1);
          expect(stagedCc.selfTransfers[0]!.row.description).toBe("AUTOPAY");
          expect(stagedCc.selfTransfers[0]!.row.linkedTransactionId).toBe(
            ccPayBankDebit.transactionId,
          );

          yield* finance.commitStagedCreditCardImport(
            card.id,
            stagedCc.staging.stagingId,
          );

          // Verify second self_transfers row exists & original bank debit was upgraded to 'self-transfer'
          const allTransfers = yield* finance.listSelfTransfers();
          expect(allTransfers.length).toBe(2);
          const ccTransfer = allTransfers.find(
            (st) => st.fromTransactionId === ccPayBankDebit.transactionId,
          )!;
          expect(ccTransfer.description).toBe("ACH Withdrawal 2699");

          const checkingDetail = yield* finance.getAccountDetail(checking.id);
          const upgradedDebit = checkingDetail.transactions.find(
            (t) => t.transactionId === ccPayBankDebit.transactionId,
          )!;
          expect(upgradedDebit.transactionType).toBe("self-transfer");

          // Verify expenses report ONLY includes the two real expenses ($40 Grocery Store + $40 Same Amount Charge = $80)
          // and excludes BOTH self-transfers ($500 to Ally + $120 CC payment)!
          const report = yield* finance.getExpensesReport(
            parseExpensesReportQuery(
              new URLSearchParams(),
              new Date(2026, 11, 27),
            ),
            new Date(2026, 11, 27),
          );
          expect(report.items.length).toBe(2);
          expect(report.totalExpenseCents).toBe(8000);
          expect(report.items.map((i) => i.description).sort()).toEqual([
            "Grocery Store",
            "Same Amount Charge",
          ]);
        }),
      );
    } finally {
      await runtime.dispose();
    }
  });

  it("renders unified transactions grid sorted by date DESC then transaction ID DESC, with read-only -> edit mode dialog for type & counter-transaction linking", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "homerward-txngrid-"));
    tempDirs.push(dir);

    const configLayer = makeAppConfigLayer({
      dbPath: path.join(dir, "txngrid.db"),
      auth: {
        enabled: true,
        cookieSecret: "txngrid-test-secret",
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
      const { bankDebitTxnId, ccPayTxnId } = await runtime.runPromise(
        Effect.gen(function* () {
          const auth = yield* AuthService;
          yield* auth.createOrUpdateUser({
            email: "grid@example.com",
            password: "GridPassword123!",
            roles: ["USER"],
          });
          const finance = yield* FinanceService;
          const savings = yield* finance.createAccount({
            name: "Savings",
            institutionName: "SoFi",
            lastFour: "7344",
            accountType: "savings",
          });
          const venture = yield* finance.createCreditCard({
            name: "Venture",
            issuer: "Capital One",
            lastFourDigits: "2699",
          });

          const t1 = yield* finance.createTransaction({
            accountId: savings.id,
            occurredAt: "2026-12-13",
            amountDollars: "3455.98",
            direction: "debit",
            description: "Capital One Card",
          });
          const t2 = yield* finance.createTransaction({
            accountId: savings.id,
            occurredAt: "2026-12-13",
            amountDollars: "50.00",
            direction: "debit",
            description: "Same Day Newer ID",
          });
          const t3 = yield* finance.createCreditCardTransaction({
            creditCardId: venture.id,
            date: "2026-12-12",
            amountDollars: "3455.98",
            direction: "credit",
            description: "Capital One Card",
          });
          return {
            bankDebitTxnId: t1.transactionId,
            sameDayNewerTxnId: t2.transactionId,
            ccPayTxnId: t3.transactionId,
          };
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
          email: "grid@example.com",
          password: "GridPassword123!",
          next: "/finance/transactions",
        }),
      });
      const cookie = (loginRes.headers.get("set-cookie") ?? "").split(";")[0]!;

      // 1) Grid view sorted by Date DESC, then Transaction ID DESC
      const pageRes = await fetch(`${base}/finance/transactions`, {
        headers: { Cookie: cookie },
      });
      expect(pageRes.status).toBe(200);
      const pageHtml = await pageRes.text();
      expect(pageHtml).toContain("All Transactions (3)");
      // On 2026-12-13, Same Day Newer ID (higher txnId) appears before Capital One Card
      expect(pageHtml.indexOf("Same Day Newer ID")).toBeLessThan(
        pageHtml.indexOf("Capital One Card"),
      );

      // 2) Clicking a row opens dialog in Read-Only mode first
      const viewModalRes = await fetch(
        `${base}/finance/transactions/${bankDebitTxnId}/modal`,
        {
          headers: { Cookie: cookie, Accept: "text/event-stream" },
        },
      );
      expect(viewModalRes.status).toBe(200);
      const viewModalBody = await viewModalRes.text();
      expect(viewModalBody).toContain('data-edit-mode="false"');
      expect(viewModalBody).toContain("Read-Only");
      expect(viewModalBody).toContain("matching counter transaction(s) found");
      expect(viewModalBody).not.toContain("Save Changes");

      // 3) Entering Edit mode unlocks transaction_type & counter transaction dropdown
      const editModalRes = await fetch(
        `${base}/finance/transactions/${bankDebitTxnId}/modal?edit=true`,
        {
          headers: { Cookie: cookie, Accept: "text/event-stream" },
        },
      );
      expect(editModalRes.status).toBe(200);
      const editModalBody = await editModalRes.text();
      expect(editModalBody).toContain('data-edit-mode="true"');
      expect(editModalBody).toContain("Save Changes");
      expect(editModalBody).toContain(`value="${ccPayTxnId}"`);

      // 4) Saving changes updates transaction_type to self-transfer & links counter transaction
      const saveRes = await fetch(
        `${base}/finance/transactions/${bankDebitTxnId}`,
        {
          method: "POST",
          headers: {
            Cookie: cookie,
            "Content-Type": "application/json",
            Accept: "text/event-stream",
          },
          body: JSON.stringify({
            modalTxnType: "self-transfer",
            modalTxnCategory: "",
            modalLinkedTxnId: String(ccPayTxnId),
            modalTransferDesc: "Capital One Card",
            txnGridSearch: "",
          }),
        },
      );
      expect(saveRes.status).toBe(200);
      const saveBody = await saveRes.text();
      expect(saveBody).toContain('data-edit-mode="false"');
      expect(saveBody).toContain("Transaction updated.");
      expect(saveBody).toContain(`#${ccPayTxnId}`);

      const transfers = await runtime.runPromise(
        Effect.flatMap(FinanceService, (f) => f.listSelfTransfers()),
      );
      expect(transfers.length).toBe(1);
      expect(transfers[0]).toMatchObject({
        fromTransactionId: bankDebitTxnId,
        toTransactionId: ccPayTxnId,
        description: "Capital One Card",
      });

      // Verify both legs (bank debit AND linked CC payment) appear as 'self-transfer' in unified grid
      const unified = await runtime.runPromise(
        Effect.flatMap(FinanceService, (f) => f.listAllUnifiedTransactions()),
      );
      expect(
        unified.find((t) => t.transactionId === bankDebitTxnId)?.transactionType,
      ).toBe("self-transfer");
      expect(
        unified.find((t) => t.transactionId === ccPayTxnId)?.transactionType,
      ).toBe("self-transfer");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await runtime.dispose();
    }
  });

  it("stages unlinked matching pairs via Auto-link self-transfers, allows individual veto, and commits only approved links", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "homerward-autolink-"));
    tempDirs.push(dir);

    const configLayer = makeAppConfigLayer({
      dbPath: path.join(dir, "autolink.db"),
      auth: {
        enabled: true,
        cookieSecret: "autolink-test-secret",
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
      const { savingsId, debitToApproveId, debitToVetoId } =
        await runtime.runPromise(
          Effect.gen(function* () {
            const auth = yield* AuthService;
            yield* auth.createOrUpdateUser({
              email: "auto@example.com",
              password: "AutoPassword123!",
              roles: ["USER"],
            });
            const finance = yield* FinanceService;
            const savings = yield* finance.createAccount({
              name: "Savings",
              institutionName: "SoFi",
              lastFour: "7344",
              accountType: "savings",
            });
            const checking = yield* finance.createAccount({
              name: "Checking",
              institutionName: "SoFi",
              lastFour: "4063",
              accountType: "checking",
            });
            const venture = yield* finance.createCreditCard({
              name: "Venture",
              issuer: "Capital One",
              lastFourDigits: "2699",
            });

            // Pair 1 (approve): Savings debit -> Venture CC payment (1 day apart, $3455.98)
            const d1 = yield* finance.createTransaction({
              accountId: savings.id,
              occurredAt: "2026-12-13",
              amountDollars: "3455.98",
              direction: "debit",
              description: "Capital One Card",
            });
            yield* finance.createCreditCardTransaction({
              creditCardId: venture.id,
              date: "2026-12-12",
              amountDollars: "3455.98",
              direction: "credit",
              description: "Capital One Card",
            });

            // Pair 2 (veto): Savings debit -> Checking credit (same day, $100.00)
            const d2 = yield* finance.createTransaction({
              accountId: savings.id,
              occurredAt: "2026-12-20",
              amountDollars: "100.00",
              direction: "debit",
              description: "Coincidental Expense",
            });
            yield* finance.createTransaction({
              accountId: checking.id,
              occurredAt: "2026-12-20",
              amountDollars: "100.00",
              direction: "credit",
              description: "Venmo From Friend",
            });

            return {
              savingsId: savings.id,
              debitToApproveId: d1.transactionId,
              debitToVetoId: d2.transactionId,
            };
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
          email: "auto@example.com",
          password: "AutoPassword123!",
          next: "/finance/transactions",
        }),
      });
      const cookie = (loginRes.headers.get("set-cookie") ?? "").split(";")[0]!;

      // Transactions page has the Auto-link self-transfers button
      const txnsPage = await fetch(`${base}/finance/transactions`, {
        headers: { Cookie: cookie },
      });
      expect(await txnsPage.text()).toContain("Auto-link self-transfers");

      // Click Auto-link self-transfers -> stages 2 pairs and redirects to review
      const stageRes = await fetch(
        `${base}/finance/transactions/auto-link/stage`,
        {
          method: "POST",
          redirect: "manual",
          headers: { Cookie: cookie },
        },
      );
      expect(stageRes.status).toBe(303);
      const stageLoc = stageRes.headers.get("location") ?? "";
      expect(stageLoc).toMatch(/^\/finance\/transactions\/auto-link\/stage\//);
      const stagingId = decodeURIComponent(stageLoc.split("/").pop()!);

      const review = await runtime.runPromise(
        Effect.flatMap(FinanceService, (f) =>
          f.getStagedAutoLinkReview(stagingId),
        ),
      );
      expect(review.pairs.length).toBe(2);
      expect(review.approvedCount).toBe(2);

      // Opening the review page auto-opens the step-by-step modal at step 0
      const autoPageRes = await fetch(`${base}${stageLoc}`, {
        headers: { Cookie: cookie },
      });
      expect(autoPageRes.status).toBe(200);
      const autoPageHtml = await autoPageRes.text();
      expect(autoPageHtml).toContain('id="auto-link-step-modal"');
      expect(autoPageHtml).toContain('data-step-index="0"');
      expect(autoPageHtml).toContain("Suggested Self-Transfer 1 of 2");

      // Veto Pair 2 (the $100 coincidental match) via Datastar SSE with advance=1
      const pairToVeto = review.pairs.find(
        (p) => p.from.transactionId === debitToVetoId,
      )!;
      const vetoRes = await fetch(
        `${base}/finance/transactions/auto-link/stage/${encodeURIComponent(stagingId)}/rows/${pairToVeto.id}/veto?vetoed=true&step=0&advance=1`,
        {
          method: "POST",
          headers: { Cookie: cookie, Accept: "text/event-stream" },
        },
      );
      expect(vetoRes.status).toBe(200);
      const vetoBody = await vetoRes.text();
      expect(vetoBody).toContain("1 approved");
      expect(vetoBody).toContain("1 vetoed");
      expect(vetoBody).toContain('data-step-index="1"');

      // Commit -> links ONLY Pair 1
      const commitRes = await fetch(
        `${base}/finance/transactions/auto-link/stage/${encodeURIComponent(stagingId)}/commit`,
        {
          method: "POST",
          redirect: "manual",
          headers: { Cookie: cookie },
        },
      );
      expect(commitRes.status).toBe(303);
      expect(
        decodeURIComponent(commitRes.headers.get("location") ?? ""),
      ).toContain("Linked 1 self-transfer pair(s) (1 vetoed).");

      const transfers = await runtime.runPromise(
        Effect.flatMap(FinanceService, (f) => f.listSelfTransfers()),
      );
      expect(transfers.length).toBe(1);
      expect(transfers[0]!.fromTransactionId).toBe(debitToApproveId);

      const savingsDetail = await runtime.runPromise(
        Effect.flatMap(FinanceService, (f) => f.getAccountDetail(savingsId)),
      );
      const approvedTxn = savingsDetail.transactions.find(
        (t) => t.transactionId === debitToApproveId,
      )!;
      const vetoedTxn = savingsDetail.transactions.find(
        (t) => t.transactionId === debitToVetoId,
      )!;
      expect(approvedTxn.transactionType).toBe("self-transfer");
      expect(vetoedTxn.transactionType).toBe("payment");

      // Re-staging now finds only the 1 remaining unlinked pair; vetoing ALL pairs still renders an enabled Finish button and commits cleanly
      const stage2 = await fetch(
        `${base}/finance/transactions/auto-link/stage`,
        {
          method: "POST",
          redirect: "manual",
          headers: { Cookie: cookie },
        },
      );
      const stagingId2 = decodeURIComponent(
        (stage2.headers.get("location") ?? "").split("/").pop()!,
      );
      const review2 = await runtime.runPromise(
        Effect.flatMap(FinanceService, (f) =>
          f.getStagedAutoLinkReview(stagingId2),
        ),
      );
      expect(review2.pairs.length).toBe(1);
      const vetoAllRes = await fetch(
        `${base}/finance/transactions/auto-link/stage/${encodeURIComponent(stagingId2)}/rows/${review2.pairs[0]!.id}/veto?vetoed=true&step=0&advance=1`,
        {
          method: "POST",
          headers: { Cookie: cookie, Accept: "text/event-stream" },
        },
      );
      const vetoAllBody = await vetoAllRes.text();
      expect(vetoAllBody).toContain("Finish (0 linked, 1 vetoed)");
      expect(vetoAllBody).not.toContain('disabled\n            >Finish');

      const commitZero = await fetch(
        `${base}/finance/transactions/auto-link/stage/${encodeURIComponent(stagingId2)}/commit`,
        {
          method: "POST",
          redirect: "manual",
          headers: { Cookie: cookie },
        },
      );
      expect(commitZero.status).toBe(303);
      expect(
        decodeURIComponent(commitZero.headers.get("location") ?? ""),
      ).toContain("No self-transfers linked (1 vetoed).");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await runtime.dispose();
    }
  });
});
