import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../dist/server/index.js';
import { openLocalDatabase } from '../scripts/local-db.mjs';

test('the same pre-match forecasts, frozen market quotes, and verified full-time scores share a denominator', async t => {
  const date = '2026-11-29';
  const kickoff = date + 'T12:00:00Z';
  const startsAt = Date.parse(kickoff);
  const forecastTime = startsAt - 60 * 60_000;
  t.mock.timers.enable({ apis: ['Date'], now: forecastTime });
  const DB = await openLocalDatabase(':memory:');
  t.after(() => DB.close());
  const background = [];
  const season = {
    name: 'English Premier League 2026/27',
    matches: [
      { date: '2026-11-22', round: 'Matchday 10', team1: 'Arsenal FC', team2: 'Everton FC', score: { ft: [1, 1] } },
      { date: '2026-11-22', round: 'Matchday 10', team1: 'Liverpool FC', team2: 'Chelsea FC', score: { ft: [0, 0] } },
      { date, round: 'Matchday 11', team1: 'Arsenal FC', team2: 'Fulham FC' },
      { date, round: 'Matchday 11', team1: 'Liverpool FC', team2: 'Everton FC' },
      { date, round: 'Matchday 11', team1: 'Chelsea FC', team2: 'Leeds United FC' },
    ],
  };
  const reportsUnavailable = () => new Response(null, { status: 503 });
  const env = {
    DB, espnSoccerOutbound: reportsUnavailable, sofascoreOutbound: reportsUnavailable,
    async sportteryOutbound() { return new Response(null, { status: 503 }); },
    async fixtureOutbound() { return Response.json(season); },
    async archiveOutbound() { return new Response(null, { status: 503 }); },
    async openAIOutbound(_url, options) {
      const input = JSON.parse(JSON.parse(options.body).messages[1].content);
      const [match] = input.matches;
      assert.equal(match.prematchFacts.market, undefined);
      assert.equal(match.prematchFacts.actual, undefined);
      if (match.matchId === '周日001') assert.equal(match.prematchFacts.marketReference.plays.result.prices.away, 2.1);
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
        schemaVersion: 2, predictions: [{
          matchId: match.matchId, referenceScore: [1, 0], evidenceIds: ['S04'],
          explanation: '依据赛前赛程和战绩。', risk: '有未覆盖资料。',
        }],
      }) } }] });
    },
  };
  async function request(path, body, status = 200) {
    const options = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body) } : undefined;
    const response = await worker.fetch(new Request('http://localhost/api' + path, options), env, {
      waitUntil(work) { background.push(work); },
    });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  }

  const fixtureImport = '/sources/openfootball/import?league=en.1';
  await request(fixtureImport, season);
  const sale = { league: '英超', kickoff, closed: false };
  const imported = await request('/sources/jingcai-markets/import?date=' + date, {
    date, source: '受注来源样例', includeSchedule: true, matches: [
      { ...sale, number: '周日001', home: '阿森纳', away: '富勒姆',
        plays: { result: { home: 3.1, draw: 3.3, away: 2.1 } } },
      { ...sale, number: '周日002', home: '利物浦', away: '埃弗顿',
        plays: { result: { home: 2.1, draw: 2.1, away: 3.3 } } },
      { ...sale, number: '周日003', home: '切尔西', away: '利兹联' },
    ],
  });
  assert.equal(imported.scheduleMatches, 3);
  const { capturedAt } = await request('/matches?mode=jingcai&date=' + date);
  async function predict(matchIds) {
    const id = crypto.randomUUID();
    await request('/prediction-runs', { id, date, capturedAt, matchIds,
      credentials: { provider: 'siliconflow', key: 'local-model-test-key', model: 'fixture-test-model' },
    }, 202);
    await background.at(-1);
    return { id, result: await request('/prediction-runs/' + id + '/result') };
  }
  const first = await predict(['周日001', '周日002', '周日003']);
  assert.deepEqual(first.result.matches.map(match => match.status), ['predicted', 'predicted', 'predicted']);
  assert.equal(first.result.matches[0].predictedAt, new Date(forecastTime).toISOString());
  t.mock.timers.setTime(forecastTime + 1_000);
  await predict(['周日001']);

  const history = async () => (await request('/history?mode=jingcai')).settlements;
  assert.deepEqual((await history()).summary, {
    paired: 0, modelHits: 0, marketHits: 0, skipped: { pending: 3, duplicate: 1 },
  });

  const completed = structuredClone(season);
  for (const match of completed.matches.slice(-3)) match.score = { ft: [2, 0] };
  await request(fixtureImport, completed);
  t.mock.timers.setTime(startsAt + 3 * 60 * 60_000);
  assert.equal((await history()).summary.skipped.missing_result, 3);

  const changed = structuredClone(completed);
  changed.matches[2].round = 'Matchday 12';
  await request(fixtureImport, changed);
  assert.equal((await history()).summary.skipped.fixture_changed, 1);

  await request(fixtureImport, completed);
  const { summary, byRecord } = await history();
  assert.deepEqual(summary, { paired: 1, modelHits: 1, marketHits: 0,
    skipped: { tied_market: 1, missing_market: 1, duplicate: 1 } });
  const paired = byRecord.flat().find(match => match.reason === null);
  assert.deepEqual(paired.actual.score, [2, 0]);
  assert.equal(paired.actual.source, 'OpenFootball');
  assert.deepEqual(paired.model, { direction: '主胜', hit: true });
  assert.equal(paired.market.source, '受注来源样例');
  assert.equal(paired.market.direction, '客胜');
  assert.equal(paired.market.hit, false);
  assert.equal(paired.market.capturedAt, forecastTime);
  assert.deepEqual(await request('/prediction-runs/' + first.id + '/result'), first.result);

  t.mock.timers.setTime(startsAt + 13 * 60 * 60_000);
  env.FOOTBALL_DATA_ORG_TOKEN = 'test-league-token';
  env.fixtureOutbound = async () => new Response(null, { status: 503 });
  env.footballDataOrgOutbound = async () => Response.json({
    competition: { code: 'PL' },
    matches: completed.matches.map(match => ({
      status: 'FINISHED', utcDate: match.date + 'T12:00:00Z', matchday: Number(match.round.split(' ').at(-1)),
      homeTeam: { name: match.team1.replace(' FC', '') }, awayTeam: { name: match.team2.replace(' FC', '') },
      score: { fullTime: { home: match.score.ft[0], away: match.score.ft[1] } },
    })),
  });
  const refreshed = await worker.fetch(new Request('http://localhost/api/sources/openfootball?league=en.1&view=results',
    { method: 'POST' }), env).then(response => response.json());
  assert.equal(refreshed.source.name, 'football-data.org');
  const afterSwitch = await history();
  assert.deepEqual(afterSwitch.summary, summary);
  assert.equal(afterSwitch.byRecord.flat().find(match => match.reason === null).actual.source, 'football-data.org');

  const older = structuredClone(first.result);
  for (const match of older.matches) {
    match.sample.strategy = 'jingcai-live-v1.1';
    delete match.facts.marketReference;
  }
  await DB.prepare('UPDATE jingcai_prediction_tasks SET result_json=? WHERE id=?')
    .bind(JSON.stringify(older), first.id).run();
  assert.deepEqual((await history()).summary, summary);
});
