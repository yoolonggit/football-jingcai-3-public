import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import worker from '../dist/server/index.js';
import { openLocalDatabase } from '../scripts/local-db.mjs';
import { analyzePredictionTask } from '../worker/engine.js';

test('the masthead and health endpoint report the same build version', async t => {
  const DB = await openLocalDatabase(':memory:');
  t.after(() => DB.close());
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const env = { DB };
  const [page, health] = await Promise.all([
    worker.fetch(new Request('https://site.example/'), env),
    worker.fetch(new Request('https://site.example/api/health'), env),
  ]);
  assert.ok((await page.text()).includes('id="site-version">v' + version + '</small>'));
  assert.equal((await health.json()).version, version);
});

test('new hosted model defaults and Odds settings expose only the model ID and configuration status', async t => {
  const DB = await openLocalDatabase(':memory:');
  t.after(() => DB.close());
  const key = 'test-hosted-secret';
  for (const [provider, variable, model] of [
    ['deepseek', 'DEEPSEEK', 'deepseek-chat'],
    ['openrouter', 'OPENROUTER', 'provider/chat-model'],
  ]) {
    const env = { DB, HOSTED_MODEL_PROVIDER: provider, [variable + '_API_KEY']: key,
      [variable + '_MODEL']: model, ODDS_API_KEY: key + '-odds' };
    const engine = await worker.fetch(new Request('https://site.example/api/engine'), env).then(response => response.json());
    assert.deepEqual(engine.fixtureProvider, { id: provider, model, configured: true });
    assert.ok(!JSON.stringify(engine).includes(key));
    const odds = await worker.fetch(new Request('https://site.example/api/odds'), env).then(response => response.json());
    assert.equal(odds.configured, true);
    assert.ok(!JSON.stringify(odds).includes(key));
  }
});

test('model catalogs authenticate the selected provider without echoing credentials', async t => {
  const key = 'ephemeral-model-test-key';
  const endpoints = [];
  let validRouterKey = true;
  let siliconflowStatus = 200;
  const env = {
    async openAIOutbound(url, options) {
      endpoints.push(url);
      assert.equal(options.headers.Authorization, 'Bearer ' + key);
      assert.equal(options.redirect, 'manual');
      if (url.endsWith('/key')) return Response.json({ data: {} }, { status: validRouterKey ? 200 : 401 });
      if (url === 'https://api.siliconflow.cn/v1/models?sub_type=chat' && siliconflowStatus !== 200) {
        if (siliconflowStatus === 302) return Response.redirect('https://untrusted.example/');
        return Response.json({ message: key }, { status: siliconflowStatus });
      }
      return Response.json({ data: [
        { id: 'gpt-example' }, { id: 'gpt-example' },
        { id: 'whisper-1', output_modalities: ['audio'] },
        { id: 'vendor/structured', supported_parameters: ['response_format'] },
        { id: 'vendor/plain', supported_parameters: [] }, { id: key },
      ] });
    },
  };
  const check = provider => worker.fetch(new Request('https://site.example/api/engine/models', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider, key }),
  }), env, {});
  assert.equal((await check('https://untrusted.example')).status, 400);
  assert.deepEqual(endpoints, []);
  assert.equal((await (await check('openai')).json()).status, 'connected');
  const deepseek = await (await check('deepseek')).json();
  assert.deepEqual(deepseek.models, ['gpt-example', 'vendor/structured']);
  const router = await (await check('openrouter')).json();
  assert.deepEqual(router.models, ['gpt-example', 'vendor/structured']);
  assert.ok(!JSON.stringify(router).includes(key));
  t.mock.method(globalThis, 'fetch', function (url, options) {
    assert.equal(this, globalThis);
    return env.openAIOutbound(url, options);
  });
  const checkSiliconFlow = () => worker.fetch(new Request('https://site.example/api/engine/models', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: 'siliconflow', key }),
  }), {}, {});
  assert.deepEqual((await (await checkSiliconFlow()).json()).models, deepseek.models);
  siliconflowStatus = 401;
  assert.deepEqual(await (await checkSiliconFlow()).json(), { status: 'authentication_failed', httpStatus: 401 });
  siliconflowStatus = 302;
  assert.deepEqual(await (await checkSiliconFlow()).json(), { status: 'upstream_error', httpStatus: 302 });
  validRouterKey = false;
  assert.deepEqual(await (await check('openrouter')).json(), { status: 'authentication_failed' });
  assert.deepEqual(endpoints, [
    'https://api.openai.com/v1/models', 'https://api.deepseek.com/models',
    'https://openrouter.ai/api/v1/key', 'https://openrouter.ai/api/v1/models',
    'https://api.siliconflow.cn/v1/models?sub_type=chat', 'https://api.siliconflow.cn/v1/models?sub_type=chat',
    'https://api.siliconflow.cn/v1/models?sub_type=chat',
    'https://openrouter.ai/api/v1/key',
  ]);
});

