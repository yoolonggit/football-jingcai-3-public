import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../dist/server/index.js';
import { openLocalDatabase } from '../scripts/local-db.mjs';

const imports = [
  {
    endpoint: '/odds/archive/import?league=D1',
    type: 'text/csv',
    limit: 384 * 1024,
    data: 'Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,FTR,AvgH,AvgD,AvgA,AvgCH,AvgCD,AvgCA\n' +
      'D1,01/07/2026,主队,客队,2,0,H,1.7,3.7,4.4,1.8,3.6,4.3\n',
  },
  {
    endpoint: '/odds/weekly/import',
    type: 'text/csv',
    limit: 384 * 1024,
    data: 'Div,Date,Time,HomeTeam,AwayTeam,AvgH,AvgD,AvgA\nD1,01/12/2026,19:30,主队,客队,1.7,3.7,4.4\n',
  },
  {
    endpoint: '/sources/openfootball/import?league=de.1',
    type: 'application/json',
    limit: 128 * 1024,
    data: JSON.stringify({ name:'Deutsche Bundesliga 2026/27', matches:[
      { date:'2026-12-01', round:'第 1 轮', team1:'主队', team2:'客队' },
    ] }),
  },
];

for (const { endpoint, type, limit, data } of imports) {
  test(endpoint + ' uses byte limits and distinguishes oversized and malformed uploads', async t => {
    t.mock.method(Date,'now',() => Date.parse('2026-11-28T06:00:00Z'));
    const DB = await openLocalDatabase(':memory:');
    t.after(() => DB.close());
    const request = body => worker.fetch(new Request('http://localhost/api' + endpoint,{
      method:'POST', headers:{'Content-Type':type}, body,
    }),{ DB });
    const validAtLimit = data.padEnd(data.length + limit - Buffer.byteLength(data),' ');
    assert.equal(Buffer.byteLength(validAtLimit),limit);
    assert.equal((await request(validAtLimit)).status,200);
    const overLimit = await request(validAtLimit + ' ');
    assert.equal(overLimit.status,413);
    assert.match((await overLimit.json()).error,/超过/);
    assert.equal((await request('格式错误')).status,400);
  });
}
