CREATE TABLE fixture_report_snapshots (
  id INTEGER PRIMARY KEY,
  fixture_key TEXT NOT NULL,
  captured_at INTEGER NOT NULL,
  reports_json TEXT NOT NULL CHECK (json_valid(reports_json))
);
--> statement-breakpoint
CREATE INDEX fixture_reports_latest ON fixture_report_snapshots (fixture_key, id DESC);
