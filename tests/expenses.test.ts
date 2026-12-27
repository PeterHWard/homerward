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

      // Dashboard renders the Weekly Expenses vs Bank Balance card & SVG
      const dashRes = await fetch(`${base}/finance`, {
        headers: { Cookie: cookie },
      });
      expect(dashRes.status).toBe(200);
      const dashHtml = await dashRes.text();
      expect(dashHtml).toContain("Weekly Expenses vs. Bank Balance");
      expect(dashHtml).toContain("<svg");
      expect(dashHtml).toContain("/finance/expenses");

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
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await runtime.dispose();
    }
  });
});
