ALTER TABLE odds_events ADD COLUMN sport_key TEXT;
--> statement-breakpoint
UPDATE odds_events SET sport_key = 'soccer_germany_bundesliga' WHERE provider = 'the-odds-api';
--> statement-breakpoint
ALTER TABLE odds_collection_runs ADD COLUMN sport_key TEXT NOT NULL DEFAULT 'soccer_germany_bundesliga';
--> statement-breakpoint
CREATE INDEX odds_events_sport_kickoff ON odds_events (sport_key, kickoff_at DESC);
--> statement-breakpoint
CREATE INDEX odds_runs_sport_slot ON odds_collection_runs (sport_key, slot_at DESC);
