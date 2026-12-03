import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../dist/server/index.js';
import { openLocalDatabase } from '../scripts/local-db.mjs';

const now = Date.parse('2026-11-30T04:00:00Z');
const saleDate = '2026-11-30';
const sportteryEndpoint = 'https://webapi.sporttery.cn/gateway/uniform/football/getMatchCalculatorV1.qry?channel=c';

async function harness(t) {
  t.mock.timers.enable({ apis: ['Date'], now });
  const DB = await openLocalDatabase(':memory:');
  t.after(() => DB.close());
  const env = { DB };
  async function request(path, method = 'GET') {
    const response = await worker.fetch(new Request('http://localhost/api' + path, { method }), env);
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    return data;
  }
  return { env, request };
}

const saleHtml = '<h1>11月30日（周一）竞彩足球赛程赛果</h1>' +
  '<a>周一013 德甲 12-01 01:30 拜仁慕尼黑 vs 斯图加特</a>';

test('compared schedules preserve evidence and can forecast from an exact weekly fixture', async t => {
  const { env } = await harness(t);
  let primary = false;
  env.jingcaiOutbound = async () => primary ? new Response(saleHtml) : new Response(null,{status:403});
  env.sportteryOutbound = async () => new Response(null,{status:507});
  env.fixtureOutbound = async () => new Response(null,{status:503});
  env.archiveOutbound = async () => new Response(null,{status:503});
  env.fixtureMirrorOutbound = env.fixtureOutbound;
  env.espnSoccerOutbound = env.fixtureOutbound;
  env.sofascoreOutbound = env.fixtureOutbound;
  const background = [];
  const match = {number:'周一001',league:'意甲',home:'莱切',away:'亚特兰大',kickoff:'2026-12-01T01:30:00+08:00'};
  let sent;
  env.openAIOutbound = async (url, options) => {
    sent = JSON.parse(JSON.parse(options.body).messages[1].content).matches[0];
    const prediction = {matchId:sent.matchId,referenceScore:[1,1],
      evidenceIds:['S01','S04','lineup-1','injury-1','news-1'],explanation:'赛前资料',risk:'测试'};
    return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({
      schemaVersion:2,predictions:[prediction],
    })}}]});
  };
  const request = async (path, body, status = 200) => {
    const options = body === undefined ? {} : {method:'POST',
      headers:{'Content-Type':typeof body === 'string' ? 'text/csv' : 'application/json'},
      body:typeof body === 'string' ? body : JSON.stringify(body)};
    const response = await worker.fetch(new Request('https://site.example/api'+path,options),env,{
      waitUntil(work) { background.push(work); },
    });
    const data = await response.json();
    assert.equal(response.status,status,JSON.stringify(data));
    return data;
  };
  const fallback = {date:saleDate,sources:[
    {name:'第一核对来源',url:'https://first.example/list'},
    {name:'第二核对来源',url:'https://second.example/list'},
  ],matches:[match,{...match,number:'周一002',league:'挪超'}]};
  const importPath = '/sources/jingcai-schedule/import?format=compared&date='+saleDate;
  await request(importPath,{...fallback,sources:[fallback.sources[0],fallback.sources[0]]},400);
  await request(importPath,{...fallback,date:'2026-11-29'},400);
  const listPath = '/matches?mode=jingcai&date='+saleDate;
  const unavailable = await request(listPath);
  assert.deepEqual(unavailable.matches,[]);
  assert.match(unavailable.issue,/403.*507/);
  assert.equal((await request(importPath,fallback)).active,true);
  const list = await request(listPath);
  assert.equal(list.method,'comparison-import');
  assert.deepEqual(list.comparisonSources,fallback.sources);
  assert.deepEqual(list.matches.map(x=>[x.open,x.saleUnverified]),[[true,true],[false,true]]);
  const marketView = await request('/sources/jingcai-markets?date='+saleDate);
  assert.equal(marketView.saleUnverified,true);
  assert.deepEqual(marketView.matches.map(row=>row.number),[match.number,'周一002']);
  const reportsPath = '/sources/jingcai-reports?date='+saleDate+'&number='+encodeURIComponent(match.number);
  const kickoff = list.matches[0].kickoff;
  const reportSource = {kind:'club',name:'俱乐部公告',url:'https://club.example/preview',publishedOn:'2026-11-29'};
  const reports = {reports:[
    {kind:'lineup',side:'home',summary:'媒体预计主队更换一名中卫。',source:{...reportSource,kind:'media'}},
    {kind:'injury',side:'away',summary:'俱乐部公布客队右后卫伤缺。',source:reportSource},
    {kind:'news',side:'home',summary:'主队赛前改为室内训练。',source:reportSource},
  ]};
  assert.equal((await request(reportsPath)).reports,null);
  await request(reportsPath+'&kickoff='+encodeURIComponent('2026-11-30T18:30:00.000Z'),reports,409);
  const writeReportsPath = reportsPath+'&kickoff='+encodeURIComponent(kickoff);
  assert.deepEqual(await request(writeReportsPath,reports),{status:'saved',count:3});
  assert.equal((await request(writeReportsPath,reports)).status,'unchanged');
  assert.equal((await request(reportsPath)).reports.entries.length,3);
  await request('/odds/weekly/import','Div,Date,Time,HomeTeam,AwayTeam,AvgH,AvgD,AvgA\nI1,30/11/2026,17:30,Lecce,Atalanta,4,4,2');
  await request('/odds/archive/import?league=I1',[
    'Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,FTR,AvgH,AvgD,AvgA,AvgCH,AvgCD,AvgCA',
    'I1,22/11/2026,Lecce,Milan,1,2,A,3,3,2,3,3,2',
    'I1,23/11/2026,Atalanta,Torino,3,0,H,2,3,4,2,3,4',
  ].join('\n'));
  const id = '00000000-0000-4000-8000-000000000041';
  await request('/prediction-runs',{id,date:saleDate,matchIds:[match.number],capturedAt:list.capturedAt,
    credentials:{provider:'siliconflow',model:'fixture-test-model',key:'test-fixture-credential'}},202);
  await Promise.all(background);
  const result = await request('/prediction-runs/'+id+'/result');
  assert.equal(result.matches[0].status,'predicted');
  assert.equal(result.matches[0].fixtureIdentity.round,null);
  assert.equal(result.schedule.saleUnverified,true);
  assert.equal(sent.prematchFacts.sourceName,'Football-Data 周度赛程');
  assert.equal(sent.prematchFacts.home.recent.length,1);
  assert.equal(sent.prematchFacts.away.recent.length,1);
  assert.deepEqual(sent.prematchFacts.reports.entries.map(({kind,side,summary,source}) =>
    ({kind,side,summary,source})),reports.reports);
  assert.deepEqual(result.matches[0].facts.reports,sent.prematchFacts.reports);
  assert.deepEqual(result.matches[0].coverage,['主队伤停','客队预计首发','三项让球数']);
  assert.deepEqual(result.matches[0].sample.evidence.filter(item=>item.used).map(item=>item.id),
    ['S01','S04','lineup-1','injury-1','news-1']);
  assert.equal(sent.prematchFacts.market,undefined);
  assert.equal(sent.prematchFacts.odds,undefined);
  assert.deepEqual(sent.prematchFacts.marketReference.weekly[0].prices,[4,4,2]);
  t.mock.timers.setTime(now + 121_000);
  const stale = await request(listPath);
  assert.match(stale.issue,/403.*507/);
  assert.equal(stale.matches[0].number,match.number);
  primary = true;
  t.mock.timers.setTime(now + 242_000);
  const recovered = await request(listPath);
  assert.equal(recovered.matches[0].number,'周一013');
  assert.equal(recovered.saleUnverified,undefined);
  assert.equal((await request(importPath,fallback)).active,false);
  t.mock.timers.setTime(Date.parse(recovered.matches[0].kickoff));
  await request('/sources/jingcai-reports?date='+saleDate+'&number='+encodeURIComponent('周一013')+
    '&kickoff='+encodeURIComponent(recovered.matches[0].kickoff),reports,409);
});

