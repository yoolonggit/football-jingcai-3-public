ALTER TABLE prediction_tasks ADD COLUMN provider_id TEXT;
--> statement-breakpoint
ALTER TABLE prediction_tasks ADD COLUMN model_id TEXT;
--> statement-breakpoint
ALTER TABLE prediction_tasks ADD COLUMN provider_scenario TEXT
  CHECK (provider_scenario IN ('success', 'failure', 'timeout', 'invalid'));
