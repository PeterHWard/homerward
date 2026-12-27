PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS transactions (
  transaction_id INTEGER PRIMARY KEY AUTOINCREMENT
);

CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  institution_name TEXT NOT NULL COLLATE NOCASE,
  last_four TEXT NOT NULL CHECK (length(last_four) = 4 AND last_four GLOB '[0-9][0-9][0-9][0-9]'),
  account_type TEXT NOT NULL CHECK (account_type IN ('checking', 'savings')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (institution_name, last_four)
);

CREATE INDEX IF NOT EXISTS idx_accounts_institution ON accounts (institution_name);

CREATE TABLE IF NOT EXISTS transaction_imports (
  import_id TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  filename TEXT NOT NULL DEFAULT '',
  imported_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_transaction_imports_account_time
  ON transaction_imports (account_id, imported_at DESC);

CREATE TABLE IF NOT EXISTS bank_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  transaction_id INTEGER NOT NULL UNIQUE REFERENCES transactions(transaction_id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  occurred_at TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  expense_primary_category TEXT,
  is_credit_card_payment INTEGER NOT NULL DEFAULT 0 CHECK (is_credit_card_payment IN (0, 1)),
  import_id TEXT REFERENCES transaction_imports(import_id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  CHECK (amount_cents <= 0 OR expense_primary_category IS NULL)
);

CREATE INDEX IF NOT EXISTS idx_bank_transactions_account_occurred
  ON bank_transactions (account_id, occurred_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_bank_transactions_import_id
  ON bank_transactions (import_id);

CREATE TABLE IF NOT EXISTS csv_import_staging (
  staging_id TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  filename TEXT NOT NULL DEFAULT '',
  seed_opening_balance INTEGER NOT NULL DEFAULT 1 CHECK (seed_opening_balance IN (0, 1)),
  skipped_pending_count INTEGER NOT NULL DEFAULT 0,
  skipped_other_status_count INTEGER NOT NULL DEFAULT 0,
  expected_balance_cents INTEGER,
  expected_balance_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS csv_import_staging_rows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staging_id TEXT NOT NULL REFERENCES csv_import_staging(staging_id) ON DELETE CASCADE,
  row_order INTEGER NOT NULL,
  csv_row_number INTEGER NOT NULL,
  occurred_at TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  expense_primary_category TEXT,
  current_balance_cents INTEGER,
  is_suspected_duplicate INTEGER NOT NULL DEFAULT 0 CHECK (is_suspected_duplicate IN (0, 1)),
  decision TEXT NOT NULL CHECK (decision IN ('pending', 'keep', 'drop'))
);

CREATE INDEX IF NOT EXISTS idx_csv_import_staging_rows_staging
  ON csv_import_staging_rows (staging_id, row_order ASC);

CREATE TABLE IF NOT EXISTS credit_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  issuer TEXT NOT NULL COLLATE NOCASE,
  last_four_digits TEXT NOT NULL CHECK (length(last_four_digits) = 4 AND last_four_digits GLOB '[0-9][0-9][0-9][0-9]'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (issuer, last_four_digits)
);

CREATE INDEX IF NOT EXISTS idx_credit_cards_issuer ON credit_cards (issuer);

CREATE TABLE IF NOT EXISTS credit_card_imports (
  import_id TEXT PRIMARY KEY,
  credit_card_id INTEGER NOT NULL REFERENCES credit_cards(id) ON DELETE CASCADE,
  filename TEXT NOT NULL DEFAULT '',
  imported_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_credit_card_imports_card_time
  ON credit_card_imports (credit_card_id, imported_at DESC);

CREATE TABLE IF NOT EXISTS credit_card_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  credit_card_id INTEGER NOT NULL REFERENCES credit_cards(id) ON DELETE CASCADE,
  transaction_id INTEGER NOT NULL UNIQUE REFERENCES transactions(transaction_id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL,
  expense_primary_category TEXT,
  description TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL,
  posted_date TEXT,
  import_id TEXT REFERENCES credit_card_imports(import_id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  CHECK (amount_cents > 0 OR expense_primary_category IS NULL)
);

CREATE INDEX IF NOT EXISTS idx_credit_card_transactions_card_date
  ON credit_card_transactions (credit_card_id, date DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_credit_card_transactions_import_id
  ON credit_card_transactions (import_id);

CREATE TABLE IF NOT EXISTS credit_card_csv_staging (
  staging_id TEXT PRIMARY KEY,
  credit_card_id INTEGER NOT NULL REFERENCES credit_cards(id) ON DELETE CASCADE,
  filename TEXT NOT NULL DEFAULT '',
  expected_balance_cents INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS credit_card_csv_staging_rows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staging_id TEXT NOT NULL REFERENCES credit_card_csv_staging(staging_id) ON DELETE CASCADE,
  row_order INTEGER NOT NULL,
  csv_row_number INTEGER NOT NULL,
  date TEXT NOT NULL,
  posted_date TEXT,
  card_no TEXT NOT NULL DEFAULT '',
  amount_cents INTEGER NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  expense_primary_category TEXT,
  is_suspected_duplicate INTEGER NOT NULL DEFAULT 0 CHECK (is_suspected_duplicate IN (0, 1)),
  decision TEXT NOT NULL CHECK (decision IN ('pending', 'keep', 'drop'))
);

CREATE INDEX IF NOT EXISTS idx_credit_card_csv_staging_rows_staging
  ON credit_card_csv_staging_rows (staging_id, row_order ASC);