test('the page Odds API key is forwarded in a header and kept out of stored snapshots', async t => {
  const now = Date.parse('2026-11-27T08:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now });
  const DB = await openLocalDatabase(':memory:');
  t.after(() => DB.close());
  const key = 'page-odds-test-key';
  const sport = 'soccer_germany_bundesliga';
  const url = 'https://site.example';
  const connect = '/api/odds/connection';
  const collect = '/api/odds/collect?sport=' + sport;
  let calls = 0;
  let eventId = 'example-match';
  let upstreamError;
  const env = {
    DB,
    async oddsOutbound(upstream, options) {
      calls++;
      assert.equal(upstream.origin, 'https://api.the-odds-api.com');
      assert.equal(upstream.searchParams.has('apiKey'), false);
      assert.equal(options.headers['x-api-key'], key);
      assert.equal(options.redirect, 'manual');
      if (upstreamError) return Response.json({ error_code: upstreamError, message: key }, { status: 401 });
      if (upstream.pathname === '/v4/sports/') {
        return Response.json([{ key: sport, active: true }], { headers: { 'x-requests-remaining': '5' } });
      }
      assert.equal(upstream.pathname, '/v4/sports/' + sport + '/odds');
      return Response.json([{
        id: eventId, sport_key: sport, home_team: 'Home', away_team: 'Away',
        commence_time: new Date(now + 86_400_000).toISOString(),
        bookmakers: [{ key: 'pinnacle', last_update: new Date(now - 60_000).toISOString(), markets: [{
          key: 'h2h', outcomes: [{ name: 'Home', price: 2 }, { name: 'Away', price: 3 }, { name: 'Draw', price: 3.2 }],
        }] }],
      }]);
    },
  };
  const submit = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }) };
  const request = (path, options) => worker.fetch(new Request(url + path, options), env, {});
  const requestWithoutKey = { method: 'POST' };
  assert.deepEqual(await (await request(connect, requestWithoutKey)).json(), { status: 'unconfigured' });
  assert.equal((await request(collect, requestWithoutKey)).status, 503);
  assert.equal((await request(connect, { ...submit, body: JSON.stringify({ key: 'invalid key' }) })).status, 400);
  assert.equal(calls, 0);

  const connection = await (await request(connect, submit)).json();
  assert.equal(connection.status, 'connected');
  assert.equal(connection.remaining, 5);
  const collected = await (await request(collect, submit)).json();
  assert.equal(collected.status, 'saved');
  assert.equal(collected.saved, 1);
  eventId = key;
  t.mock.timers.setTime(now + 900_000);
  const rejected = await request(collect, submit);
  assert.equal(rejected.status, 502);
  assert.ok(!(await rejected.text()).includes(key));
  const list = await (await request('/api/odds')).json();
  assert.equal(list.configured, false);
  assert.deepEqual(list.events.map(event => event.key), ['odds-api:example-match']);
  assert.ok(!JSON.stringify(list).includes(key));
  assert.equal(calls, 3);

  for (const [index, [code, status]] of [
    ['INVALID_KEY', 'invalid_key'], ['DEACTIVATED_KEY', 'deactivated_key'],
    ['OUT_OF_USAGE_CREDITS', 'quota_exhausted'], ['UNKNOWN', 'access_denied'],
  ].entries()) {
    upstreamError = code;
    t.mock.timers.setTime(now + 1_800_000 + index * 60_000);
    const failure = await (await request(connect, submit)).json();
    assert.equal(failure.status, status);
    assert.equal(failure.httpStatus, 401);
    assert.ok(!JSON.stringify(failure).includes(key));
  }
  upstreamError = 'INVALID_KEY';
  const invalidCollection = await request(collect, submit);
  assert.equal(invalidCollection.status, 502);
  const failure = await invalidCollection.json();
  assert.match(failure.error, /密钥无效/);
  assert.ok(!JSON.stringify(failure).includes(key));
});

