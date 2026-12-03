CREATE TABLE source_refresh (
  source TEXT PRIMARY KEY,
  attempted_at INTEGER NOT NULL,
  next_attempt_at INTEGER NOT NULL,
  failure_count INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL CHECK (state IN ('collecting', 'ready', 'partial', 'unavailable')),
  issues_json TEXT NOT NULL CHECK (json_valid(issues_json))
);
--> statement-breakpoint
CREATE TABLE source_snapshots (
  id INTEGER PRIMARY KEY,
  source TEXT NOT NULL REFERENCES source_refresh(source),
  dataset TEXT NOT NULL CHECK (dataset IN ('fixtures', 'standings')),
  endpoint TEXT NOT NULL,
  captured_at INTEGER NOT NULL,
  raw_json TEXT NOT NULL CHECK (json_valid(raw_json)),
  normalized_json TEXT NOT NULL CHECK (json_valid(normalized_json))
);
--> statement-breakpoint
CREATE INDEX source_snapshots_latest ON source_snapshots (source, dataset, id DESC);
