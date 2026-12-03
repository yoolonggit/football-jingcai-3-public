CREATE TABLE football_data_archive_active (
  season INTEGER NOT NULL,
  league TEXT NOT NULL,
  archive_id INTEGER NOT NULL REFERENCES football_data_archives(id),
  PRIMARY KEY (season, league)
);
--> statement-breakpoint
INSERT INTO football_data_archive_active (season, league, archive_id)
SELECT season, league, MAX(id) FROM football_data_archives GROUP BY season, league;
--> statement-breakpoint
CREATE TRIGGER football_data_archive_activate_on_insert
AFTER INSERT ON football_data_archives
BEGIN
  INSERT INTO football_data_archive_active (season, league, archive_id)
  VALUES (NEW.season, NEW.league, NEW.id)
  ON CONFLICT (season, league) DO UPDATE SET archive_id = excluded.archive_id
  WHERE EXISTS (
    SELECT 1 FROM football_data_archives AS current
    WHERE current.id = football_data_archive_active.archive_id
      AND json_extract(NEW.matches_json, '$[0].date') >= json_extract(current.matches_json, '$[0].date')
      AND NOT EXISTS (
        SELECT json_extract(m.value, '$.date'), json_extract(m.value, '$.home'), json_extract(m.value, '$.away')
        FROM json_each(current.matches_json) AS m
        EXCEPT
        SELECT json_extract(m.value, '$.date'), json_extract(m.value, '$.home'), json_extract(m.value, '$.away')
        FROM json_each(NEW.matches_json) AS m
      )
  );
END;
