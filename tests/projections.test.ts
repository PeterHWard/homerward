import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { Effect, ManagedRuntime } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { makeAppConfigLayer } from "../src/config.js";
import { AuthService } from "../src/features/auth/service.js";
import type {
  CreditCardSummary,
  CreditCardTransactionRecord,
  SelfTransferRecord,
  TransactionRecord,
} from "../src/features/finance/domain.js";
import {
  computeQuarterlyProjection,
  deriveLookbackBaseline,
  generateQuarterKeys,
  type ProjectionConfig,
} from "../src/features/finance/projections.js";
import { FinanceService } from "../src/features/finance/service.js";
import { handleHttpRequest, makeAppLayer } from "../src/index.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("projections engine", () => {
  const now = new Date("2026-12-30T12:00:00Z");

  it("derives look-back quarterly income (excluding self-transfers) and expenses", () => {
    const bankTxns: TransactionRecord[] = [
      {
        id: 1,
        transactionId: 101,
        accountId: 1,
        occurredAt: "2026-06-15",
        amountCents: 400000, // +$4,000 paycheck (income)
        balanceCents: 400000,
        description: "Payroll",
        notes: "",
        expensePrimaryCategory: null,
        transactionType: "credit",
        isCreditCardPayment: false,
        datasource: "manual-add",
        institutionId: null,
        importId: null,
        createdAt: "2026-06-15T00:00:00Z",
      },
      {
        id: 2,
        transactionId: 102,
        accountId: 1,
        occurredAt: "2026-07-15",
        amountCents: 200000, // +$2,000 self-transfer deposit (EXCLUDED from income)
        balanceCents: 600000,
        description: "Transfer from Savings",
        notes: "",
        expensePrimaryCategory: null,
        transactionType: "self-transfer",
        isCreditCardPayment: false,
        datasource: "manual-add",
        institutionId: null,
        importId: null,
        createdAt: "2026-07-15T00:00:00Z",
      },
      {
        id: 3,
        transactionId: 103,
        accountId: 1,
        occurredAt: "2026-08-01",
        amountCents: -120000, // -$1,200 rent (bank expense)
        balanceCents: 480000,
        description: "Rent",
        notes: "",
        expensePrimaryCategory: "Housing",
        transactionType: "payment",
        isCreditCardPayment: false,
        datasource: "manual-add",
        institutionId: null,
        importId: null,
        createdAt: "2026-08-01T00:00:00Z",
      },
    ];

    const ccTxns: CreditCardTransactionRecord[] = [
      {
        id: 1,
        creditCardId: 1,
        transactionId: 201,
        amountCents: 80000, // $800 CC charge (expense)
        balanceCents: 80000,
        expensePrimaryCategory: "Groceries",
        description: "Supermarket",
        date: "2026-09-10",
        postedDate: "2026-09-11",
        datasource: "manual-add",
        institutionId: null,
        importId: null,
        createdAt: "2026-09-10T00:00:00Z",
      },
    ];

    const creditCards: CreditCardSummary[] = [];
    const selfTransfers: SelfTransferRecord[] = [];

    const baseline = deriveLookbackBaseline({
      lookbackMonths: 12,
      bankTransactions: bankTxns,
      creditCardTransactions: ccTxns,
      creditCards,
      selfTransfers,
      startingNetBalanceCents: 500000,
      now,
    });

    expect(baseline.totalIncomeCents).toBe(400000);
    expect(baseline.derivedQuarterlyIncomeCents).toBe(100000); // $4,000 / 4 quarters
    expect(baseline.totalExpenseCents).toBe(200000); // $1,200 + $800
    expect(baseline.derivedQuarterlyExpenseCents).toBe(50000); // $2,000 / 4 quarters
  });

  it("compounds income increases & inflation quarterly while excluding one-offs from compounding", () => {
    const qKeys = generateQuarterKeys(5, now);
    expect(qKeys.length).toBe(20);
    expect(generateQuarterKeys(1, now).length).toBe(4);
    expect(generateQuarterKeys(10, now).length).toBe(40);

    const baseline = {
      lookbackMonths: 12,
      fromDate: "2025-12-31",
      toDate: "2026-12-30",
      totalIncomeCents: 400000,
      derivedQuarterlyIncomeCents: 100000,
      totalExpenseCents: 200000,
      derivedQuarterlyExpenseCents: 50000,
      startingNetBalanceCents: 1000000, // $10,000
    };

    const config: ProjectionConfig = {
      savedProjectionId: null,
      savedProjectionName: null,
      horizonYears: 5,
      lookbackMonths: 12,
      inflationPercent: 10, // 10% annual inflation
      quarterlyExpenseCents: 50000, // $500/qtr
      incomeSources: [
        {
          id: "user:1:combined",
          userId: 1,
          userLabel: "Alice",
          sourceType: "combined",
          label: "Combined",
          selected: true,
          quarterlyIncomeCents: 100000, // $1,000/qtr
          annualIncreasePercent: 20, // 20% annual increase
        },
        {
          id: "user:2:combined",
          userId: 2,
          userLabel: "Bob",
          sourceType: "combined",
          label: "Combined",
          selected: false, // unselected -> ignored
          quarterlyIncomeCents: 999999,
          annualIncreasePercent: 50,
        },
      ],
      oneOffs: [
        {
          id: "oo-1",
          label: "Bonus",
          kind: "windfall",
          quarterKey: qKeys[4]!.quarterKey, // Q5 (1 year out)
          amountCents: 25000, // $250 exact, NOT increased by 20%
        },
        {
          id: "oo-2",
          label: "Roof Repair",
          kind: "expense",
          quarterKey: qKeys[4]!.quarterKey, // Q5 (1 year out)
          amountCents: 40000, // $400 exact, NOT inflated by 10%
        },
      ],
    };

    const res = computeQuarterlyProjection({ config, baseline, now });
    expect(res.quarters.length).toBe(20);

    // Q1 (idx=0): uncompounded
    expect(res.quarters[0]!.baseIncomeCents).toBe(100000);
    expect(res.quarters[0]!.baseExpenseCents).toBe(50000);
    expect(res.quarters[0]!.netSavingsCents).toBe(50000);

    // Q5 (idx=4, 1 full year elapsed):
    // baseIncome = $1,000 * 1.20 = $1,200 (120000), windfall = $250 (25000, uncompounded!)
    // baseExpense = $500 * 1.10 = $550 (55000), oneOffExpense = $400 (40000, uncompounded!)
    const q5 = res.quarters[4]!;
    expect(q5.baseIncomeCents).toBe(120000);
    expect(q5.windfallCents).toBe(25000);
    expect(q5.totalIncomeCents).toBe(145000);
    expect(q5.baseExpenseCents).toBe(55000);
    expect(q5.oneOffExpenseCents).toBe(40000);
    expect(q5.totalExpenseCents).toBe(95000);
    expect(q5.netSavingsCents).toBe(50000);
  });

  it("renders /finance/projections and supports saving, updating existing, and saving as new", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "homerward-proj-"));
    tempDirs.push(dir);
    const configLayer = makeAppConfigLayer({
      dbPath: path.join(dir, "proj.db"),
      auth: {
        enabled: true,
        cookieSecret: "proj-test-secret",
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
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    try {
      const userId = await runtime.runPromise(
        Effect.gen(function* () {
          const auth = yield* AuthService;
          const user = yield* auth.createOrUpdateUser({
            email: "planner@example.com",
            password: "Password123!",
            firstName: "Pat",
            lastName: "Planner",
            roles: ["USER"],
          });
          return user.id;
        }),
      );

      const loginRes = await fetch(`${base}/login`, {
        method: "POST",
        redirect: "manual",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          email: "planner@example.com",
          password: "Password123!",
        }),
      });
      const cookie = (loginRes.headers.get("set-cookie") ?? "").split(";")[0]!;

      // Page renders with Combined source grouped under Pat Planner
      const pageRes = await fetch(`${base}/finance/projections`, {
        headers: { Cookie: cookie },
      });
      expect(pageRes.status).toBe(200);
      const html = await pageRes.text();
      expect(html).toContain("Projections");
      expect(html).toContain("Pat Planner");
      expect(html).toContain("Combined");
      expect(html).toContain("1 Year");
      expect(html).toContain("5 Years");
      expect(html).toContain("10 Years");

      // Save a new projection, update it in place, and save a second copy ("Save as new")
      const { saved1, updated1, saved2 } = await runtime.runPromise(
        Effect.gen(function* () {
          const finance = yield* FinanceService;
          const s1 = yield* finance.saveProjection({
            mode: "create",
            existingId: null,
            userId,
            name: "Base 1Y Plan",
            horizonYears: 1,
            lookbackMonths: 12,
            inflationPercent: 3.0,
            quarterlyExpenseCents: 600000,
            incomeSources: [
              {
                id: `user:${userId}:combined`,
                userId,
                userLabel: "Pat Planner",
                sourceType: "combined",
                label: "Combined",
                selected: true,
                quarterlyIncomeCents: 1000000,
                annualIncreasePercent: 4,
              },
            ],
            oneOffs: [],
          });

          const u1 = yield* finance.saveProjection({
            mode: "update",
            existingId: s1.id,
            userId,
            name: "Base 5Y Plan",
            horizonYears: 5,
            lookbackMonths: 12,
            inflationPercent: 3.5,
            quarterlyExpenseCents: 620000,
            incomeSources: s1.incomeSources,
            oneOffs: [],
          });

          const s2 = yield* finance.saveProjection({
            mode: "create",
            existingId: s1.id,
            userId,
            name: "Stretch 10Y Plan",
            horizonYears: 10,
            lookbackMonths: 12,
            inflationPercent: 2.5,
            quarterlyExpenseCents: 550000,
            incomeSources: s1.incomeSources,
            oneOffs: [],
          });

          return { saved1: s1, updated1: u1, saved2: s2 };
        }),
      );

      expect(updated1.id).toBe(saved1.id);
      expect(updated1.name).toBe("Base 5Y Plan");
      expect(updated1.horizonYears).toBe(5);
      expect(saved2.id).not.toBe(saved1.id);
      expect(saved2.horizonYears).toBe(10);

      // Loading saved projection shows its name and Update vs Save-as-New options in save modal
      const loadedRes = await fetch(
        `${base}/finance/projections?id=${saved1.id}`,
        { headers: { Cookie: cookie } },
      );
      expect(loadedRes.status).toBe(200);
      const loadedHtml = await loadedRes.text();
      expect(loadedHtml).toContain("Base 5Y Plan");
      expect(loadedHtml).toContain("Stretch 10Y Plan");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await runtime.dispose();
    }
  });
});
