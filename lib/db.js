// Database access. One Postgres connection pool per lambda instance.
import postgres from 'postgres';

let client = null;

export function db() {
  if (client) return client;
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  client = postgres(url, {
    max: 3,
    prepare: false,
    idle_timeout: 20,
    ssl: /localhost|127\.0\.0\.1/.test(url) ? false : 'require',
    onnotice: () => {},
  });
  return client;
}

export async function q(text, params = []) {
  return db().unsafe(text, params);
}

export async function one(text, params = []) {
  const rows = await q(text, params);
  return rows[0] || null;
}

let migrated = false;
export async function ensureSchema() {
  if (migrated) return;
  await q(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGSERIAL PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
      expires_at TIMESTAMPTZ NOT NULL
    );
    CREATE TABLE IF NOT EXISTS children (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      age INT,
      avatar TEXT NOT NULL DEFAULT '🐣',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      child_id BIGINT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      note TEXT,
      points INT NOT NULL DEFAULT 10,
      freq TEXT NOT NULL DEFAULT 'daily',
      active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS completions (
      id BIGSERIAL PRIMARY KEY,
      task_id BIGINT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      child_id BIGINT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
      period_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      points INT NOT NULL DEFAULT 0,
      submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      decided_at TIMESTAMPTZ,
      UNIQUE (task_id, period_key)
    );
    CREATE TABLE IF NOT EXISTS rewards (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      cost INT NOT NULL DEFAULT 50,
      active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS redemptions (
      id BIGSERIAL PRIMARY KEY,
      reward_id BIGINT NOT NULL REFERENCES rewards(id) ON DELETE CASCADE,
      child_id BIGINT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
      cost INT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      decided_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS completions_child ON completions(child_id, submitted_at DESC);
    CREATE INDEX IF NOT EXISTS tasks_child ON tasks(child_id, active);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS premium BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS premium_since TIMESTAMPTZ;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS premium_until TIMESTAMPTZ;
    CREATE TABLE IF NOT EXISTS plus_requests (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      amount INT NOT NULL DEFAULT 0,
      reference TEXT,
      receipt TEXT,
      note TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      duration TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      decided_at TIMESTAMPTZ
    );
    ALTER TABLE plus_requests ADD COLUMN IF NOT EXISTS sender_name TEXT;
    ALTER TABLE plus_requests ADD COLUMN IF NOT EXISTS sender_phone TEXT;
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS plus_requests_status ON plus_requests(status, created_at DESC);
    INSERT INTO app_settings (key, value) VALUES ('plus_price', '1000') ON CONFLICT (key) DO NOTHING;
    INSERT INTO app_settings (key, value) VALUES ('plus_pay_url', 'https://ipn.eg/S/fatmakarora/instapay/5A5pHJ') ON CONFLICT (key) DO NOTHING;
  `);
    await q(`
    ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub_key ON users (google_sub) WHERE google_sub IS NOT NULL;
  `);

  migrated = true;
}
