CREATE TABLE football_data_archives_expanded (
  id INTEGER PRIMARY KEY,
  season INTEGER NOT NULL,
  source_url TEXT NOT NULL,
  imported_at INTEGER NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('source-download', 'file-import')),
  digest TEXT NOT NULL,
  raw_csv TEXT NOT NULL,
  matches_json TEXT NOT NULL CHECK (json_valid(matches_json)),
  league TEXT NOT NULL DEFAULT 'D1' CHECK (league IN ('D1', 'E0', 'SP1', 'I1', 'F1')),
  UNIQUE (season, digest)
);
--> statement-breakpoint
INSERT INTO football_data_archives_expanded
  (id, season, source_url, imported_at, method, digest, raw_csv, matches_json, league)
SELECT id, season, source_url, imported_at, method, digest, raw_csv, matches_json, league
FROM football_data_archives;
--> statement-breakpoint
DROP TABLE football_data_archives;
--> statement-breakpoint
ALTER TABLE football_data_archives_expanded RENAME TO football_data_archives;
--> statement-breakpoint
CREATE INDEX football_data_archives_latest ON football_data_archives (season, id DESC);
--> statement-breakpoint
CREATE INDEX football_data_archives_league_latest ON football_data_archives (league, season, id DESC);
