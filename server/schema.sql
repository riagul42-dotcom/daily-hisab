CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'family'
    CHECK (role IN ('superadmin', 'manager', 'employee', 'family')),
  account_type TEXT NOT NULL DEFAULT 'family'
    CHECK (account_type IN ('family', 'business')),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'inactive')),
  can_create_users BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS expenses (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL DEFAULT 'family'
    CHECK (scope IN ('family', 'business')),
  category TEXT NOT NULL DEFAULT 'অন্যান্য',
  item_name TEXT NOT NULL,
  quantity NUMERIC(12, 2) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit TEXT NOT NULL DEFAULT 'পিস',
  unit_price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  total NUMERIC(12, 2) NOT NULL CHECK (total >= 0),
  expense_date DATE NOT NULL,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses (expense_date);
CREATE INDEX IF NOT EXISTS idx_expenses_user ON expenses (user_id);
CREATE INDEX IF NOT EXISTS idx_expenses_scope ON expenses (scope);

CREATE TABLE IF NOT EXISTS incomes (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL DEFAULT 'family'
    CHECK (scope IN ('family', 'business')),
  category TEXT NOT NULL DEFAULT 'অন্যান্য',
  source TEXT NOT NULL,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
  income_date DATE NOT NULL,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_incomes_date ON incomes (income_date);
CREATE INDEX IF NOT EXISTS idx_incomes_user ON incomes (user_id);
CREATE INDEX IF NOT EXISTS idx_incomes_scope ON incomes (scope);

CREATE TABLE IF NOT EXISTS messages (
  id SERIAL PRIMARY KEY,
  sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages (sender_id, recipient_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_unread ON messages (recipient_id) WHERE read_at IS NULL;

CREATE TABLE IF NOT EXISTS group_messages (
  id SERIAL PRIMARY KEY,
  sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_group_messages_created ON group_messages (created_at);

CREATE TABLE IF NOT EXISTS group_reads (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  last_read_id INTEGER NOT NULL DEFAULT 0
);

ALTER TABLE messages ADD COLUMN IF NOT EXISTS photo_data TEXT;
ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS photo_data TEXT;

CREATE TABLE IF NOT EXISTS message_reactions (
  id SERIAL PRIMARY KEY,
  message_id INTEGER NOT NULL,
  is_group BOOLEAN NOT NULL DEFAULT false,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (message_id, is_group, user_id)
);

CREATE INDEX IF NOT EXISTS idx_reactions_message ON message_reactions (message_id, is_group);

CREATE TABLE IF NOT EXISTS meal_entries (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entry_date DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, entry_date)
);

CREATE INDEX IF NOT EXISTS idx_meal_entries_date ON meal_entries (entry_date);

CREATE TABLE IF NOT EXISTS meal_months (
  ym TEXT PRIMARY KEY,
  total_expense NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (total_expense >= 0),
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value NUMERIC(14, 2) NOT NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE VIEW expenses_detailed AS
SELECT
  e.id,
  e.user_id,
  u.name AS user_name,
  e.scope,
  e.category,
  e.item_name,
  e.quantity,
  e.unit,
  e.unit_price,
  e.total,
  e.expense_date,
  e.note,
  e.created_at,
  e.updated_at
FROM expenses e
JOIN users u ON u.id = e.user_id;
