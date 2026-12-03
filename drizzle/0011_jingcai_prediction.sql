CREATE TABLE jingcai_sale_schedules (
  sale_date TEXT PRIMARY KEY NOT NULL,
  captured_at INTEGER NOT NULL,
  matches_json TEXT NOT NULL CHECK (json_valid(matches_json)),
  method TEXT NOT NULL CHECK (method IN ('source','verified-import'))
);
--> statement-breakpoint
CREATE TABLE jingcai_prediction_tasks (
  id TEXT PRIMARY KEY NOT NULL,
  sale_date TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  deadline_at INTEGER NOT NULL,
  completed_at INTEGER,
  state TEXT NOT NULL CHECK (state IN ('queued','collecting','running','succeeded','failed','timed_out','cancelled')),
  done INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL,
  error_message TEXT,
  result_json TEXT CHECK (result_json IS NULL OR json_valid(result_json))
);
--> statement-breakpoint
CREATE INDEX jingcai_prediction_recent ON jingcai_prediction_tasks (state, created_at DESC);