function sportteryPayload() {
  const match = {
    businessDate: saleDate, matchDate: '2026-12-01', matchTime: '01:30:00',
    matchNumStr: '周一013', matchId: 10025, leagueAbbName: '德甲',
    homeTeamAbbName: '拜仁慕尼黑', awayTeamAbbName: '斯图加特',
    matchStatus: 'Selling', sellStatus: 1,
    hhad: { goalLine: '-1', updateDate: saleDate, updateTime: '11:00' },
  };
  return { success: true, errorCode: '0', value: { matchInfoList: [{ subMatchList: [
    match, { ...match, matchNumStr: '周一014', matchId: 10026, sellStatus: 0,
      homeTeamAbbName: '汉堡', awayTeamAbbName: '奥格斯堡', hhad: { goalLine: '-0.5' } },
    { ...match, businessDate: '2026-12-01', matchNumStr: '周二001', matchId: 10027 },
  ] }] } };
}

test('Jingcai tries the official calculator after an unusable date page and recovers the primary later', async t => {
  const { env, request } = await harness(t);
  let calls = [];
  let phase = 'fallback';
  env.jingcaiOutbound = async () => {
    calls.push('primary');
    if (phase === 'fallback') return new Response('<html>incorrect date</html>');
    if (phase === 'failure') throw new DOMException('timed out', 'TimeoutError');
    return new Response(saleHtml);
  };
  env.sportteryOutbound = async (url, options) => {
    calls.push('backup');
    assert.equal(url, sportteryEndpoint);
    assert.equal(options.redirect, 'manual');
    return phase === 'failure' ? new Response(null, { status: 503 }) : Response.json(sportteryPayload());
  };

  const path = '/matches?mode=jingcai&date=' + saleDate;
  const fallback = await request(path);
  assert.deepEqual(calls, ['primary', 'backup']);
  assert.equal(fallback.source.name, '中国体育彩票竞彩计算器');
  assert.equal(fallback.fallback, true);
  assert.equal(fallback.usingSavedSchedule, false);
  assert.deepEqual(fallback.matches.map(({ number, open }) => [number, open]), [['周一013', true], ['周一014', false]]);
  assert.equal(fallback.matches[0].kickoff, '2026-11-30T17:30:00.000Z');
  assert.equal((await request('/sources/jingcai-handicap?date=' + saleDate)).lines, 1);
  assert.equal((await request(path)).fallback, true);
  assert.equal(calls.length, 2);

  phase = 'failure';
  t.mock.timers.setTime(now + 121_000);
  const cached = await request(path);
  assert.equal(cached.capturedAt, fallback.capturedAt);
  assert.deepEqual(cached.matches, fallback.matches);
  assert.equal(cached.usingSavedSchedule, true);
  assert.match(cached.issue, /懂球帝.*超时.*中国体育彩票竞彩计算器.*503/);

  phase = 'recovery';
  calls = [];
  t.mock.timers.setTime(now + 242_000);
  const primary = await request(path);
  assert.deepEqual(calls, ['primary']);
  assert.equal(primary.source.name, '懂球帝');
  assert.equal(primary.fallback, false);
  assert.equal(primary.matches.length, 1);

  env.jingcaiOutbound = async () => new Response('<h1>12月1日（周二）竞彩足球赛程赛果</h1>暂无比赛');
  const empty = await request('/matches?mode=jingcai&date=2026-12-01');
  assert.deepEqual(empty.matches, []);
  assert.equal(empty.issue, null);
  assert.deepEqual(calls, ['primary']);
});