test('OpenAI connection checks only model metadata and returns safe diagnostics', async () => {
  const path = 'https://site.example/api/engine/openai/connection';
  let upstream = Response.json({ object: 'model', id: 'test-model' });
  let calls = 0;
  let expectedKey = 'test-secret';
  const env = {
    async openAIOutbound(url, options) {
      calls++;
      assert.equal(url, 'https://api.openai.com/v1/models/test-model');
      assert.equal(options.method, 'GET');
      assert.equal(options.headers.Authorization, 'Bearer ' + expectedKey);
      assert.equal(options.redirect, 'manual');
      assert.equal(options.body, undefined);
      return upstream;
    },
  };
  const request = (options = { method: 'POST' }) => worker.fetch(new Request(path, options), env, {});
  const check = async () => {
    const response = await request();
    assert.equal(response.status, 200);
    return response.json();
  };
  assert.equal((await request({ method: 'GET' })).status, 405);
  assert.equal((await request({ method: 'POST', headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  assert.deepEqual(await check(), { status: 'unconfigured', missing: ['OPENAI_API_KEY', 'OPENAI_MODEL'] });
  env.OPENAI_MODEL = 'test-model';
  assert.deepEqual(await check(), { status: 'unconfigured', missing: ['OPENAI_API_KEY'] });
  assert.equal(calls, 0);

  env.OPENAI_API_KEY = 'test-secret';
  assert.deepEqual(await check(), { status: 'connected', model: 'test-model' });
  for (const [httpStatus, status] of [
    [401, 'authentication_failed'], [403, 'access_denied'], [404, 'model_unavailable'],
    [429, 'rate_limited'], [500, 'upstream_error'],
  ]) {
    upstream = new Response('test-secret', { status: httpStatus });
    assert.deepEqual(await check(), { status });
  }
  upstream = Response.json({ unexpected: 'test-secret' });
  assert.deepEqual(await check(), { status: 'invalid_response' });

  expectedKey = 'page-only-test-secret';
  upstream = Response.json({ object: 'model', id: 'test-model' });
  const config = { key: expectedKey, model: 'test-model' };
  const json = { method: 'POST', headers: { 'Content-Type': 'application/json' } };
  const sessionResponse = await request({ ...json, body: JSON.stringify(config) });
  assert.equal(sessionResponse.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await sessionResponse.json(), { status: 'connected', model: 'test-model' });
  assert.equal(env.OPENAI_API_KEY, 'test-secret');
  const total = calls;
  const invalid = await request({ ...json, body: JSON.stringify({ ...config, model: 'sk-secret' }) });
  assert.equal(invalid.status, 400);
  assert.doesNotMatch(await invalid.text(), /secret/);
  assert.equal((await request({ ...json, body: ' '.repeat(4097) })).status, 400);
  assert.equal(calls, total);
});

test('the model receives only prepared match facts and supplies its own analysis', async () => {
  const now = Date.now();
  const match = {
    storageId: 42, id: 1, kickoff: '2026-12-01T19:30:00+08:00',
    league: '北区联赛', home: '青岚城', away: '云桥联',
    odds: [1.5, 3.8, 5.4], handicap: -1, marketBaseline: 'H', actualScore: [2, 0],
  };
  const task = {
    strategy_id: 'demo-engine-v1.1', started_at: now, deadline_at: now + 5_000,
    provider_id: 'test', model_id: 'test', provider_scenario: 'success',
  };
  const prediction = {
    matchId: 42, referenceScore: [0, 3], evidenceIds: ['S01'],
    explanation: '模型给出的分析', risk: '模型给出的风险评估',
  };
  const provider = {
    async analyze(input) {
      assert.deepEqual(input, {
        schemaVersion: 2, strategyVersion: 'demo-engine-v1.1', asOf: new Date(now).toISOString(), demo: true,
        matches: [{
          matchId: 42, kickoff: match.kickoff, competition: match.league, home: match.home, away: match.away,
          evidence: [
            { id: 'S01', available: true, value: { home: 73, away: 64 }, text: '合成实力评分：主队 73，客队 64。' },
            { id: 'S04', available: true, value: { home: 6, away: 3 }, text: '合成赛程：主队休息 6 天，客队休息 3 天。' },
          ],
        }],
      });
      return { schemaVersion: 2, predictions: [prediction] };
    },
  };
  const [result] = await analyzePredictionTask(task, [match], provider);
  assert.equal(result.metrics[0], '客胜');
  assert.equal(result.metrics[2], '0–3');
  assert.equal(result.basis, prediction.explanation);
  assert.equal(result.risk, prediction.risk);

  await assert.rejects(analyzePredictionTask(task, [match], {
    async analyze() {
      return { schemaVersion: 2, predictions: [{ ...prediction, evidenceIds: ['S02'] }] };
    },
  }), { code: 'invalid_provider_response' });
});

test('the market backtest reads early quotes while demo tasks use their own strategy', async t => {
  const DB = await openLocalDatabase(':memory:');
  t.after(() => DB.close());
  const background = [];
  const request = async (path, options, status = 200) => {
    const response = await worker.fetch(new Request(new URL(path, 'http://localhost'), options), { DB }, {
      waitUntil(work) { background.push(work); },
    });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  };

  const { season } = await request('/api/backtest/archive-market?league=D1');
  const date = '01/07/' + season;
  const csv = [
    'Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,FTR,AvgH,AvgD,AvgA,AvgCH,AvgCD,AvgCA',
    ['D1', date, 'Team A', 'Team B', 2, 0, 'H', 1.5, 3.8, 5.4, 5.4, 3.8, 1.5],
    ['D1', date, 'Team C', 'Team D', 0, 1, 'A', 2.1, 3.8, 2.1, 1.5, 3.8, 5.4],
    ['D1', date, 'Team E', 'Team F', 1, 1, 'D', '', '', '', 3.1, 2.1, 3.1],
  ].join('\n');
  await request('/api/odds/archive/import?league=D1', {
    method: 'POST', headers: { 'Content-Type': 'text/csv' }, body: csv,
  });
  const market = await request('/api/backtest/archive-market?league=D1');
  assert.deepEqual(market.totals, { total: 3, evaluated: 1, hits: 1, missing: 1, tied: 1 });
  assert.equal(market.details[0].predicted, 'H');

  const replay = await request('/api/backtest/replay', { method: 'POST' });
  assert.ok(replay.byStrategy.some(group => group.label === 'demo-engine-v1.0'));
  const fixtures = await request('/api/matches');
  const task = await request('/api/tasks', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ date: fixtures.date, matchIds: [fixtures.matches[0].id], scenario: 'invalid' }),
  }, 202);
  await Promise.all(background.splice(0));
  assert.equal((await request('/api/tasks/' + task.id)).error.code, 'invalid_provider_response');

  await DB.prepare('UPDATE prediction_tasks SET strategy_id = ? WHERE id = ?').bind('demo-engine-v1.0', task.id).run();
  const retry = await request('/api/tasks/' + task.id + '/retry', { method: 'POST' }, 202);
  await Promise.all(background.splice(0));
  const result = await request('/api/tasks/' + retry.id + '/result');
  assert.equal(result.matches[0].sample.strategy, 'demo-engine-v1.1');
  assert.deepEqual(result.matches[0].sample.evidence.map(item => item.id), ['S01', 'S04']);
  assert.deepEqual((await request('/api/backtest/archive-market?league=D1')).totals, market.totals);
});

test('a fixture trial archives the exact preview separately from prediction history', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-27T08:00:00Z') });
  const DB = await openLocalDatabase(':memory:');
  t.after(() => DB.close());
  const env = { DB };
  const request = async (path, options, status = 200) => {
    const response = await worker.fetch(new Request(new URL(path, 'http://localhost'), options), env, {});
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  };

  const fixtures = await request('/api/sources/openfootball/import?league=en.1', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'English Premier League 2026/27',
      matches: [
        { date: '2026-11-20', round: 'Matchday 11', team1: 'A', team2: 'C', score: { ft: [2, 0] } },
        { date: '2026-11-27', round: 'Matchday 12', team1: 'A', team2: 'D' },
        { date: '2026-11-28', round: 'Matchday 13', team1: 'A', team2: 'B', odds: [1.3, 2, 3] },
        { date: '2026-11-29', round: 'Matchday 13', team1: 'E', team2: 'F' },
      ],
    }),
  });
  const [sameDay, match] = fixtures.matches;
  assert.equal(sameDay.canTrial, false);
  assert.equal(match.canTrial, true);
  assert.deepEqual(match.coverage, {
    homeMatches: 1, awayMatches: 0, snapshotAgeMs: 0, refreshWindowElapsed: false,
    unavailable: ['球队实力评分', '伤停', '预计首发', '新闻'],
  });
  const query = new URLSearchParams({
    league: 'en.1', date: match.date, home: match.home, away: match.away, capturedAt: fixtures.capturedAt,
  });
  const trial = '/api/sources/openfootball/trial?';
  const trialRecords = '/api/sources/openfootball/trials';
  const options = { method: 'POST' };
  assert.deepEqual((await request(trialRecords)).records, []);
  const result = await request(trial + query, options);
  assert.equal(result.demo, true);
  assert.deepEqual(result.input, match.inputPreview);
  assert.equal(result.input.home.recent[0].goalsFor, 2);
  assert.equal(result.input.away.daysSinceLastRecordedLeagueMatch, null);
  assert.doesNotMatch(JSON.stringify(result.input), /"odds"|"handicap"|"score"/);
  assert.deepEqual(result.evidenceIds, ['S04', 'S05']);
  assert.deepEqual(result.referenceScore, [1, 1]);
  assert.match(result.recordId, /^[a-f0-9-]{36}$/i);
  const [archivedMock] = (await request(trialRecords)).records;
  assert.equal(archivedMock.id, result.recordId);
  assert.equal(archivedMock.sourceMethod, 'file-import');
  assert.equal(archivedMock.startedAt, Date.now());
  assert.equal(archivedMock.completedAt, Date.now());
  assert.equal(archivedMock.demo, true);
  assert.deepEqual(archivedMock.input, match.inputPreview);
  assert.deepEqual(archivedMock.evidenceIds, ['S04', 'S05']);
  assert.equal(archivedMock.evidence.find(item => item.id === 'S04').available, true);
  assert.deepEqual((await request('/api/history')).records, []);

  query.set('provider', 'openai');
  await request(trial + query, options, 503);
  env.OPENAI_MODEL = 'test-model';
  env.OPENAI_API_KEY = 'test-secret';
  const engine = await request('/api/engine');
  assert.deepEqual(engine.fixtureProvider, { id: 'openai', model: 'test-model', configured: true });
  assert.doesNotMatch(JSON.stringify(engine), /test-secret/);

  let evidenceIds = ['S04'];
  let explanation = '依据近期联赛记录。';
  let calls = 0;
  let finishAt;
  const session = { key: 'trial-only-test-secret', model: 'page-model' };
  const sessionOptions = { ...options, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(session) };
  env.openAIOutbound = async (url, request) => {
    calls++;
    assert.equal(url, 'https://api.openai.com/v1/responses');
    assert.equal(request.redirect, 'manual');
    assert.equal(request.headers.Authorization, 'Bearer ' + session.key);
    const payload = JSON.parse(request.body);
    assert.equal(payload.model, session.model);
    assert.ok(!request.body.includes(session.key));
    assert.equal(payload.store, false);
    assert.equal(payload.text.format.strict, true);
    const input = JSON.parse(payload.input);
    assert.equal(input.demo, false);
    const [entry] = input.matches;
    assert.deepEqual(entry.prematchFacts, match.inputPreview);
    assert.deepEqual(entry.analysisWeights, { teamForm: 62, teamStrength: 38 });
    assert.deepEqual(entry.prematchFacts.standings.home, { rank: 1, points: 3, played: 1 });
    assert.equal(entry.prematchFacts.standings.away, null);
    assert.doesNotMatch(JSON.stringify(entry), /"odds"|"handicap"|"score"/);
    const prediction = { schemaVersion: 2, predictions: [{
      matchId: entry.matchId, referenceScore: [2, 1], evidenceIds,
      explanation, risk: '资料有限。',
    }] };
    if (finishAt) t.mock.timers.setTime(finishAt);
    return Response.json({ status: 'completed', output: [{
      type: 'message', content: [{ type: 'output_text', text: JSON.stringify(prediction) }],
    }] });
  };
  t.mock.timers.setTime(Date.now() + 60_000);
  const missingData = new URLSearchParams(query);
  missingData.set('date', '2026-11-29');
  missingData.set('home', 'E');
  missingData.set('away', 'F');
  const skipped = await request(trial + missingData, sessionOptions, 422);
  assert.ok(skipped.dataAssessment.weights.every(item => item.percent === 0));
  assert.match(skipped.error,/只有赛程/);
  assert.equal(calls, 0);
  const openAIResult = await request(trial + query, sessionOptions);
  assert.equal(openAIResult.demo, false);
  assert.deepEqual(openAIResult.referenceScore, [2, 1]);
  assert.deepEqual(openAIResult.provider, { id: 'openai', model: session.model });
  assert.match(openAIResult.dataAssessment.missing.find(item => item.item === '客队近五场联赛战绩').reason,/没有.*赛果/);
  assert.ok(!JSON.stringify(openAIResult).includes(session.key));
  explanation = session.key;
  assert.ok(!JSON.stringify(await request(trial + query, sessionOptions, 502)).includes(session.key));
  explanation = '依据近期联赛记录。';
  evidenceIds = ['S01'];
  await request(trial + query, sessionOptions, 502);
  assert.deepEqual((await request('/api/history')).records, []);

  query.set('capturedAt', fixtures.capturedAt - 1);
  await request(trial + query, sessionOptions, 409);
  query.set('capturedAt', fixtures.capturedAt);
  evidenceIds = ['S04'];
  finishAt = Date.parse('2026-11-27T16:00:00Z');
  await request(trial + query, sessionOptions, 409);
  query.set('date', sameDay.date);
  query.set('away', sameDay.away);
  await request(trial + query, sessionOptions, 409);
  assert.equal(calls, 4);
  const { records } = await request(trialRecords);
  assert.deepEqual(records.map(record => record.id), [openAIResult.recordId, archivedMock.id]);
  assert.deepEqual(records[0].provider, openAIResult.provider);
  assert.deepEqual(records[0].input, match.inputPreview);
  assert.deepEqual(records[0].referenceScore, [2, 1]);
  assert.ok(!JSON.stringify(records).includes(session.key));
  const stored = await DB.prepare('SELECT outcome_json FROM fixture_trial_records').all();
  assert.ok(stored.results.every(row => !row.outcome_json.includes(session.key)));
  assert.deepEqual((await request('/api/history')).records, []);

  const calendar = '/api/sources/openfootball?league=en.1&view=upcoming';
  const threshold = 12 * 60 * 60 * 1000;
  t.mock.timers.setTime(fixtures.capturedAt + threshold - 1);
  assert.equal((await request(calendar)).matches[0].coverage.refreshWindowElapsed, false);
  t.mock.timers.setTime(fixtures.capturedAt + threshold);
  const [pending] = (await request(calendar)).matches;
  assert.equal(pending.coverage.snapshotAgeMs, threshold);
  assert.equal(pending.coverage.refreshWindowElapsed, true);
  const archived = (await request(trialRecords)).records;
  assert.deepEqual(archived[0].coverage, { ...match.coverage, snapshotAgeMs: 60_000 });
  assert.deepEqual(archived[1].coverage, match.coverage);

  t.mock.timers.setTime(fixtures.capturedAt + 120_000);
  query.set('date', match.date);
  query.set('away', match.away);
  for (const [provider, model, endpoint] of [
    ['deepseek', 'deepseek-flash', 'https://api.deepseek.com/chat/completions'],
    ['openrouter', 'vendor/model', 'https://openrouter.ai/api/v1/chat/completions'],
    ['siliconflow', 'deepseek-ai/DeepSeek-V4-Flash', 'https://api.siliconflow.cn/v1/chat/completions'],
  ]) {
    const respond = async (url, request) => {
      assert.equal(url, endpoint);
      assert.equal(request.redirect, 'manual');
      assert.equal(request.headers.Authorization, 'Bearer ' + session.key);
      assert.ok(!request.body.includes(session.key));
      const payload = JSON.parse(request.body);
      const [entry] = JSON.parse(payload.messages[1].content).matches;
      assert.equal(payload.model, model);
      assert.equal(payload.response_format.type, 'json_object');
      if (provider === 'siliconflow') assert.equal(payload.enable_thinking, false);
      assert.deepEqual(entry.prematchFacts, match.inputPreview);
      const prediction = { schemaVersion: 2, predictions: [{
        matchId: entry.matchId, referenceScore: [0, 1], evidenceIds: ['S04'],
        explanation: '近期联赛记录。', risk: '资料有限。',
      }] };
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(prediction) } }] });
    };
    if (provider === 'siliconflow') {
      delete env.openAIOutbound;
      t.mock.method(globalThis, 'fetch', function (url, options) {
        assert.equal(this, globalThis);
        return respond(url, options);
      });
    } else env.openAIOutbound = respond;
    query.set('provider', provider);
    const thirdParty = await request(trial + query, { ...sessionOptions, body: JSON.stringify({ key: session.key, model }) });
    assert.deepEqual(thirdParty.provider, { id: provider, model });
    assert.ok(!JSON.stringify(thirdParty).includes(session.key));
    if (provider === 'siliconflow') {
      env.HOSTED_MODEL_PROVIDER = provider;
      env.SILICONFLOW_API_KEY = session.key;
      env.SILICONFLOW_MODEL = model;
      const hosted = await request(trial + query, options);
      assert.deepEqual(hosted.provider, { id: provider, model });
      assert.ok(!JSON.stringify(hosted).includes(session.key));
      delete env.SILICONFLOW_MODEL;
      query.set('hostedModel', model);
      const selected = await request(trial + query, options);
      assert.deepEqual(selected.provider, { id: provider, model });
      query.set('hostedModel', session.key);
      assert.ok(!JSON.stringify(await request(trial + query, options, 400)).includes(session.key));
    }
  }
});

