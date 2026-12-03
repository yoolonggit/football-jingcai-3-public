ALTER TABLE football_data_archives ADD COLUMN league TEXT NOT NULL DEFAULT 'D1'
  CHECK (league IN ('D1', 'E0'));
--> statement-breakpoint
CREATE INDEX football_data_archives_league_latest ON football_data_archives (league, season, id DESC);