test('market refresh uses the official integer for a same-match handicap when the quote provider fails', async t => {
  const { env, request } = await harness(t);
  env.jingcaiOutbound = async () => new Response(saleHtml);
  env.JINGCAI_SUPERSCORE_TOKEN = 'test-market-provider-token';
  env.superscoreOutbound = async () => new Response(null, { status: 503 });
  env.weeklyOddsOutbound = async () => new Response(null, { status: 503 });
  let officialCalls = 0;
  env.sportteryOutbound = async () => {
    officialCalls++;
    return Response.json(sportteryPayload());
  };
  const path = '/sources/jingcai-markets?date=' + saleDate;
  const view = await request(path, 'POST');
  assert.equal(view.provider.state, 'unavailable');
  assert.equal(view.matches[0].plays.handicap.line, -1);
  assert.equal(view.matches[0].plays.handicap.method, 'official-fetch');
  assert.deepEqual(view.matches[0].plays.handicap.prices, undefined);
  await request(path, 'POST');
  assert.equal(officialCalls, 1);
});

test('league result gaps select the more complete Bundesliga source and keep its provenance on later failure', async t => {
  const { env, request } = await harness(t);
  const primary = {
    name: 'Deutsche Bundesliga 2026/27',
    matches: [
      { date: '2026-11-22', round: 'Matchday 10', team1: 'FC Bayern München', team2: 'VfB Stuttgart', score: [1, 0] },
      { date: '2026-11-29', round: 'Matchday 11', team1: 'Borussia Dortmund', team2: 'Bayer 04 Leverkusen' },
      { date: '2026-12-05', round: 'Matchday 12', team1: 'VfB Stuttgart', team2: 'Borussia Dortmund' },
    ],
  };
  const backup = primary.matches.map((match, index) => ({
    leagueSeason: 2026, leagueShortcut: 'bl1', matchDateTimeUTC: match.date + 'T14:30:00Z',
    group: { groupOrderID: 10 + index },
    team1: { teamName: match.team1 }, team2: { teamName: match.team2 },
    matchIsFinished: index < 2,
    matchResults: index < 2 ? [{ resultTypeID: 1, pointsTeam1: 0, pointsTeam2: 0 },
      { resultTypeID: 2, pointsTeam1: index + 1, pointsTeam2: 0 }] : [],
  }));
  let coherentSources = true;
  const calls = [];
  env.fixtureOutbound = async () => {
    calls.push('primary');
    return coherentSources ? Response.json(primary) : new Response(null, { status: 502 });
  };
  env.openLigaSeasonOutbound = async url => {
    calls.push('backup');
    assert.equal(url, 'https://api.openligadb.de/getmatchdata/bl1/2026');
    return coherentSources ? Response.json(backup) : Response.json([{ ...backup[0], leagueSeason: 2025 }]);
  };
  env.fixtureMirrorOutbound = async () => new Response(null, { status: 503 });
  const path = '/sources/openfootball?league=de.1&view=results';
  const chosen = await request(path, 'POST');
  assert.deepEqual(calls, ['primary', 'backup']);
  assert.equal(chosen.source.name, 'OpenLigaDB');
  assert.equal(chosen.resultThrough, '2026-11-29');
  assert.deepEqual(chosen.matches[0].score, [2, 0]);
  assert.equal((await request('/sources/team-form?league=de.1')).coverage.source, 'OpenLigaDB');
  const upcoming = await request('/sources/openfootball?league=de.1&view=upcoming');
  assert.equal(upcoming.matches[0].kickoff, '2026-12-05T14:30:00.000Z');
  assert.equal(upcoming.matches[0].inputPreview.sourceName, 'OpenLigaDB');

  t.mock.timers.setTime(now + 12 * 60 * 60_000);
  coherentSources = false;
  const cached = await request(path, 'POST');
  assert.equal(cached.source.name, 'OpenLigaDB');
  assert.equal(cached.capturedAt, chosen.capturedAt);
  assert.deepEqual(cached.matches, chosen.matches);
  assert.match(cached.issue, /OpenFootball.*502.*OpenLigaDB.*赛季/);

  t.mock.timers.setTime(now + 24 * 60 * 60_000);
  env.fixtureOutbound = async () => Response.json({ ...primary, matches: [
    { ...primary.matches[0], date: '2026-11-30' },
  ] });
  const partial = await request(path, 'POST');
  assert.equal(partial.capturedAt, chosen.capturedAt);
  assert.equal(partial.total, chosen.total);
  assert.equal(partial.completed, chosen.completed);
  assert.match(partial.issue, /覆盖低于已保存快照.*已保留现有赛程快照/);
});

