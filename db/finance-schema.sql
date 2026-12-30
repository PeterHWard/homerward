PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS institutions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  login_url TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS transactions (
  transaction_id INTEGER PRIMARY KEY AUTOINCREMENT,
  datasource TEXT NOT NULL DEFAULT 'manual-add',
  institution_id INTEGER REFERENCES institutions(id) ON DELETE SET NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  institution_id INTEGER REFERENCES institutions(id) ON DELETE RESTRICT,
  institution_name TEXT NOT NULL COLLATE NOCASE,
  last_four TEXT NOT NULL CHECK (length(last_four) = 4 AND last_four GLOB '[0-9][0-9][0-9][0-9]'),
  account_type TEXT NOT NULL CHECK (account_type IN ('checking', 'savings')),
  opening_balance_cents INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (institution_name, last_four)
);

CREATE INDEX IF NOT EXISTS idx_accounts_institution ON accounts (institution_name);

CREATE TABLE IF NOT EXISTS account_sync_status (
  account_type TEXT NOT NULL CHECK (account_type IN ('bank', 'credit_card')),
  account_id INTEGER NOT NULL,
  sync_timestamp TEXT NOT NULL,
  PRIMARY KEY (account_type, account_id)
);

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
  balance_cents INTEGER,
  description TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  expense_primary_category TEXT,
  transaction_type TEXT NOT NULL DEFAULT 'payment' CHECK (transaction_type IN ('credit', 'payment', 'self-transfer')),
  is_credit_card_payment INTEGER NOT NULL DEFAULT 0 CHECK (is_credit_card_payment IN (0, 1)),
  import_id TEXT REFERENCES transaction_imports(import_id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  CHECK (amount_cents <= 0 OR expense_primary_category IS NULL),
  CHECK (
    (amount_cents > 0 AND transaction_type IN ('credit', 'self-transfer')) OR
    (amount_cents <= 0 AND transaction_type IN ('payment', 'self-transfer'))
  )
);

CREATE TABLE IF NOT EXISTS self_transfers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_transaction_id INTEGER NOT NULL REFERENCES transactions(transaction_id) ON DELETE CASCADE,
  to_transaction_id INTEGER NOT NULL REFERENCES transactions(transaction_id) ON DELETE CASCADE,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE (from_transaction_id, to_transaction_id),
  CHECK (from_transaction_id != to_transaction_id)
);

CREATE TABLE IF NOT EXISTS adjustment_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  transaction_id INTEGER NOT NULL UNIQUE REFERENCES transactions(transaction_id) ON DELETE CASCADE,
  account_type TEXT NOT NULL CHECK (account_type IN ('bank', 'credit_card')),
  account_id INTEGER NOT NULL,
  occurred_at TEXT NOT NULL,
  is_initial INTEGER NOT NULL DEFAULT 0 CHECK (is_initial IN (0, 1)),
  description TEXT NOT NULL DEFAULT '',
  amount_cents INTEGER NOT NULL,
  balance_cents INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_adjustment_transactions_account_occurred
  ON adjustment_transactions (account_type, account_id, occurred_at DESC, id DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_adjustment_transactions_initial
  ON adjustment_transactions (account_type, account_id)
  WHERE is_initial = 1;

CREATE TABLE IF NOT EXISTS saved_projections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  horizon_years INTEGER NOT NULL DEFAULT 1 CHECK (horizon_years IN (1, 5, 10)),
  lookback_months INTEGER NOT NULL DEFAULT 12,
  inflation_percent REAL NOT NULL DEFAULT 3.0,
  quarterly_expense_cents INTEGER NOT NULL DEFAULT 0,
  income_sources_json TEXT NOT NULL DEFAULT '[]',
  one_offs_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_saved_projections_user
  ON saved_projections (user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_self_transfers_from ON self_transfers (from_transaction_id);
CREATE INDEX IF NOT EXISTS idx_self_transfers_to ON self_transfers (to_transaction_id);

CREATE INDEX IF NOT EXISTS idx_bank_transactions_account_occurred
  ON bank_transactions (account_id, occurred_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_bank_transactions_import_id
  ON bank_transactions (import_id);

CREATE TABLE IF NOT EXISTS csv_import_staging (
  staging_id TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  filename TEXT NOT NULL DEFAULT '',
  seed_opening_balance INTEGER NOT NULL DEFAULT 1 CHECK (seed_opening_balance IN (0, 1)),
  is_current INTEGER NOT NULL DEFAULT 1 CHECK (is_current IN (0, 1)),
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
  transaction_type TEXT NOT NULL DEFAULT 'payment' CHECK (transaction_type IN ('credit', 'payment', 'self-transfer')),
  current_balance_cents INTEGER,
  is_suspected_duplicate INTEGER NOT NULL DEFAULT 0 CHECK (is_suspected_duplicate IN (0, 1)),
  is_suspected_self_transfer INTEGER NOT NULL DEFAULT 0 CHECK (is_suspected_self_transfer IN (0, 1)),
  linked_transaction_id INTEGER REFERENCES transactions(transaction_id) ON DELETE SET NULL,
  decision TEXT NOT NULL CHECK (decision IN ('pending', 'keep', 'drop'))
);

CREATE INDEX IF NOT EXISTS idx_csv_import_staging_rows_staging
  ON csv_import_staging_rows (staging_id, row_order ASC);

CREATE TABLE IF NOT EXISTS credit_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  institution_id INTEGER REFERENCES institutions(id) ON DELETE RESTRICT,
  issuer TEXT NOT NULL COLLATE NOCASE,
  last_four_digits TEXT NOT NULL CHECK (length(last_four_digits) = 4 AND last_four_digits GLOB '[0-9][0-9][0-9][0-9]'),
  opening_balance_cents INTEGER NOT NULL DEFAULT 0,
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
  balance_cents INTEGER,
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
  is_current INTEGER NOT NULL DEFAULT 1 CHECK (is_current IN (0, 1)),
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
  is_suspected_self_transfer INTEGER NOT NULL DEFAULT 0 CHECK (is_suspected_self_transfer IN (0, 1)),
  linked_transaction_id INTEGER REFERENCES transactions(transaction_id) ON DELETE SET NULL,
  decision TEXT NOT NULL CHECK (decision IN ('pending', 'keep', 'drop'))
);

CREATE INDEX IF NOT EXISTS idx_credit_card_csv_staging_rows_staging
  ON credit_card_csv_staging_rows (staging_id, row_order ASC);

CREATE TABLE IF NOT EXISTS relay_account_mappings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 0,
  csv_account_name TEXT NOT NULL COLLATE NOCASE,
  target_type TEXT NOT NULL CHECK (target_type IN ('bank', 'credit_card')),
  target_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, csv_account_name)
);

