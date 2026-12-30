import type {
  CreditCardSummary,
  CreditCardTransactionRecord,
  SelfTransferRecord,
  TransactionRecord,
} from "./domain.js";
import { isBankExpense, normalizeToYmd } from "./expenses.js";

export type ProjectionHorizonYears = 1 | 5 | 10;
export type IncomeSourceType = "combined";
export type ProjectionOneOffKind = "expense" | "windfall";

export interface ProjectionUserOption {
  readonly id: number;
  readonly label: string;
}

export interface ProjectionIncomeSourceConfig {
  readonly id: string; // e.g. "user:1:combined"
  readonly userId: number;
  readonly userLabel: string;
  readonly sourceType: IncomeSourceType;
  readonly label: string;
  readonly selected: boolean;
  readonly quarterlyIncomeCents: number;
  readonly annualIncreasePercent: number;
}

export interface ProjectionOneOff {
  readonly id: string;
  readonly label: string;
  readonly kind: ProjectionOneOffKind;
  readonly quarterKey: string; // e.g. "2027-Q1"
  readonly amountCents: number; // positive cents
}

export interface ProjectionConfig {
  readonly savedProjectionId: number | null;
  readonly savedProjectionName: string | null;
  readonly horizonYears: ProjectionHorizonYears;
  readonly lookbackMonths: number;
  readonly inflationPercent: number;
  readonly quarterlyExpenseCents: number;
  readonly incomeSources: ReadonlyArray<ProjectionIncomeSourceConfig>;
  readonly oneOffs: ReadonlyArray<ProjectionOneOff>;
}

