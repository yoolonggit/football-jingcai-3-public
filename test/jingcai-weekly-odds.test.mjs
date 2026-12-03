import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../dist/server/index.js';
import { openLocalDatabase } from '../scripts/local-db.mjs';

test('date view collects public weekly quotes once and joins only the exact fixture', async t => {
  const now = Date.parse('2026-08-23T08:00:00Z');
  t.mock.timers.enable({apis:['Date'],now});
  const DB = await openLocalDatabase(':memory:');
  t.after(() => DB.close());
  const csv = [
    'Div,Date,Time,HomeTeam,AwayTeam,AvgH,AvgD,AvgA,AHh,AvgAHH,AvgAHA,Avg>2.5,Avg<2.5',
    'E0,23/08/2026,16:30,Arsenal,Man City,2.31,3.40,3.02,-0.25,1.9,1.95,1.8,2.0',
    'E0,23/08/2026,18:45,Chelsea,Fulham,1.4,3,7,-1,1.8,2.1,1.8,2.0',
    'E0,23/08/2026,19:10,Everton,Liverpool,5,4,1.7,0.25,3,1.5,1.8,2.0',
    'E0,23/08/2026,19:10,Everton FC,Liverpool FC,5,4,1.7,0.25,3,1.5,1.8,2.0',
    'E0,28/08/2026,16:30,Man City,Arsenal,2.31,3.40,3.02,0.25,1.9,1.95,1.8,2.0',
  ].join('\n');
  let downloads = 0;
  const env = {DB, async weeklyOddsOutbound(url,options) {
    downloads++;
    assert.equal(url,downloads === 3 ? 'https://www.football-data.co.uk/fixtures.csv' : 'https://football-data.co.uk/fixtures.csv');
    assert.deepEqual(options.headers,{Accept:'text/csv'});
    return downloads === 1 ? new Response(csv) : new Response(null,{status:503});
  }};
  const request = async (path, options) => {
    const response = await worker.fetch(new Request('http://localhost/api/' + path,options),env,{});
    const data = await response.json();
    assert.equal(response.status,200,JSON.stringify(data));
    return data;
  };
  const query = '?date=2026-08-23';
  await request('sources/jingcai-schedule/import' + query,{
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({matches:[
      {number:'周日001',league:'英超',home:'阿森纳',away:'曼城',kickoff:'2026-08-23T23:30:00+08:00'},
      {number:'周日002',league:'英超',home:'切尔西',away:'富勒姆',kickoff:'2026-08-24T02:00:00+08:00'},
      {number:'周日003',league:'英超',home:'埃弗顿',away:'利物浦',kickoff:'2026-08-24T02:10:00+08:00'},
    ]}),
  });
  const path = 'sources/jingcai-markets' + query;
  await Promise.all([request(path),request(path)]);
  const data = await request(path);
  assert.equal(downloads,1);
  assert.equal(data.weeklyFeed.capturedAt,now);
  assert.equal(data.weeklyFeed.nextAttemptAt,now + 96 * 60 * 60 * 1000);
  assert.equal(data.weeklyFeed.issue,null);
  assert.deepEqual(data.matches[0].weekly.map(quote => quote.market),['1x2','asian','totals']);
  assert.equal(data.matches[0].weekly[1].line,-0.25);
  assert.deepEqual(data.matches[0].plays,{});
  assert.deepEqual(data.matches[0].international,[]);
  assert.deepEqual(data.matches[1].weekly,[]);
  assert.deepEqual(data.matches[2].weekly,[]);

  t.mock.timers.tick(5 * 86_400_000);
  const nextQuery = '?date=2026-08-28';
  await request('sources/jingcai-schedule/import' + nextQuery,{
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({matches:[
      {number:'周五001',league:'英超',home:'曼城',away:'阿森纳',kickoff:'2026-08-28T23:30:00+08:00'},
    ]}),
  });
  const cached = await request('sources/jingcai-markets' + nextQuery);
  assert.equal(cached.weeklyFeed.capturedAt,now);
  assert.match(cached.weeklyFeed.issue,/503/);
  assert.equal(cached.matches[0].weekly[1].line,0.25);
  await request('sources/jingcai-markets' + nextQuery);
  assert.equal(downloads,3);
});
