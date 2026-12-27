const HTML_ESCAPE_MAP: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);

const dateTimeDisplayFormatter = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

const dateOnlyDisplayFormatter = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "short",
  day: "2-digit",
});

const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export const parseDateOnlyLocal = (value: string): Date | null => {
  const match = DATE_ONLY_REGEX.exec(value.trim());
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
};

const currencyFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export const formatCurrencyCents = (cents: number): string =>
  currencyFormatter.format(cents / 100);

export const formatSignedCurrencyCents = (cents: number): string => {
  if (cents > 0) {
    return `+${formatCurrencyCents(cents)}`;
  }
  return formatCurrencyCents(cents);
};

export const formatDisplayDateTime = (value: string | null): string => {
  if (!value) {
    return "—";
  }
  const trimmed = value.trim();
  const dateOnly = parseDateOnlyLocal(trimmed);
  if (dateOnly) {
    return dateOnlyDisplayFormatter.format(dateOnly);
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return trimmed;
  }
  return dateTimeDisplayFormatter.format(parsed);
};

export const toDateTimeLocalValue = (input: Date | string): string => {
  const d = typeof input === "string" ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) {
    return "";
  }
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export const formatAgeDays = (
  isoTimestamp: string | null,
  now: Date = new Date(),
): string | null => {
  if (!isoTimestamp) return null;
  const dateOnly = parseDateOnlyLocal(isoTimestamp);
  const parsedMs = dateOnly ? dateOnly.getTime() : Date.parse(isoTimestamp);
  if (Number.isNaN(parsedMs)) return null;
  const diffMs = now.getTime() - parsedMs;
  if (diffMs < 0) return "in the future";
  const hours = Math.floor(diffMs / (60 * 60 * 1000));
  if (hours < 1) return "just now";
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(diffMs / (24 * 60 * 60 * 1000));
  return `${days}d ago`;
};
