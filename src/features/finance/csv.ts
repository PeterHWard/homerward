import { parseDollarsToCents } from "./domain.js";

export type CsvFormatId = "sofi";

export interface ParsedCsvTransaction {
  readonly occurredAt: string;
  readonly description: string;
  readonly type: string;
  readonly amountCents: number;
  readonly currentBalanceCents: number | null;
  readonly status: string;
  readonly notes: string;
  readonly rowNumber: number;
}

export interface ParseCsvOptions {
  readonly includePending?: boolean;
}

export interface ParseCsvResult {
  readonly format: CsvFormatId;
  readonly transactions: ReadonlyArray<ParsedCsvTransaction>;
  readonly skippedPendingCount: number;
  readonly skippedOtherStatusCount: number;
}

export class CsvParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CsvParseError";
  }
}

/**
 * RFC 4180 CSV parser supporting UTF-8 BOM, CRLF/LF newlines, quoted fields,
 * and escaped double-quotes ("").
 */
export const parseCsvRecords = (rawText: string): ReadonlyArray<ReadonlyArray<string>> => {
  const text = rawText.startsWith("\uFEFF") ? rawText.slice(1) : rawText;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      if (text[i + 1] === "\n") {
        i += 1;
      }
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    throw new CsvParseError("Malformed CSV: unterminated quoted field.");
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => cell.trim().length > 0));
};

const SOFI_HEADERS = [
  "date",
  "description",
  "type",
  "amount",
  "current balance",
  "status",
] as const;

const normalizeHeader = (header: string): string =>
  header.trim().toLowerCase().replace(/\s+/g, " ");

export const detectCsvFormat = (
  headerRow: ReadonlyArray<string>,
): CsvFormatId | null => {
  const normalized = headerRow.map(normalizeHeader);
  if (
    normalized.length === SOFI_HEADERS.length &&
    SOFI_HEADERS.every((expected, idx) => normalized[idx] === expected)
  ) {
    return "sofi";
  }
  return null;
};

