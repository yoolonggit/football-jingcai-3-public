ALTER TABLE prediction_tasks ADD COLUMN state TEXT CHECK (state IN ('queued', 'running', 'succeeded', 'failed', 'cancelled', 'timed_out'));
--> statement-breakpoint
ALTER TABLE prediction_tasks ADD COLUMN run_mode TEXT CHECK (run_mode IN ('success', 'failure', 'timeout'));
--> statement-breakpoint
ALTER TABLE prediction_tasks ADD COLUMN started_at INTEGER;
--> statement-breakpoint
ALTER TABLE prediction_tasks ADD COLUMN completed_at INTEGER;
--> statement-breakpoint
ALTER TABLE prediction_tasks ADD COLUMN deadline_at INTEGER;
--> statement-breakpoint
ALTER TABLE prediction_tasks ADD COLUMN error_code TEXT;
--> statement-breakpoint
ALTER TABLE prediction_tasks ADD COLUMN error_message TEXT;
--> statement-breakpoint
ALTER TABLE prediction_tasks ADD COLUMN retry_of TEXT REFERENCES prediction_tasks(id);
--> statement-breakpoint
ALTER TABLE prediction_tasks ADD COLUMN attempt INTEGER NOT NULL DEFAULT 1 CHECK (attempt BETWEEN 1 AND 3);
--> statement-breakpoint
CREATE UNIQUE INDEX prediction_tasks_one_retry ON prediction_tasks (retry_of);
--> statement-breakpoint
CREATE TABLE prediction_task_matches (
  task_id TEXT NOT NULL REFERENCES prediction_tasks(id),
  match_id INTEGER NOT NULL REFERENCES matches(id),
  position INTEGER NOT NULL CHECK (position >= 0),
  PRIMARY KEY (task_id, match_id),
  UNIQUE (task_id, position)
);