test('football-data.org is a configured backup for the selected league and excludes unconfirmed fixtures', async t => {
  const { env, request } = await harness(t);
  const visits = [];
  const token = 'test-league-provider-token';
  env.FOOTBALL_DATA_ORG_TOKEN = token;
  env.fixtureOutbound = async (_url, options) => {
    visits.push('primary');
    assert.equal(options.headers['X-Auth-Token'], undefined);
    return new Response(null, { status: 429 });
  };
  env.footballDataOrgOutbound = async (url, options) => {
    visits.push('backup');
    assert.equal(url, 'https://api.football-data.org/v4/competitions/PL/matches?season=2026');
    assert.equal(options.headers['X-Auth-Token'], token);
    assert.equal(options.redirect, 'manual');
    return Response.json({ competition: { code: 'PL' }, matches: [
      { status: 'FINISHED', utcDate: '2026-11-29T16:30:00Z', matchday: 11, homeTeam: { name: 'Arsenal FC' },
        awayTeam: { name: 'Fulham FC' }, score: { fullTime: { home: 2, away: 1 } } },
      { status: 'TIMED', utcDate: '2026-12-05T15:00:00Z', matchday: 12, homeTeam: { name: 'Arsenal FC' },
        awayTeam: { name: 'Everton FC' } },
      { status: 'POSTPONED', utcDate: '2026-12-05T15:00:00Z', matchday: 12, homeTeam: { name: 'Fulham FC' },
        awayTeam: { name: 'Liverpool FC' } },
    ] });
  };
  const path = '/sources/openfootball?league=en.1&view=upcoming';
  const data = await request(path, 'POST');
  assert.deepEqual(visits, ['primary', 'backup']);
  assert.equal(data.source.name, 'football-data.org');
  assert.deepEqual(data.matches.map(match => match.home), ['Arsenal FC']);
  assert.equal(data.completed, 1);
  assert.equal(JSON.stringify(data).includes(token), false);
});