const normalizeCsvDate = (raw: string): string | null => {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Preserve date-only YYYY-MM-DD as-is to avoid UTC timezone off-by-one shifts
  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (ymd) {
    const year = Number(ymd[1]);
    const month = Number(ymd[2]);
    const day = Number(ymd[3]);
    const check = new Date(Date.UTC(year, month - 1, day));
    if (
      check.getUTCFullYear() === year &&
      check.getUTCMonth() === month - 1 &&
      check.getUTCDate() === day
    ) {
      return trimmed;
    }
    return null;
  }

  // Also support MM/DD/YYYY if encountered
  const mdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (mdy) {
    const month = Number(mdy[1]);
    const day = Number(mdy[2]);
    const year = Number(mdy[3]);
    const check = new Date(Date.UTC(year, month - 1, day));
    if (
      check.getUTCFullYear() === year &&
      check.getUTCMonth() === month - 1 &&
      check.getUTCDate() === day
    ) {
      return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
    return null;
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed.toISOString();
};

const formatTransactionNotes = (type: string, status: string): string => {
  const parts: string[] = [];
  if (type) parts.push(type);
  if (status) parts.push(status);
  return parts.join(" • ");
};

export const parseBankCsv = (
  csvText: string,
  options?: ParseCsvOptions,
): ParseCsvResult => {
  const records = parseCsvRecords(csvText);
  if (records.length === 0) {
    throw new CsvParseError("CSV file is empty.");
  }

  const headerRow = records[0]!;
  const format = detectCsvFormat(headerRow);
  if (!format) {
    throw new CsvParseError(
      'Unsupported CSV header. Expected: "Date,Description,Type,Amount,Current balance,Status".',
    );
  }

  if (records.length === 1) {
    throw new CsvParseError("CSV file contains a header but no transaction rows.");
  }

  const includePending = options?.includePending === true;
  const parsed: ParsedCsvTransaction[] = [];
  let skippedPendingCount = 0;
  let skippedOtherStatusCount = 0;

  for (let i = 1; i < records.length; i += 1) {
    const row = records[i]!;
    const rowNumber = i + 1;

    if (row.length < SOFI_HEADERS.length) {
      throw new CsvParseError(
        `Row ${rowNumber} has ${row.length} column(s); expected ${SOFI_HEADERS.length}.`,
      );
    }

    const rawDate = row[0] ?? "";
    const description = (row[1] ?? "").trim();
    const type = (row[2] ?? "").trim();
    const rawAmount = row[3] ?? "";
    const rawCurrentBalance = (row[4] ?? "").trim();
    const status = (row[5] ?? "").trim();

    const normalizedStatus = status.toLowerCase();
    if (normalizedStatus === "pending") {
      if (!includePending) {
        skippedPendingCount += 1;
        continue;
      }
    } else if (
      normalizedStatus === "cancelled" ||
      normalizedStatus === "canceled" ||
      normalizedStatus === "failed" ||
      normalizedStatus === "declined" ||
      normalizedStatus === "reversed"
    ) {
      skippedOtherStatusCount += 1;
      continue;
    }

    const occurredAt = normalizeCsvDate(rawDate);
    if (!occurredAt) {
      throw new CsvParseError(
        `Row ${rowNumber}: invalid Date "${rawDate.trim()}".`,
      );
    }

    const amountCents = parseDollarsToCents(rawAmount);
    if (amountCents === null) {
      throw new CsvParseError(
        `Row ${rowNumber}: invalid Amount "${rawAmount.trim()}".`,
      );
    }

    let currentBalanceCents: number | null = null;
    if (rawCurrentBalance.length > 0) {
      const parsedBalance = parseDollarsToCents(rawCurrentBalance);
      if (parsedBalance === null) {
        throw new CsvParseError(
          `Row ${rowNumber}: invalid Current balance "${rawCurrentBalance}".`,
        );
      }
      currentBalanceCents = parsedBalance;
    }

    parsed.push({
      occurredAt,
      description,
      type,
      amountCents,
      currentBalanceCents,
      status,
      notes: formatTransactionNotes(type, status),
      rowNumber,
    });
  }

  return {
    format,
    transactions: parsed,
    skippedPendingCount,
    skippedOtherStatusCount,
  };
};

export type CreditCardCsvFormatId = "capital_one";

export interface ParsedCreditCardCsvTransaction {
  readonly date: string;
  readonly postedDate: string | null;
  readonly cardNo: string;
  readonly description: string;
  readonly expensePrimaryCategory: string | null;
  readonly amountCents: number;
  readonly rowNumber: number;
}

export interface ParseCreditCardCsvResult {
  readonly format: CreditCardCsvFormatId;
  readonly transactions: ReadonlyArray<ParsedCreditCardCsvTransaction>;
}

const CAPITAL_ONE_HEADERS = [
  "transaction date",
  "posted date",
  "card no.",
  "description",
  "category",
  "debit",
  "credit",
] as const;

export const detectCreditCardCsvFormat = (
  headerRow: ReadonlyArray<string>,
): CreditCardCsvFormatId | null => {
  const normalized = headerRow.map(normalizeHeader);
  if (
    normalized.length === CAPITAL_ONE_HEADERS.length &&
    CAPITAL_ONE_HEADERS.every((expected, idx) => normalized[idx] === expected)
  ) {
    return "capital_one";
  }
  return null;
};

/**
 * Parses credit card CSVs with header:
 *   Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit
 *
 * Sign convention for credit cards:
 *   - Debit (charge / expense) -> positive amountCents (increases balance owed), category preserved
 *   - Credit (payment / refund) -> negative amountCents (reduces balance owed), category always null
 */
export const parseCreditCardCsv = (
  csvText: string,
): ParseCreditCardCsvResult => {
  const records = parseCsvRecords(csvText);
  if (records.length === 0) {
    throw new CsvParseError("CSV file is empty.");
  }

  const headerRow = records[0]!;
  const format = detectCreditCardCsvFormat(headerRow);
  if (!format) {
    throw new CsvParseError(
      'Unsupported credit card CSV header. Expected: "Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit".',
    );
  }

  if (records.length === 1) {
    throw new CsvParseError(
      "CSV file contains a header but no transaction rows.",
    );
  }

  const parsed: ParsedCreditCardCsvTransaction[] = [];

  for (let i = 1; i < records.length; i += 1) {
    const row = records[i]!;
    const rowNumber = i + 1;

    if (row.length < CAPITAL_ONE_HEADERS.length) {
      throw new CsvParseError(
        `Row ${rowNumber} has ${row.length} column(s); expected ${CAPITAL_ONE_HEADERS.length}.`,
      );
    }

    const rawDate = row[0] ?? "";
    const rawPostedDate = (row[1] ?? "").trim();
    const cardNo = (row[2] ?? "").trim();
    const description = (row[3] ?? "").trim();
    const rawCategory = (row[4] ?? "").trim();
    const rawDebit = (row[5] ?? "").trim();
    const rawCredit = (row[6] ?? "").trim();

    const date = normalizeCsvDate(rawDate);
    if (!date) {
      throw new CsvParseError(
        `Row ${rowNumber}: invalid Transaction Date "${rawDate.trim()}".`,
      );
    }

    let postedDate: string | null = null;
    if (rawPostedDate.length > 0) {
      const normalizedPosted = normalizeCsvDate(rawPostedDate);
      if (!normalizedPosted) {
        throw new CsvParseError(
          `Row ${rowNumber}: invalid Posted Date "${rawPostedDate}".`,
        );
      }
      postedDate = normalizedPosted;
    }

    if (rawDebit.length > 0 && rawCredit.length > 0) {
      throw new CsvParseError(
        `Row ${rowNumber}: both Debit and Credit columns are populated.`,
      );
    }
    if (rawDebit.length === 0 && rawCredit.length === 0) {
      throw new CsvParseError(
        `Row ${rowNumber}: neither Debit nor Credit amount is provided.`,
      );
    }

    let amountCents: number;
    let expensePrimaryCategory: string | null;

    if (rawDebit.length > 0) {
      const parsedDebit = parseDollarsToCents(rawDebit);
      if (parsedDebit === null) {
        throw new CsvParseError(
          `Row ${rowNumber}: invalid Debit amount "${rawDebit}".`,
        );
      }
      amountCents = Math.abs(parsedDebit);
      expensePrimaryCategory = rawCategory.length > 0 ? rawCategory : null;
    } else {
      const parsedCredit = parseDollarsToCents(rawCredit);
      if (parsedCredit === null) {
        throw new CsvParseError(
          `Row ${rowNumber}: invalid Credit amount "${rawCredit}".`,
        );
      }
      amountCents = -Math.abs(parsedCredit);
      // Categories are always null for credits
      expensePrimaryCategory = null;
    }

    if (amountCents === 0) {
      throw new CsvParseError(
        `Row ${rowNumber}: transaction amount cannot be $0.00.`,
      );
    }

    parsed.push({
      date,
      postedDate,
      cardNo,
      description,
      expensePrimaryCategory,
      amountCents,
      rowNumber,
    });
  }

  return {
    format,
    transactions: parsed,
  };
};

export interface ParsedSofiRelayRow {
  readonly date: string;
  readonly postedDate: string | null;
  readonly status: string;
  readonly accountName: string;
  readonly description: string;
  readonly primaryCategory: string | null;
  readonly detailedCategory: string | null;
  readonly amountCents: number; // Raw Relay sign: negative = outflow/expense, positive = inflow/payment
  readonly rowNumber: number;
}

export interface ParseSofiRelayCsvResult {
  readonly transactions: ReadonlyArray<ParsedSofiRelayRow>;
  readonly skippedPendingCount: number;
  readonly skippedOtherStatusCount: number;
}

const SOFI_RELAY_HEADERS = [
  "authorized date",
  "posted date",
  "status",
  "account name",
  "description",
  "primary category",
  "detailed category",
  "amount",
] as const;

export const isSofiRelayCsvHeader = (
  headerRow: ReadonlyArray<string>,
): boolean => {
  const normalized = headerRow.map(normalizeHeader);
  return (
    normalized.length === SOFI_RELAY_HEADERS.length &&
    SOFI_RELAY_HEADERS.every((expected, idx) => normalized[idx] === expected)
  );
};

/**
 * Extracts trailing last-4 digits from a Relay Account Name such as:
 *   "Venture ***2699" -> "2699"
 *   "Checking ••••4063" -> "4063"
 *   "Chase Savings - 1234" -> "1234"
 */
export const extractLastFourFromAccountName = (
  accountName: string,
): string | null => {
  const trimmed = accountName.trim();
  const maskedMatch = /(?:\*{2,}|•{2,}|x{2,}|-|\s|^)(\d{4})\s*$/i.exec(
    trimmed,
  );
  if (maskedMatch) return maskedMatch[1]!;
  const anyTrailing = /(\d{4})\s*$/.exec(trimmed);
  return anyTrailing ? anyTrailing[1]! : null;
};

export const parseSofiRelayCsv = (
  csvText: string,
  options?: ParseCsvOptions,
): ParseSofiRelayCsvResult => {
  const records = parseCsvRecords(csvText);
  if (records.length === 0) {
    throw new CsvParseError("CSV file is empty.");
  }

  const headerRow = records[0]!;
  if (!isSofiRelayCsvHeader(headerRow)) {
    throw new CsvParseError(
      'Unsupported SoFi Relay CSV header. Expected: "Authorized Date,Posted Date,Status,Account Name,Description,Primary Category,Detailed Category,Amount".',
    );
  }

  if (records.length === 1) {
    throw new CsvParseError(
      "CSV file contains a header but no transaction rows.",
    );
  }

  const includePending = options?.includePending === true;
  const parsed: ParsedSofiRelayRow[] = [];
  let skippedPendingCount = 0;
  let skippedOtherStatusCount = 0;

  for (let i = 1; i < records.length; i += 1) {
    const row = records[i]!;
    const rowNumber = i + 1;

    if (row.length < SOFI_RELAY_HEADERS.length) {
      throw new CsvParseError(
        `Row ${rowNumber} has ${row.length} column(s); expected ${SOFI_RELAY_HEADERS.length}.`,
      );
    }

    const rawAuthDate = (row[0] ?? "").trim();
    const rawPostedDate = (row[1] ?? "").trim();
    const status = (row[2] ?? "").trim();
    const accountName = (row[3] ?? "").trim();
    const description = (row[4] ?? "").trim();
    const primaryCategory = (row[5] ?? "").trim() || null;
    const detailedCategory = (row[6] ?? "").trim() || null;
    const rawAmount = (row[7] ?? "").trim();

    const normalizedStatus = status.toLowerCase();
    if (normalizedStatus === "pending") {
      if (!includePending) {
        skippedPendingCount += 1;
        continue;
      }
    } else if (
      normalizedStatus === "cancelled" ||
      normalizedStatus === "canceled" ||
      normalizedStatus === "failed" ||
      normalizedStatus === "declined" ||
      normalizedStatus === "reversed"
    ) {
      skippedOtherStatusCount += 1;
      continue;
    }

    if (!accountName) {
      throw new CsvParseError(`Row ${rowNumber}: Account Name is required.`);
    }

    const dateSource = rawAuthDate || rawPostedDate;
    const date = normalizeCsvDate(dateSource);
    if (!date) {
      throw new CsvParseError(
        `Row ${rowNumber}: invalid Authorized/Posted Date "${dateSource}".`,
      );
    }

    let postedDate: string | null = null;
    if (rawPostedDate.length > 0) {
      const normalizedPosted = normalizeCsvDate(rawPostedDate);
      if (!normalizedPosted) {
        throw new CsvParseError(
          `Row ${rowNumber}: invalid Posted Date "${rawPostedDate}".`,
        );
      }
      postedDate = normalizedPosted;
    }

    const amountCents = parseDollarsToCents(rawAmount);
    if (amountCents === null) {
      throw new CsvParseError(
        `Row ${rowNumber}: invalid Amount "${rawAmount}".`,
      );
    }

    parsed.push({
      date,
      postedDate,
      status,
      accountName,
      description,
      primaryCategory,
      detailedCategory,
      amountCents,
      rowNumber,
    });
  }

  return {
    transactions: parsed,
    skippedPendingCount,
    skippedOtherStatusCount,
  };
};
