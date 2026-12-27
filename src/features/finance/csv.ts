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