test('a trial uses the displayed source reports and keeps them after an update', async t => {
  const now = Date.parse('2026-11-27T08:00:00Z');
  const home = 'Leeds United FC';
  const away = 'Coventry City FC';
  t.mock.timers.enable({ apis: ['Date'], now });
  const DB = await openLocalDatabase(':memory:');
  t.after(() => DB.close());
  const env = { DB };
  const send = async (path, body, status = 200) => {
    const options = body === undefined ? undefined : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    };
    const response = await worker.fetch(new Request('https://site.example/api/sources/openfootball' + path, options), env, {});
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  };
  await send('/import?league=en.1', {
    name: 'English Premier League 2026/27',
    matches: [
      { date: '2026-11-20', round: '11', team1: home, team2: 'Other Home', score: [2, 0] },
      { date: '2026-11-21', round: '11', team1: 'Other Away', team2: away, score: [1, 1] },
      { date: '2026-11-27', round: '12', team1: away, team2: home, score: [3, 1] },
      { date: '2026-11-27', round: '12', team1: home, team2: 'Other Away' },
      { date: '2026-11-28', round: '13', team1: home, team2: away },
    ],
  });
  const report = {
    kind: 'injury', side: 'away', summary: '客队前锋确认缺阵。',
    source: { kind: 'club', name: '客队官方', url: 'https://club.example/availability', publishedOn: '2026-11-26' },
  };
  const lineup = {
    ...report, kind: 'lineup', side: 'home', summary: '预计四后卫。',
    source: { ...report.source, kind: 'media', name: '赛前媒体预览' },
  };
  const fixture = new URLSearchParams({ league: 'en.1', date: '2026-11-28', home, away });
  const route = '/reports/import?' + fixture;
  await send(route, { reports: [{ ...report, source: { ...report.source, publishedOn: '2026-11-28' } }] }, 400);
  await send(route, { reports: [{ ...report, source: { ...report.source, url: 'javascript:void(0)' } }] }, 400);
  await send('/reports/import?' + new URLSearchParams({ ...Object.fromEntries(fixture), away: 'Wrong' }), { reports: [report] }, 404);
  assert.deepEqual(await send(route, { reports: [report, lineup] }), { status: 'saved', count: 2 });
  assert.deepEqual(await send(route, { reports: [report, lineup] }), { status: 'unchanged', count: 2 });
  const originalCalendar = await send('?league=en.1');
  const [today, originalMatch] = originalCalendar.matches;
  assert.equal(today.inputPreview.strength.home.played, 1);
  assert.equal(today.inputPreview.strength.resultThrough, '2026-11-21');
  assert.equal(today.inputPreview.reports, undefined);
  assert.deepEqual(originalMatch.inputPreview.strength, {
    resultThrough: '2026-11-27',
    home: { played: 2, points: 3, pointsPerGame: 1.5, goalDifference: 0 },
    away: { played: 2, points: 4, pointsPerGame: 2, goalDifference: 2 },
  });

  const archive = [
    'Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,FTR,AvgH,AvgD,AvgA,AvgCH,AvgCD,AvgCA',
    'E0,18/11/2026,Leeds,Chelsea,4,1,H,2,3,4,2,3,4',
    'E0,19/11/2026,Coventry,Fulham,0,1,A,2,3,4,2,3,4',
    'E0,26/11/2026,Leeds,Hull,2,2,D,2,3,4,2,3,4',
    'E0,26/11/2026,Man City,Coventry,1,3,A,2,3,4,2,3,4',
    'E0,27/11/2026,Coventry,Leeds,1,2,A,2,3,4,2,3,4',
  ].join('\n');
  const archiveRequest = async body => {
    const response = await worker.fetch(new Request('https://site.example/api/odds/archive/import?league=E0', {
      method: 'POST', headers: { 'Content-Type': 'text/csv' }, body,
    }), env, {});
    assert.equal(response.status, 200);
  };
  await archiveRequest(archive);
  const calendar = await send('?league=en.1');
  const [unmappedMatch, match] = calendar.matches;
  assert.equal(unmappedMatch.inputPreview.results, undefined);
  const facts = match.inputPreview;
  assert.equal(facts.results.source, 'Football-Data.co.uk');
  assert.deepEqual(facts.strength, {
    resultThrough: '2026-11-27',
    home: { played: 3, points: 7, pointsPerGame: 2.33, goalDifference: 4 },
    away: { played: 3, points: 3, pointsPerGame: 1, goalDifference: 0 },
  });
  assert.equal(facts.home.recent[0].opponent, 'Coventry');
  assert.deepEqual(facts.reports.entries, [{ id: 'injury-1', ...report }, { id: 'lineup-1', ...lineup }]);
  assert.deepEqual(match.coverage.unavailable, ['主队伤停', '客队预计首发', '新闻']);

  const body = { key: 'fixture-report-test-key', model: 'deepseek-ai/DeepSeek-V4.1-Flash' };
  const query = new URLSearchParams(fixture);
  query.set('capturedAt', calendar.capturedAt);
  query.set('provider', 'siliconflow');
  const references = ['injury-1', 'S01', 'lineup-1', 'S04'];
  let returnedReferences = references;
  let calls = 0;
  env.openAIOutbound = async (_url, options) => {
    calls++;
    const payload = JSON.parse(options.body);
    assert.match(payload.messages[0].content, /预计首发是预测信息/);
    const [item] = JSON.parse(payload.messages[1].content).matches;
    assert.deepEqual(item.prematchFacts, facts);
    assert.doesNotMatch(JSON.stringify(item), /"odds"|"handicap"|"score"/);
    assert.deepEqual(item.evidence.map(evidence => evidence.id), ['S01', 'S04', 'S05', 'injury-1', 'lineup-1']);
    assert.deepEqual(item.evidence.find(evidence => evidence.id === 'injury-1').value.source, report.source);
    const result = { schemaVersion: 2, predictions: [{
      matchId: item.matchId, referenceScore: [1, 0], evidenceIds: returnedReferences,
      explanation: '参考球队战绩和伤停资料。', risk: '部分赛前资料有待更新。',
    }] };
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }] });
  };
  await send('/trial?' + query, body, 409);
  query.set('reportsId', facts.reports.id);
  await send('/trial?' + query, body, 409);
  query.set('resultsId', facts.results.id);
  const trial = await send('/trial?' + query, body);
  assert.deepEqual(trial.input, facts);
  assert.deepEqual(trial.evidenceIds, references);
  for (const invalidReferences of [['S01', 'injury-2'], ['lineup-1', 'lineup-1'], []]) {
    returnedReferences = invalidReferences;
    const failure = await send('/trial?' + query, body, 502);
    assert.match(failure.error, /证据引用/);
  }
  t.mock.timers.setTime(now + 30_000);
  await archiveRequest(archive.replace('Leeds,Chelsea,4,1', 'Leeds,Chelsea,3,1'));
  await send('/trial?' + query, body, 409);
  query.set('resultsId', (await send('?league=en.1')).matches[1].inputPreview.results.id);
  await send(route, { reports: [{ ...report, summary: '新的伤停通报。' }, lineup] });
  await send('/trial?' + query, body, 409);
  assert.equal(calls, 4);
  const { records } = await send('/trials');
  assert.equal(records.length, 1);
  const [archived] = records;
  assert.deepEqual(archived.input, facts);
  assert.deepEqual(archived.evidenceIds, references);
});
