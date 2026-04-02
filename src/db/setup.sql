-- ════════════════════════════════════════════
-- BachaoBot v2 — Multi-user Schema
-- ════════════════════════════════════════════

DO $$ BEGIN CREATE TYPE category_l1 AS ENUM ('essential', 'discretionary', 'investment', 'debt'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE expense_source AS ENUM ('manual', 'voice', 'sms', 'sms_auto', 'receipt', 'photo'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE user_status AS ENUM ('onboarding', 'active', 'paused'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── Users ──
CREATE TABLE IF NOT EXISTS users (
    id              SERIAL PRIMARY KEY,
    phone           VARCHAR(30) NOT NULL UNIQUE,
    name            VARCHAR(100),
    monthly_income  DECIMAL(12, 2) DEFAULT 50000,
    daily_budget    DECIMAL(12, 2),
    city            VARCHAR(60),
    status          user_status DEFAULT 'onboarding',
    timezone        VARCHAR(40) DEFAULT 'Asia/Kolkata',
    joined_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_active     TIMESTAMPTZ DEFAULT NOW()
);

-- ── Expenses ──
CREATE TABLE IF NOT EXISTS expenses (
    id              SERIAL PRIMARY KEY,
    user_id         INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount          DECIMAL(12, 2) NOT NULL,
    description     VARCHAR(300),
    merchant        VARCHAR(150),
    cat_l1          category_l1 NOT NULL DEFAULT 'discretionary',
    cat_l2          VARCHAR(80),
    necessity_score REAL DEFAULT 0.5,
    source          expense_source DEFAULT 'manual',
    raw_message     TEXT,
    receipt_text    TEXT,
    spent_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── Budget Config ──
CREATE TABLE IF NOT EXISTS budget_config (
    id              SERIAL PRIMARY KEY,
    user_id         INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    month           DATE NOT NULL,
    monthly_income  DECIMAL(12, 2),
    fixed_expenses  DECIMAL(12, 2) DEFAULT 0,
    savings_target  DECIMAL(12, 2) DEFAULT 0,
    daily_budget    DECIMAL(12, 2),
    category_limits JSONB DEFAULT '{}',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(user_id, month)
);

-- ── AI Insights ──
CREATE TABLE IF NOT EXISTS insights (
    id              SERIAL PRIMARY KEY,
    user_id         INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    insight_type    VARCHAR(50) NOT NULL,
    title           VARCHAR(300),
    body            TEXT,
    savings_amount  DECIMAL(12, 2),
    acted_on        BOOLEAN DEFAULT false,
    generated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── Merchant Memory (shared across all users) ──
CREATE TABLE IF NOT EXISTS merchant_memory (
    id              SERIAL PRIMARY KEY,
    keyword         VARCHAR(150) NOT NULL UNIQUE,
    default_cat_l1  category_l1,
    default_cat_l2  VARCHAR(80),
    default_score   REAL,
    times_seen      INT DEFAULT 1,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── Indexes ──
CREATE INDEX IF NOT EXISTS idx_expenses_user_spent ON expenses(user_id, spent_at DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_user_cat ON expenses(user_id, cat_l1);
CREATE INDEX IF NOT EXISTS idx_budget_user_month ON budget_config(user_id, month);
CREATE INDEX IF NOT EXISTS idx_insights_user ON insights(user_id, generated_at DESC);
CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone);

-- ── Seed: Merchant mappings ──
INSERT INTO merchant_memory (keyword, default_cat_l1, default_cat_l2, default_score) VALUES
    ('swiggy','discretionary','food-delivery',0.25),('zomato','discretionary','food-delivery',0.25),
    ('rapido','discretionary','transport-ride',0.5),('ola','discretionary','transport-ride',0.5),
    ('uber','discretionary','transport-ride',0.5),('amazon','discretionary','shopping-online',0.4),
    ('flipkart','discretionary','shopping-online',0.4),('bigbasket','essential','groceries',0.9),
    ('zepto','essential','groceries',0.85),('blinkit','essential','groceries',0.85),
    ('dmart','essential','groceries',0.95),('apollo','essential','medical-pharmacy',0.95),
    ('medplus','essential','medical-pharmacy',0.95),('1mg','essential','medical-pharmacy',0.9),
    ('netflix','discretionary','subscriptions-ott',0.2),('hotstar','discretionary','subscriptions-ott',0.2),
    ('spotify','discretionary','subscriptions-ott',0.2),('jio','essential','telecom',0.85),
    ('airtel','essential','telecom',0.85),('shell','essential','transport-fuel',0.8),
    ('chai','discretionary','food-snacks',0.15),('cigarette','discretionary','habits-tobacco',0.05),
    ('beer','discretionary','habits-alcohol',0.1),('gym','discretionary','health-fitness',0.7),
    ('rent','essential','housing-rent',1.0),('electricity','essential','utilities-power',1.0),
    ('internet','essential','utilities-internet',0.8),('petrol','essential','transport-fuel',0.8),
    ('metro','essential','transport-public',0.85),('auto','discretionary','transport-ride',0.6),
    ('coffee','discretionary','food-snacks',0.15),('starbucks','discretionary','food-snacks',0.1),
    ('dominos','discretionary','food-delivery',0.2),('mcdonalds','discretionary','food-delivery',0.2)
ON CONFLICT (keyword) DO NOTHING;