export interface SavedProjectionRecord {
  readonly id: number;
  readonly userId: number;
  readonly name: string;
  readonly horizonYears: ProjectionHorizonYears;
  readonly lookbackMonths: number;
  readonly inflationPercent: number;
  readonly quarterlyExpenseCents: number;
  readonly incomeSources: ReadonlyArray<ProjectionIncomeSourceConfig>;
  readonly oneOffs: ReadonlyArray<ProjectionOneOff>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface LookbackBaseline {
  readonly lookbackMonths: number;
  readonly fromDate: string;
  readonly toDate: string;
  readonly totalIncomeCents: number;
  readonly derivedQuarterlyIncomeCents: number;
  readonly totalExpenseCents: number;
  readonly derivedQuarterlyExpenseCents: number;
  readonly startingNetBalanceCents: number;
}

export interface ProjectedQuarterBucket {
  readonly quarterIndex: number; // 0-based
  readonly quarterKey: string; // "2027-Q1"
  readonly label: string; // "2027 Q1"
  readonly baseIncomeCents: number;
  readonly windfallCents: number;
  readonly totalIncomeCents: number;
  readonly baseExpenseCents: number;
  readonly oneOffExpenseCents: number;
  readonly totalExpenseCents: number;
  readonly netSavingsCents: number;
  readonly cumulativeSavingsCents: number;
  readonly projectedNetBalanceCents: number;
}

export interface ProjectionResult {
  readonly config: ProjectionConfig;
  readonly baseline: LookbackBaseline;
  readonly quarters: ReadonlyArray<ProjectedQuarterBucket>;
  readonly totalIncomeCents: number;
  readonly totalExpenseCents: number;
  readonly totalSavingsCents: number;
  readonly startingNetBalanceCents: number;
  readonly endingNetBalanceCents: number;
}

export const VALID_HORIZON_YEARS: ReadonlyArray<ProjectionHorizonYears> = [
  1, 5, 10,
];

export const VALID_LOOKBACK_MONTHS: ReadonlyArray<number> = [3, 6, 12, 24];

export const normalizeHorizonYears = (raw: number): ProjectionHorizonYears => {
  if (raw === 5) return 5;
  if (raw === 10) return 10;
  return 1;
};

export const normalizeLookbackMonths = (raw: number): number => {
  if (VALID_LOOKBACK_MONTHS.includes(raw)) return raw;
  return 12;
};

const formatYmd = (d: Date): string => {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};

export const getLookbackDateRange = (
  lookbackMonths: number,
  now: Date = new Date(),
): { readonly from: string; readonly to: string } => {
  const end = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  const start = new Date(end.getTime());
  start.setUTCMonth(start.getUTCMonth() - lookbackMonths);
  start.setUTCDate(start.getUTCDate() + 1);
  return { from: formatYmd(start), to: formatYmd(end) };
};

/**
 * Generates sequential calendar quarter keys starting from the next upcoming
 * quarter (or current quarter if at the very start) relative to `now`.
 */
export const generateQuarterKeys = (
  horizonYears: ProjectionHorizonYears,
  now: Date = new Date(),
): ReadonlyArray<{ readonly quarterKey: string; readonly label: string }> => {
  const totalQuarters = horizonYears * 4;
  // Start with the quarter containing `now` + 1 quarter if more than halfway through?
  // Starting at the current calendar quarter is clean and predictable:
  let year = now.getUTCFullYear();
  let quarter = Math.floor(now.getUTCMonth() / 3) + 1; // 1..4
  // Move to next quarter if we're in the last 15 days of a quarter, otherwise current quarter
  const result: Array<{ readonly quarterKey: string; readonly label: string }> =
    [];
  for (let i = 0; i < totalQuarters; i += 1) {
    result.push({
      quarterKey: `${year}-Q${quarter}`,
      label: `${year} Q${quarter}`,
    });
    quarter += 1;
    if (quarter > 4) {
      quarter = 1;
      year += 1;
    }
  }
  return result;
};

/**
 * Derives historic quarterly income ("Combined" = all non-self-transfer bank deposits)
 * and historic quarterly expenses (unified bank expenses + credit card charges)
 * over the selected look-back period.
 */
export const deriveLookbackBaseline = (params: {
  readonly lookbackMonths: number;
  readonly bankTransactions: ReadonlyArray<TransactionRecord>;
  readonly creditCardTransactions: ReadonlyArray<CreditCardTransactionRecord>;
  readonly creditCards: ReadonlyArray<CreditCardSummary>;
  readonly selfTransfers: ReadonlyArray<SelfTransferRecord>;
  readonly startingNetBalanceCents: number;
  readonly now?: Date;
}): LookbackBaseline => {
  const lookbackMonths = normalizeLookbackMonths(params.lookbackMonths);
  const { from, to } = getLookbackDateRange(lookbackMonths, params.now);
  const quartersInLookback = lookbackMonths / 3;

  const linkedTxnIds = new Set<number>();
  for (const st of params.selfTransfers) {
    linkedTxnIds.add(st.fromTransactionId);
    linkedTxnIds.add(st.toTransactionId);
  }
  const trackedIssuers = params.creditCards.map((c) => c.issuer);

  let totalIncomeCents = 0;
  let totalExpenseCents = 0;

  for (const bt of params.bankTransactions) {
    const ymd = normalizeToYmd(bt.occurredAt);
    if (ymd < from || ymd > to) continue;

    if (bt.amountCents > 0) {
      // Combined income: all non-self-transfer deposits
      const isSelfTransfer =
        bt.transactionType === "self-transfer" ||
        linkedTxnIds.has(bt.transactionId);
      if (!isSelfTransfer) {
        totalIncomeCents += bt.amountCents;
      }
    } else if (bt.amountCents < 0) {
      if (
        !linkedTxnIds.has(bt.transactionId) &&
        isBankExpense(bt, trackedIssuers)
      ) {
        totalExpenseCents += Math.abs(bt.amountCents);
      }
    }
  }

  for (const ct of params.creditCardTransactions) {
    const ymd = normalizeToYmd(ct.date);
    if (ymd < from || ymd > to) continue;
    if (ct.amountCents > 0) {
      totalExpenseCents += ct.amountCents;
    }
  }

  return {
    lookbackMonths,
    fromDate: from,
    toDate: to,
    totalIncomeCents,
    derivedQuarterlyIncomeCents: Math.round(
      totalIncomeCents / quartersInLookback,
    ),
    totalExpenseCents,
    derivedQuarterlyExpenseCents: Math.round(
      totalExpenseCents / quartersInLookback,
    ),
    startingNetBalanceCents: params.startingNetBalanceCents,
  };
};

/**
 * Builds default income sources grouped by user.
 * Currently defines one source type ("Combined") per user; the current user's
 * Combined source is selected by default and initialized with the look-back
 * derived quarterly income.
 */
export const buildDefaultIncomeSources = (params: {
  readonly users: ReadonlyArray<ProjectionUserOption>;
  readonly currentUserId: number;
  readonly derivedQuarterlyIncomeCents: number;
}): ReadonlyArray<ProjectionIncomeSourceConfig> => {
  const list =
    params.users.length > 0
      ? params.users
      : [{ id: params.currentUserId, label: "Current User" }];

  return list.map((u) => {
    const isCurrent = u.id === params.currentUserId;
    return {
      id: `user:${u.id}:combined`,
      userId: u.id,
      userLabel: u.label,
      sourceType: "combined" as const,
      label: "Combined",
      selected: isCurrent,
      quarterlyIncomeCents: isCurrent ? params.derivedQuarterlyIncomeCents : 0,
      annualIncreasePercent: 3,
    };
  });
};

/**
 * Computes quarterly income, expenses, net savings, and cumulative net balance
 * across the configured horizon.
 *
 * - Each selected income source compounds independently at its own `annualIncreasePercent`:
 *   `quarterlyIncomeCents * (1 + annualIncreasePercent / 100) ** (quarterIndex / 4)`
 * - Base quarterly expenses compound at `inflationPercent`:
 *   `quarterlyExpenseCents * (1 + inflationPercent / 100) ** (quarterIndex / 4)`
 * - One-offs (expenses and windfalls) are excluded from both inflation and income-increase
 *   compounding and added at face value in their matching quarter.
 */
export const computeQuarterlyProjection = (params: {
  readonly config: ProjectionConfig;
  readonly baseline: LookbackBaseline;
  readonly now?: Date;
}): ProjectionResult => {
  const { config, baseline } = params;
  const quarterDefs = generateQuarterKeys(config.horizonYears, params.now);

  const oneOffsByQuarter = new Map<
    string,
    { windfallCents: number; expenseCents: number }
  >();
  for (const oo of config.oneOffs) {
    if (oo.amountCents <= 0) continue;
    const entry = oneOffsByQuarter.get(oo.quarterKey) ?? {
      windfallCents: 0,
      expenseCents: 0,
    };
    if (oo.kind === "windfall") {
      entry.windfallCents += oo.amountCents;
    } else {
      entry.expenseCents += oo.amountCents;
    }
    oneOffsByQuarter.set(oo.quarterKey, entry);
  }

  const selectedSources = config.incomeSources.filter((s) => s.selected);
  const inflationFactorBase = Math.max(0, 1 + config.inflationPercent / 100);

  let cumulativeSavingsCents = 0;
  let totalIncomeCents = 0;
  let totalExpenseCents = 0;

  const quarters: ProjectedQuarterBucket[] = quarterDefs.map((qDef, idx) => {
    const yearsElapsed = idx / 4;

    let baseIncomeCents = 0;
    for (const src of selectedSources) {
      const growthBase = Math.max(0, 1 + src.annualIncreasePercent / 100);
      baseIncomeCents += Math.round(
        src.quarterlyIncomeCents * growthBase ** yearsElapsed,
      );
    }

    const baseExpenseCents = Math.round(
      config.quarterlyExpenseCents * inflationFactorBase ** yearsElapsed,
    );

    const oo = oneOffsByQuarter.get(qDef.quarterKey) ?? {
      windfallCents: 0,
      expenseCents: 0,
    };

    const qTotalIncome = baseIncomeCents + oo.windfallCents;
    const qTotalExpense = baseExpenseCents + oo.expenseCents;
    const netSavingsCents = qTotalIncome - qTotalExpense;
    cumulativeSavingsCents += netSavingsCents;
    totalIncomeCents += qTotalIncome;
    totalExpenseCents += qTotalExpense;

    return {
      quarterIndex: idx,
      quarterKey: qDef.quarterKey,
      label: qDef.label,
      baseIncomeCents,
      windfallCents: oo.windfallCents,
      totalIncomeCents: qTotalIncome,
      baseExpenseCents,
      oneOffExpenseCents: oo.expenseCents,
      totalExpenseCents: qTotalExpense,
      netSavingsCents,
      cumulativeSavingsCents,
      projectedNetBalanceCents:
        baseline.startingNetBalanceCents + cumulativeSavingsCents,
    };
  });

  return {
    config,
    baseline,
    quarters,
    totalIncomeCents,
    totalExpenseCents,
    totalSavingsCents: cumulativeSavingsCents,
    startingNetBalanceCents: baseline.startingNetBalanceCents,
    endingNetBalanceCents:
      baseline.startingNetBalanceCents + cumulativeSavingsCents,
  };
};
