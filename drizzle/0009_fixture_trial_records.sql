CREATE TABLE fixture_trial_records (
  id TEXT PRIMARY KEY NOT NULL,
  league_key TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  completed_at INTEGER NOT NULL CHECK (completed_at >= started_at),
  source_method TEXT NOT NULL,
  outcome_json TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX fixture_trial_records_recent ON fixture_trial_records (completed_at DESC, id DESC);