test('OpenFootball can use jsDelivr when the primary download is unavailable', async t => {
  const { env, request } = await harness(t);
  env.fixtureOutbound = async () => new Response(null, { status: 503 });
  env.fixtureMirrorOutbound = async url => {
    assert.equal(url, 'https://cdn.jsdelivr.net/gh/openfootball/football.json@master/2026-27/it.1.json');
    return Response.json({ name: 'Italian Serie A 2026/27', matches: [
      { date: '2026-11-29', round: 'Matchday 11', team1: 'Bologna FC', team2: 'SS Lazio', score: [1, 1] },
    ] });
  };
  const data = await request('/sources/openfootball?league=it.1&view=results', 'POST');
  assert.equal(data.source.name, 'OpenFootball');
  assert.equal(data.source.via, 'jsDelivr');
  assert.equal(data.completed, 1);
});

test('an invalid historical CSV is retried at the Football-Data alternate address', async t => {
  const { env, request } = await harness(t);
  const urls = [];
  env.archiveOutbound = async (url) => {
    urls.push(url);
    if (urls.length === 1) return new Response('<html>unavailable</html>');
    return new Response('Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,FTR,AvgH,AvgD,AvgA,AvgCH,AvgCD,AvgCA\n' +
      'D1,29/11/2026,Bayern,Stuttgart,2,0,H,2.1,3.2,4.2,2,3,4');
  };
  const data = await request('/odds/archive?league=D1', 'POST');
  assert.deepEqual(urls, [
    'https://football-data.co.uk/mmz4281/2627/D1.csv',
    'https://www.football-data.co.uk/mmz4281/2627/D1.csv',
  ]);
  assert.equal(data.url, urls[1]);
  assert.equal(data.total, 1);
  assert.equal(data.refresh.state, 'ready');
});
