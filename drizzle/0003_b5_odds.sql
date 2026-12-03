CREATE TABLE odds_events (
  event_key TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('replay', 'the-odds-api')),
  home TEXT NOT NULL,
  away TEXT NOT NULL,
  kickoff_at INTEGER NOT NULL,
  cutoff_at INTEGER NOT NULL CHECK (cutoff_at <= kickoff_at)
);
--> statement-breakpoint
CREATE TABLE odds_observations (
  id INTEGER PRIMARY KEY,
  event_key TEXT NOT NULL REFERENCES odds_events(event_key),
  bookmaker TEXT NOT NULL,
  market TEXT NOT NULL CHECK (market IN ('international_1x2', 'international_asian_handicap', 'jingcai_1x2', 'jingcai_handicap_1x2')),
  captured_at INTEGER NOT NULL,
  kickoff_at INTEGER NOT NULL CHECK (captured_at < kickoff_at),
  provider_updated_at INTEGER NOT NULL CHECK (provider_updated_at <= captured_at),
  stored_at INTEGER NOT NULL,
  prices_json TEXT NOT NULL CHECK (json_valid(prices_json)),
  UNIQUE (event_key, bookmaker, market, captured_at)
);
--> statement-breakpoint
CREATE TABLE odds_collection_runs (
  slot_at INTEGER PRIMARY KEY,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  status TEXT NOT NULL CHECK (status IN ('running', 'saved', 'empty', 'failed')),
  saved INTEGER NOT NULL DEFAULT 0,
  error TEXT
);
