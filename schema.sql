-- Global Leaderboard for isekai.meme (one best run per X user + full run history)
CREATE TABLE IF NOT EXISTS leaderboard (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  x_user_id TEXT NOT NULL,
  x_handle TEXT NOT NULL,
  x_display_name TEXT NOT NULL,
  x_avatar_url TEXT,
  score INTEGER NOT NULL,
  grade TEXT NOT NULL,
  outcome TEXT NOT NULL,
  stage_number INTEGER NOT NULL,
  stage_label TEXT NOT NULL,
  isekai_count INTEGER NOT NULL,
  top_speed_kmh INTEGER NOT NULL,
  drift_seconds REAL NOT NULL,
  time_elapsed_sec REAL NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_leaderboard_score ON leaderboard (score DESC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_leaderboard_user ON leaderboard (x_user_id, score DESC);

-- Cached per-user moots fetched from twitterapi.io (24h cache)
CREATE TABLE IF NOT EXISTS moot_cache (
  handle_lower TEXT PRIMARY KEY,
  moots_json TEXT NOT NULL,
  is_mutuals INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

-- Growing Community Moots Pool: seeded from @WagieWeeb and expanded every time a new user logs in!
CREATE TABLE IF NOT EXISTS moots_pool (
  handle_lower TEXT PRIMARY KEY,
  handle TEXT NOT NULL,
  display_name TEXT NOT NULL,
  avatar_url TEXT,
  accent_color TEXT NOT NULL,
  added_by TEXT NOT NULL,
  times_isekaid INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_moots_pool_updated ON moots_pool (updated_at DESC);

-- Short-lived OAuth 2.0 PKCE state storage for X login
CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY,
  code_verifier TEXT NOT NULL,
  return_to TEXT NOT NULL DEFAULT '/',
  created_at INTEGER NOT NULL
);
