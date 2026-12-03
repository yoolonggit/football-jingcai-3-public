import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../dist/server/index.js';
import { openLocalDatabase } from '../scripts/local-db.mjs';

test('odds collection closes stale runs while a recent run from the previous slot can finish', async t => {
  const slotMs = 15 * 60_000;
  const slot = Date.parse('2026-11-29T12:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: slot + 1_000 });
  const DB = await openLocalDatabase(':memory:');
  t.after(() => DB.close());
  const stale = slot - 2 * slotMs;
  const recent = slot - slotMs;
  const sport = 'soccer_germany_bundesliga';
  for (const [slotAt, startedAt] of [[stale, stale], [recent, slot - 1_000]]) {
    await DB.prepare(`INSERT INTO odds_collection_runs (slot_at, started_at, status, sport_key)
      VALUES (?, ?, 'running', ?)`).bind(slotAt, startedAt, sport).run();
  }
  const response = await worker.fetch(new Request('http://localhost/api/odds/collect', { method: 'POST' }), {
    DB, ODDS_API_KEY: 'test-odds-key', oddsOutbound: async () => Response.json([]),
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, 'empty');

  const record = slotAt => DB.prepare('SELECT status, finished_at, error FROM odds_collection_runs WHERE slot_at=?')
    .bind(slotAt).first();
  assert.deepEqual({ ...await record(stale) }, {
    status: 'failed', finished_at: slot + 1_000, error: '采集未收尾：运行实例中断或超时。',
  });
  assert.equal((await record(recent)).status, 'running');
  assert.equal((await record(slot)).status, 'empty');
});
