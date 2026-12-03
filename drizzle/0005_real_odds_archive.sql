CREATE TABLE football_data_archives (
  id INTEGER PRIMARY KEY,
  season INTEGER NOT NULL,
  source_url TEXT NOT NULL,
  imported_at INTEGER NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('source-download', 'file-import')),
  digest TEXT NOT NULL,
  raw_csv TEXT NOT NULL,
  matches_json TEXT NOT NULL CHECK (json_valid(matches_json)),
  UNIQUE (season, digest)
);
--> statement-breakpoint
CREATE INDEX football_data_archives_latest ON football_data_archives (season, id DESC);
