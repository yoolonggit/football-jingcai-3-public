import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import worker from '../dist/server/index.js';
import { openLocalDatabase } from '../scripts/local-db.mjs';

const headers = 'Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,FTR,AvgH,AvgD,AvgA,AvgCH,AvgCD,AvgCA';
const rows = [
  '01/07/2026,Alpha,Beta,2,0,H,1.6,3.8,4.5,1.7,3.7,4.4',
  '02/07/2026,Gamma,Delta,0,2,A,1.8,3.8,4.2,1.9,3.5,4.0',
  '03/07/2026,Omega,Zeta,1,1,D,1.9,3.8,4.2,2.0,3.5,4.0',
  '04/07/2026,Eta,Theta,1,0,H,1.9,3.8,4.2,2.0,3.5,4.0',
];
const csv = (league, indexes) => [headers, ...indexes.map(i => league + ',' + rows[i])].join('\n') + '\n';

test('old archive imports preserve all consumers and explicit switching can restore the original', async t => {
  const clock = Date.parse('2026-11-28T07:00:00Z');
  t.mock.method(Date, 'now', () => clock);
  const DB = await openLocalDatabase(':memory:');
  t.after(() => DB.close());
  async function request(path, body, type, status = 200) {
    const options = body === undefined ? {} : { method:'POST',headers:{'Content-Type':type},body };
    const result = await worker.fetch(new Request('http://localhost/api' + path, options), { DB });
    const data = await result.json();
    assert.equal(result.status,status,JSON.stringify(data));
    return data;
  }
  const upload = (indexes, league = 'D1') =>
    request('/odds/archive/import?league=' + league,csv(league,indexes),'text/csv');
  const activate = (archiveId, currentArchiveId, status) => request('/odds/archive/activate?league=D1',
    JSON.stringify({ archiveId,currentArchiveId }),'application/json',status);
  async function assertVersion(id, total, hits, through) {
    const [archive, form, baseline] = await Promise.all([
      request('/odds/archive?league=D1'),request('/sources/team-form?league=de.1'),
      request('/backtest/archive-market?league=D1'),
    ]);
    assert.deepEqual([archive.archiveId,form.coverage.archiveId,baseline.leagues[0].archiveId],[id,id,id]);
    assert.deepEqual([archive.total,archive.coverage.find(row => row.league === "D1").total,form.coverage.matches,baseline.totals.evaluated],
      [total,total,total,total]);
    assert.deepEqual([archive.resultThrough,form.coverage.resultThrough,baseline.leagues[0].resultThrough],
      [through,through,through]);
    assert.equal(baseline.totals.hits,hits);
  }

  const a = await upload([0,1,2]);
  await assertVersion(a.archiveId,3,1,'2026-07-03');
  const b = await upload([0]);
  assert.notEqual(b.submittedArchiveId,a.archiveId);
  assert.equal(b.versions.length,2);
  assert.equal(b.versions.find(row => row.id === b.submittedArchiveId).total,1);
  await assertVersion(a.archiveId,3,1,'2026-07-03');
  const duplicateA = await upload([0,1,2]);
  assert.deepEqual([duplicateA.submittedArchiveId,duplicateA.versions.length],[a.archiveId,2]);

  const sameCount = await upload([0,1,3]);
  assert.equal(sameCount.archiveId,a.archiveId,'equal coverage count cannot replace a different match');
  const england = await upload([0],'E0');
  await activate(england.archiveId,a.archiveId,409);
  await activate(b.submittedArchiveId,a.archiveId,200);
  await assertVersion(b.submittedArchiveId,1,1,'2026-07-01');
  assert.equal((await upload([0,1,2])).archiveId,b.submittedArchiveId,'duplicate import cannot switch a version');
  await activate(a.archiveId,a.archiveId,409);
  await activate(a.archiveId,b.submittedArchiveId,200);
  await assertVersion(a.archiveId,3,1,'2026-07-03');

  const extended = await upload([0,1,2,3]);
  assert.equal(extended.archiveId,extended.submittedArchiveId);
  await assertVersion(extended.archiveId,4,2,'2026-07-04');
});

test('migration keeps the previously displayed archive for every existing league and season', async t => {
  const directory = await mkdtemp(join(tmpdir(),'jingcai-archive-migration-'));
  t.after(() => rm(directory,{recursive:true,force:true}));
  const path = join(directory,'db.sqlite');
  const preUpgrade = new DatabaseSync(path);
  try {
    const journal = JSON.parse(await readFile(new URL('../drizzle/meta/_journal.json',import.meta.url),'utf8'));
    for (const {tag} of journal.entries.slice(0,12)) {
      preUpgrade.exec(await readFile(new URL('../drizzle/' + tag + '.sql',import.meta.url),'utf8'));
    }
    const insert = preUpgrade.prepare(`INSERT INTO football_data_archives
      (id,season,source_url,imported_at,method,digest,raw_csv,matches_json,league)
      VALUES (?,?,'https://example.test',1,'file-import',?,'fixture','[]',?)`);
    insert.run(1,2026,'d1-a','D1');
    insert.run(2,2026,'d1-b','D1');
    insert.run(3,2026,'e0-a','E0');
    insert.run(4,2025,'d1-prior','D1');
    preUpgrade.exec('PRAGMA user_version=12');
  } finally {
    preUpgrade.close();
  }
  const DB = await openLocalDatabase(path);
  try {
    const { results } = await DB.prepare('SELECT archive_id FROM football_data_archive_active ORDER BY archive_id').all();
    assert.deepEqual(results.map(row => row.archive_id),[2,3,4]);
  } finally {
    DB.close();
  }
});