CREATE INDEX IF NOT EXISTS idx_relay_account_mappings_user
  ON relay_account_mappings (user_id);

CREATE TABLE IF NOT EXISTS relay_csv_staging (
  staging_id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL DEFAULT 0,
  filename TEXT NOT NULL DEFAULT '',
  skipped_pending_count INTEGER NOT NULL DEFAULT 0,
  skipped_other_status_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS relay_csv_staging_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staging_id TEXT NOT NULL REFERENCES relay_csv_staging(staging_id) ON DELETE CASCADE,
  csv_account_name TEXT NOT NULL,
  extracted_last_four TEXT,
  resolution_status TEXT NOT NULL CHECK (resolution_status IN ('mapped', 'auto_mapped', 'ambiguous', 'unmapped', 'skipped')),
  target_type TEXT CHECK (target_type IN ('bank', 'credit_card')),
  target_id INTEGER,
  reported_balance_cents INTEGER,
  UNIQUE (staging_id, csv_account_name)
);

CREATE TABLE IF NOT EXISTS relay_csv_staging_rows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staging_id TEXT NOT NULL REFERENCES relay_csv_staging(staging_id) ON DELETE CASCADE,
  row_order INTEGER NOT NULL,
  csv_row_number INTEGER NOT NULL,
  csv_account_name TEXT NOT NULL,
  date TEXT NOT NULL,
  posted_date TEXT,
  status TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  primary_category TEXT,
  detailed_category TEXT,
  amount_cents INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_relay_csv_staging_rows_staging
  ON relay_csv_staging_rows (staging_id, row_order ASC);

CREATE TABLE IF NOT EXISTS self_transfer_link_staging (
  staging_id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS self_transfer_link_staging_rows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staging_id TEXT NOT NULL REFERENCES self_transfer_link_staging(staging_id) ON DELETE CASCADE,
  from_transaction_id INTEGER NOT NULL REFERENCES transactions(transaction_id) ON DELETE CASCADE,
  to_transaction_id INTEGER NOT NULL REFERENCES transactions(transaction_id) ON DELETE CASCADE,
  description TEXT NOT NULL DEFAULT '',
  date_diff_days INTEGER NOT NULL DEFAULT 0,
  vetoed INTEGER NOT NULL DEFAULT 0 CHECK (vetoed IN (0, 1)),
  UNIQUE (staging_id, from_transaction_id, to_transaction_id)
);

CREATE INDEX IF NOT EXISTS idx_self_transfer_link_staging_rows_staging
  ON self_transfer_link_staging_rows (staging_id, id ASC);
