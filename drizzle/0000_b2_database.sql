CREATE TABLE competitions (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
);
--> statement-breakpoint
CREATE TABLE teams (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
);
--> statement-breakpoint
CREATE TABLE matches (
  id INTEGER PRIMARY KEY,
  fixture_date TEXT NOT NULL,
  demo_day INTEGER NOT NULL CHECK (demo_day IN (0, 1)),
  slot INTEGER NOT NULL CHECK (slot > 0),
  number TEXT NOT NULL,
  kickoff TEXT NOT NULL,
  competition_id INTEGER NOT NULL REFERENCES competitions(id),
  home_team_id INTEGER NOT NULL REFERENCES teams(id),
  away_team_id INTEGER NOT NULL REFERENCES teams(id),
  CHECK (home_team_id <> away_team_id),
  UNIQUE (fixture_date, demo_day, slot)
);
--> statement-breakpoint
CREATE TABLE strategy_versions (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE prediction_tasks (
  id TEXT PRIMARY KEY,
  fixture_date TEXT NOT NULL,
  strategy_id TEXT NOT NULL REFERENCES strategy_versions(id),
  scenario TEXT NOT NULL CHECK (scenario IN ('success', 'failure')),
  created_at INTEGER NOT NULL,
  ready_at INTEGER NOT NULL,
  cancelled_at INTEGER,
  CHECK (ready_at >= created_at)
);
--> statement-breakpoint
CREATE INDEX prediction_tasks_history ON prediction_tasks (scenario, cancelled_at, created_at DESC, id DESC);
--> statement-breakpoint
CREATE TABLE prediction_results (
  task_id TEXT NOT NULL REFERENCES prediction_tasks(id),
  match_id INTEGER NOT NULL REFERENCES matches(id),
  position INTEGER NOT NULL,
  sample_json TEXT NOT NULL CHECK (json_valid(sample_json)),
  PRIMARY KEY (task_id, match_id),
  UNIQUE (task_id, position)
);
--> statement-breakpoint
CREATE TABLE odds_snapshots (
  id INTEGER PRIMARY KEY,
  match_id INTEGER NOT NULL REFERENCES matches(id),
  source TEXT NOT NULL,
  market TEXT NOT NULL,
  captured_at INTEGER NOT NULL,
  data_json TEXT NOT NULL CHECK (json_valid(data_json)),
  UNIQUE (match_id, source, market, captured_at)
);
--> statement-breakpoint
CREATE TABLE team_statistics (
  id INTEGER PRIMARY KEY,
  team_id INTEGER NOT NULL REFERENCES teams(id),
  source TEXT NOT NULL,
  captured_at INTEGER NOT NULL,
  data_json TEXT NOT NULL CHECK (json_valid(data_json)),
  UNIQUE (team_id, source, captured_at)
);
--> statement-breakpoint
CREATE TABLE actual_scores (
  match_id INTEGER PRIMARY KEY REFERENCES matches(id),
  home_goals INTEGER NOT NULL CHECK (home_goals >= 0),
  away_goals INTEGER NOT NULL CHECK (away_goals >= 0),
  source TEXT NOT NULL,
  recorded_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE backtest_records (
  task_id TEXT NOT NULL,
  match_id INTEGER NOT NULL REFERENCES actual_scores(match_id),
  evaluated_at INTEGER NOT NULL,
  metrics_json TEXT NOT NULL CHECK (json_valid(metrics_json)),
  PRIMARY KEY (task_id, match_id),
  FOREIGN KEY (task_id, match_id) REFERENCES prediction_results(task_id, match_id)
);
