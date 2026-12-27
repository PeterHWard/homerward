PRAGMA foreign_keys = ON;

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

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  occurred_at TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  import_id TEXT REFERENCES transaction_imports(import_id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_transactions_account_occurred
  ON transactions (account_id, occurred_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_transactions_import_id
  ON transactions (import_id);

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
  current_balance_cents INTEGER,
  is_suspected_duplicate INTEGER NOT NULL DEFAULT 0 CHECK (is_suspected_duplicate IN (0, 1)),
  decision TEXT NOT NULL CHECK (decision IN ('pending', 'keep', 'drop'))
);

CREATE INDEX IF NOT EXISTS idx_csv_import_staging_rows_staging
  ON csv_import_staging_rows (staging_id, row_order ASC);
