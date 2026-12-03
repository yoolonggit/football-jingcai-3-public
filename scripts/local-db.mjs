import { readFile, mkdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

export async function openLocalDatabase(path = '.local-db/demo.sqlite') {
  if (path !== ':memory:') await mkdir('.local-db', { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const directory = new URL('../drizzle/', import.meta.url);
  const journal = JSON.parse(await readFile(new URL('meta/_journal.json', directory), 'utf8'));
  const migrations = await Promise.all(journal.entries.map(({tag}) =>
    readFile(new URL(tag + '.sql', directory), 'utf8')));
  db.exec('BEGIN IMMEDIATE');
  try {
    const { user_version: version } = db.prepare('PRAGMA user_version').get();
    for (const migration of migrations.slice(version)) db.exec(migration);
    db.exec('PRAGMA user_version = ' + migrations.length);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    db.close();
    throw error;
  }

  function prepare(sql, args = []) {
    const statement = db.prepare(sql);
    const run = () => ({ meta: { changes: statement.run(...args).changes } });
    return {
      bind: (...values) => prepare(sql, values),
      first: async () => statement.get(...args) ?? null,
      all: async () => ({ results: statement.all(...args) }),
      run,
    };
  }

  return {
    prepare,
    async batch(statements) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map(statement => statement.run());
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close: () => db.close(),
  };
}
