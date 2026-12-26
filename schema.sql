CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  home TEXT,
  count_layovers INTEGER NOT NULL DEFAULT 0,
  miles INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS flights (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  journey_id TEXT,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS flights_user ON flights (user_id);
CREATE TABLE IF NOT EXISTS lookups (
  user_id TEXT NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (user_id, day)
);
CREATE TABLE IF NOT EXISTS passwords (
  email TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  salt TEXT NOT NULL,
  hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS wrong_passwords (
  email TEXT PRIMARY KEY,
  since INTEGER NOT NULL,
  count INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS visited (
  user_id TEXT PRIMARY KEY,
  codes TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS social (
  user_id TEXT PRIMARY KEY,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS friend_codes (
  user_id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  nickname TEXT
);
CREATE TABLE IF NOT EXISTS friendships (
  asker TEXT NOT NULL,
  asked TEXT NOT NULL,
  status TEXT NOT NULL,
  PRIMARY KEY (asker, asked)
);
