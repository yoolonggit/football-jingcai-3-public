import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../dist/server/index.js';
import { openLocalDatabase } from '../scripts/local-db.mjs';

const reportsUnavailable = () => new Response(null, { status: 503 });

test('the selected calculator file restores a date after a failed schedule request', async t => {
  const now = Date.parse('2026-11-29T04:00:00Z');
  t.mock.timers.enable({ apis:['Date'],now });
  const DB = await openLocalDatabase(':memory:');
  t.after(() => DB.close());
  let upstreamCalls = 0;
  const env = { DB, weeklyOddsOutbound:async () => new Response(null,{status:503}),
    sportteryOutbound:async () => new Response(null,{status:503}), async jingcaiOutbound() {
    upstreamCalls++;
    return new Response(null,{status:403});
  } };
  const date = '2026-11-29';
  const request = async (path, payload, status = 200) => {
    const options = payload === undefined ? {} : {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload),
    };
    const response = await worker.fetch(new Request('http://localhost/api/' + path,options),env,{});
    const data = await response.json();
    assert.equal(response.status,status,JSON.stringify(data));
    return data;
  };
  const markets = 'sources/jingcai-markets?date=' + date;
  const importPath = 'sources/jingcai-schedule/import?format=sporttery&date=' + date;
  const match = {
    matchId:2043126, matchNumStr:'周日017', businessDate:date, matchDate:'2026-11-30', matchTime:'00:30',
    leagueAbbName:'英超',homeTeamAbbName:'阿森纳',awayTeamAbbName:'曼城',matchStatus:'Selling',sellStatus:1,
    hhad:{goalLine:'-1',updateDate:date,updateTime:'11:00'},
  };
  const payload = matches => ({success:true,errorCode:'0',value:{matchInfoList:[{subMatchList:matches}]}});
  assert.match((await request(markets)).issue,/403/);
  await request(importPath,payload([{...match,businessDate:'2026-11-28'}]),400);
  await request(importPath,payload([match,match]),400);
  assert.deepEqual((await request(markets)).matches,[]);
  const imported = await request(importPath,payload([
    match, {...match, matchId:2043127,matchNumStr:'周日018',homeTeamAbbName:'埃弗顿',awayTeamAbbName:'利物浦',
      sellStatus:0,hhad:{goalLine:'-0.5'}},
  ]));
  assert.equal(imported.scheduleMatches,2);
  assert.equal(imported.lines,1);
  t.mock.timers.tick(180_000);
  const saved = await request(markets);
  assert.equal(saved.method,'verified-import');
  assert.equal(saved.source.url,'https://www.sporttery.cn/jc/jsq/zqspf/index.html');
  assert.equal(saved.matches[0].kickoff,'2026-11-29T16:30:00.000Z');
  assert.equal(saved.matches[0].plays.handicap.line,-1);
  assert.equal(saved.matches[0].open,true);
  assert.equal(saved.matches[1].open,false);
  assert.equal(saved.matches[1].plays.handicap,undefined);
  assert.equal(upstreamCalls,1);
  const prediction = await request('matches?mode=jingcai&date=' + date);
  assert.equal(prediction.matches[0].number,'周日017');
});

test('the prediction entry collects, matches and archives real jobs in selection order', async t => {
  const now = Date.parse('2026-11-27T12:40:00Z');
  t.mock.timers.enable({ apis:['Date'], now });
  const DB = await openLocalDatabase(':memory:');
  t.after(() => DB.close());
  const background = [];
  const contacted = [];
  const completed = [];
  const key = 'one-click-model-test-key';
  const hostedKey = 'hosted-siliconflow-test-key';
  const model = 'deepseek-ai/DeepSeek-V4.1-Flash';
  const alternateModel = 'Qwen/Qwen3-8B';
  let expectedKey = key;
  let expectedModel = model;
  let forestModelInput;
  const oddsKey = 'one-click-odds-test-key';
  const forest = 'Nottingham Forest FC';
  const chelsea = 'Chelsea FC';
  const leeds = 'Leeds United FC';
  const coventry = 'Coventry City FC';
  const fixtures = { name:'English Premier League 2026/27', matches:[
    { date:'2026-11-20', round:'Matchday 11', team1:forest, team2:'AFC Bournemouth', score:[0,2] },
    { date:'2026-11-21', round:'Matchday 11', team1:chelsea, team2:leeds, score:[1,4] },
    { date:'2026-11-21', round:'Matchday 11', team1:coventry, team2:'Crystal Palace FC', score:[3,2] },
    { date:'2026-11-28', round:'Matchday 12', team1:forest, team2:chelsea },
    { date:'2026-11-27', round:'Matchday 12', team1:leeds, team2:coventry },
  ] };
  const sourceHTML = `<h1>11月27日（周五）竞彩足球赛程赛果</h1>
      <ul>
        <li><a><span>周五001</span><span>澳超</span> <time>11-27 16:40</time> 麦克阿瑟FC vs 墨尔本城</a></li>
        <li><a><span>周五008</span><span>英超</span> <time>11-28 04:00</time><span>诺丁汉森林</span> vs <span>切尔西</span><b>2.40</b> <b>3.20</b> <b>2.44</b></a></li>
        <li><a>周五012 英超 11-27 22:30 利兹联 vs 考文垂</a></li>
        <li><a>周五014 英冠 11-28 04:00 南安普顿 vs 米德尔斯堡</a></li>
        <li><a>周五301 NBA 11-28 09:00 凯尔特人 vs 爵士</a></li>
      </ul>`;
  const csv = [
    'Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,FTR,AvgH,AvgD,AvgA,AvgCH,AvgCD,AvgCA',
    'E0,20/11/2026,Bournemouth,Nott\'m Forest,2,0,H,2,3,4,2,3,4',
    'E0,21/11/2026,Chelsea,Leeds,1,4,A,2,3,4,2,3,4',
    'E0,21/11/2026,Coventry,Crystal Palace,3,2,H,2,3,4,2,3,4',
    'E0,22/11/2026,Nott\'m Forest,Brentford,0,0,D,2,3,4,2,3,4',
    'E0,22/11/2026,Chelsea,Everton,2,0,H,2,3,4,2,3,4',
    'E0,26/11/2026,Nott\'m Forest,Chelsea,10,0,H,2,3,4,2,3,4',
  ].join('\n');
  const liveEvents = [{
    id:'forest-chelsea', sport_key:'soccer_epl', home_team:'Nottingham Forest', away_team:'Chelsea',
    commence_time:'2026-11-27T20:00:00Z',
    bookmakers:[{ key:'pinnacle', last_update:'2026-11-27T12:30:00Z', markets:[
      { key:'h2h', outcomes:[{ name:'Nottingham Forest', price:2.4 }, { name:'Draw', price:3.2 }, { name:'Chelsea', price:2.44 }] },
    ] }],
  }];
  const marketInputs = [];
  let onModelInput;
  const env = {
    DB, espnSoccerOutbound: reportsUnavailable, sofascoreOutbound: reportsUnavailable,
    async sportteryOutbound() { return new Response(null,{ status:567 }); },
    async jingcaiOutbound(url) {
      assert.equal(url,'https://m.dongqiudi.com/jingcai/riqi/2026-11-27');
      contacted.push('sale');
      return new Response(sourceHTML);
    },
    async fixtureOutbound(url,options) {
      assert.match(url,/\/2026-27\/en\.1\.json$/);
      assert.equal(options.redirect,'manual');
      contacted.push('fixtures');
      return Response.json(fixtures);
    },
    async archiveOutbound(url) {
      assert.match(url,/\/2627\/E0\.csv$/);
      contacted.push('archive');
      return new Response(csv);
    },
    async oddsOutbound(url,options) {
      assert.equal(url.pathname,'/v4/sports/soccer_epl/odds');
      assert.equal(options.headers['x-api-key'],oddsKey);
      contacted.push('odds');
      return Response.json(liveEvents);
    },
    async openAIOutbound(url,options) {
      if (url === 'https://api.siliconflow.cn/v1/models?sub_type=chat') {
        assert.equal(options.headers.Authorization,'Bearer '+hostedKey);
        return Response.json({ data:[{ id:model },{ id:alternateModel },{ id:hostedKey }] });
      }
      assert.equal(url,'https://api.siliconflow.cn/v1/chat/completions');
      assert.equal(options.headers.Authorization,'Bearer '+expectedKey);
      assert.doesNotMatch(options.body,/one-click-(model|odds)-test-key|hosted-siliconflow-test-key/);
      const payload = JSON.parse(options.body);
      assert.equal(payload.model,expectedModel);
      const input = JSON.parse(payload.messages[1].content);
      const [match] = input.matches;
      assert.equal(match.matchId,match.prematchFacts.jingcaiNumber);
      assert.ok(Date.parse(match.kickoff)>Date.now());
      const evidenceIds = match.evidence.filter(item => item.available).map(item => item.id);
      assert.equal(match.prematchFacts.market,undefined);
      assert.equal(evidenceIds.includes('S06'),Boolean(match.prematchFacts.marketReference));
      if (match.matchId==='周五008') {
        assert.equal(match.prematchFacts.results.source,'Football-Data.co.uk');
        assert.ok(evidenceIds.includes('injury-1'));
        assert.ok(!match.prematchFacts.home.recent.some(game => game.opponent === 'Chelsea'));
        const { marketReference, ...facts } = match.prematchFacts;
        const { analysisWeights, ...evaluation } = match;
        marketInputs.push({ marketReference, analysisWeights });
        const footballInput = { ...input, matches: [{ ...evaluation, prematchFacts: facts,
          evidence: match.evidence.filter(item => item.id !== 'S06') }] };
        if (forestModelInput) assert.deepEqual(footballInput,forestModelInput);
        else forestModelInput = footballInput;
      }
      if (onModelInput) await onModelInput(match);
      completed.push(match.matchId);
      const result = { schemaVersion:2,predictions:[{ matchId:match.matchId,referenceScore:[1,2],
        evidenceIds,explanation:'结合本站已有资料。',risk:'观察不确定性。' }] };
      return Response.json({ choices:[{ finish_reason:'stop',message:{ content:JSON.stringify(result) } }] });
    },
  };
  const request = async (path,body,status=200) => {
    const options = body===null ? { method:'POST' } : body===undefined ? {} : {
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
    };
    const response = await worker.fetch(new Request('https://site.example/api'+path,options),env,{
      waitUntil(work) { background.push(work); },
    });
    const data = await response.json();
    assert.equal(response.status,status,JSON.stringify(data));
    return data;
  };
  const schedule = await request('/matches?mode=jingcai&date=2026-11-27');
  assert.equal(schedule.method,'source');
  assert.deepEqual(schedule.matches.map(m => [m.number,m.open]),[['周五001',false],['周五008',true],['周五012',true],['周五014',true]]);
  assert.equal(schedule.matches[1].kickoff,'2026-11-27T20:00:00.000Z');
  await request('/sources/openfootball/import?league=en.1',fixtures);
  const query = new URLSearchParams({ league:'en.1',date:'2026-11-28',home:forest,away:chelsea });
  await request('/sources/openfootball/reports/import?'+query,{ reports:[{
    kind:'injury',side:'home',summary:'测试伤停摘要。',
    source:{ kind:'club',name:'俱乐部公告',url:'https://club.example/report',publishedOn:'2026-11-26' },
  }] });
  const sameDay = new URLSearchParams({ league:'en.1',date:'2026-11-27',home:leeds,away:coventry });
  await request('/sources/openfootball/reports/import?'+sameDay,{ reports:[{
    kind:'injury',side:'away',summary:'核对了当日开球时间。',
    source:{ kind:'club',name:'俱乐部公告',url:'https://club.example/late-report',publishedOn:'2026-11-27' },
  }] });
  const task = {
    id:crypto.randomUUID(),date:schedule.date,capturedAt:schedule.capturedAt,
    matchIds:['周五012','周五014','周五008'],
    credentials:{ provider:'siliconflow',key,model },oddsKey,
  };
  await request('/prediction-runs',{ ...task,matchIds:['周五001'] },409);
  await request('/prediction-runs',{ ...task,capturedAt:null },409);
  const started = await request('/prediction-runs',task,202);
  assert.equal(started.total,3);
  await request('/prediction-runs',task,202);
  assert.equal(background.length,1);
  await Promise.all(background);
  const finished = await request('/prediction-runs/'+task.id);
  assert.equal(finished.state,'succeeded');
  const output = await request('/prediction-runs/'+task.id+'/result');
  assert.deepEqual(output.matches.map(m => [m.number,m.status]),[
    ['周五012','predicted'],['周五014','unmatched'],['周五008','predicted'],
  ]);
  assert.deepEqual(output.matches[2].sample.metrics,['客胜',null,'1–2','参考总进球 3 球或以上']);
  assert.equal(output.matches[2].marketQuotes[0].prices.away,2.44);
  assert.equal(output.matches[2].facts.market,undefined);
  assert.deepEqual(output.matches[2].facts.marketReference, marketInputs[0].marketReference);
  assert.equal(marketInputs[0].marketReference.international[0].prices.away,2.44);
  assert.equal(marketInputs[0].marketReference.asOf,output.matches[2].facts.dataCutoff);
  assert.equal(marketInputs[0].analysisWeights.marketReference,1);
  assert.ok(output.matches[2].facts.standings.home.rank > 0);
  assert.equal(output.matches[1].dataAssessment.weights.every(item => item.percent === 0),true);
  assert.match(output.matches[1].dataAssessment.missing.find(item => item.item === '赛前赛程匹配').reason,/尚未接入/);
  assert.deepEqual(contacted.sort(),['archive','fixtures','odds','sale']);
  assert.deepEqual(completed.sort(),['周五008','周五012']);
  assert.doesNotMatch(JSON.stringify(output),/one-click-(model|odds)-test-key/);
  const history = await request('/history?mode=jingcai');
  assert.deepEqual(history.records,[output]);
  await request('/prediction-runs',task,202);
  assert.equal(background.length,1);

  await DB.prepare("DELETE FROM odds_observations WHERE event_key='odds-api:forest-chelsea'").run();
  env.HOSTED_MODEL_PROVIDER = 'siliconflow';
  env.OPENAI_API_KEY = 'unused-openai-test-key';
  env.OPENAI_MODEL = 'unused-openai-model';
  const hostedTask = { id:crypto.randomUUID(), date:schedule.date, capturedAt:schedule.capturedAt, matchIds:['周五008'] };
  await request('/prediction-runs',hostedTask,400);
  await request('/engine/hosted-models',null,503);
  env.SILICONFLOW_API_KEY = hostedKey;
  env.SILICONFLOW_MODEL = hostedKey;
  assert.deepEqual((await request('/engine')).fixtureProvider, { id:'siliconflow', model:null, configured:false, catalogAvailable:true });
  delete env.SILICONFLOW_MODEL;
  const engine = await request('/engine');
  assert.deepEqual(engine.fixtureProvider, { id:'siliconflow', model:null, configured:false, catalogAvailable:true });
  assert.ok(!JSON.stringify(engine).includes(hostedKey));
  assert.deepEqual(await request('/engine/hosted-models',null), { status:'connected', models:[alternateModel,model] });
  await request('/prediction-runs',{ ...hostedTask, hostedModel:hostedKey },400);
  await request('/prediction-runs',hostedTask,400);
  expectedKey = hostedKey;
  expectedModel = alternateModel;
  await request('/prediction-runs',{ ...hostedTask, hostedModel:alternateModel },202);
  await Promise.all(background);
  const switchedOutput = await request('/prediction-runs/'+hostedTask.id+'/result');
  assert.equal(switchedOutput.matches[0].sample.provider,'siliconflow');
  assert.equal(switchedOutput.matches[0].sample.model,alternateModel);
  assert.deepEqual(switchedOutput.matches[0].marketQuotes,[]);
  assert.equal(switchedOutput.matches[0].facts.marketReference,undefined);
  assert.ok(!JSON.stringify(switchedOutput).includes(hostedKey));
  env.SILICONFLOW_MODEL = model;
  expectedModel = model;
  hostedTask.id = crypto.randomUUID();
  await request('/prediction-runs',hostedTask,202);
  assert.equal(background.length,3);
  await Promise.all(background);
  const hostedOutput = await request('/prediction-runs/'+hostedTask.id+'/result');
  assert.equal(hostedOutput.matches[0].sample.provider,'siliconflow');
  assert.equal(hostedOutput.matches[0].sample.model,model);
  assert.ok(!JSON.stringify(hostedOutput).includes(hostedKey));

  await DB.prepare('DELETE FROM odds_collection_runs').run();
  const delayedOdds = Promise.withResolvers();
  let oddsStarted = false;
  env.oddsOutbound = async () => {
    oddsStarted = true;
    await delayedOdds.promise;
    return Response.json([]);
  };
  const independentTask = { ...hostedTask, id:crypto.randomUUID(), oddsKey };
  try {
    await request('/prediction-runs',independentTask,202);
    const path = '/prediction-runs/' + independentTask.id;
    const timeout = performance.now() + 2_000;
    let state = await request(path);
    while (['queued','collecting','running'].includes(state.state) && performance.now() < timeout) {
      await new Promise(resolve => setImmediate(resolve));
      state = await request(path);
    }
    assert.equal(oddsStarted,true);
    assert.equal(state.state,'succeeded');
    const independent = await request(path+'/result');
    assert.equal(independent.matches[0].status,'predicted');
    assert.deepEqual(independent.matches[0].marketQuotes,[]);
  } finally {
    delayedOdds.resolve();
    await Promise.all(background);
  }

  await DB.prepare('DELETE FROM odds_collection_runs').run();
  const afterInput = Promise.withResolvers();
  env.oddsOutbound = async () => {
    await afterInput.promise;
    return Response.json(liveEvents);
  };
  onModelInput = async match => {
    assert.equal(match.prematchFacts.marketReference,undefined);
    t.mock.timers.setTime(now + 500);
    afterInput.resolve();
    for (let i = 0; i < 40; i++) {
      if ((await DB.prepare('SELECT status FROM odds_collection_runs').first())?.status === 'saved') return;
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.fail('Expected the late prices to be stored before the model finishes');
  };
  const lateTask = { ...hostedTask, id:crypto.randomUUID(), oddsKey };
  try {
    await request('/prediction-runs',lateTask,202);
    await background.at(-1);
    const [late] = (await request('/prediction-runs/'+lateTask.id+'/result')).matches;
    assert.equal(late.status,'predicted');
    assert.equal(late.facts.marketReference,undefined);
    assert.equal(late.dataAssessment.weights.find(item => item.id === 'marketReference').percent,0);
    assert.equal(late.marketQuotes[0].capturedAt,now + 500);
    assert.equal(late.marketQuotes[0].prices.away,2.44);
    const missing = late.dataAssessment.missing.filter(item => item.item === '实时国际胜平负赔率');
    assert.deepEqual(missing.map(item => item.scope),['model-odds']);
    assert.match(missing[0].reason,/模型资料截止/);
  } finally {
    afterInput.resolve();
    await Promise.all(background);
  }
});

test('official reschedule and club aliases support single and mixed prediction runs', async t => {
  const now = Date.parse('2026-11-28T17:00:00Z');
  t.mock.timers.enable({ apis:['Date'], now });
  const DB = await openLocalDatabase(':memory:');
  t.after(() => DB.close());
  const background = [];
  const generated = [];
  const modelInputs = [];
  const kickoff = '2026-11-29T12:00:00.000Z';
  const arsenalKickoff = '2026-11-29T16:30:00.000Z';
  const dortmundKickoff = '2026-11-29T18:30:00.000Z';
  const model = 'deepseek-ai/DeepSeek-V4.1-Flash';
  const oddsKey = 'fixture-odds-test-key';
  const fixtures = {
    'en.1': { name:'English Premier League 2026/27', matches:[
      { date:'2026-11-20', round:'Matchday 11', team1:'Everton FC', team2:'Chelsea FC', score:[1,0] },
      { date:'2026-11-22', round:'Matchday 11', team1:'Liverpool FC', team2:'Manchester United FC', score:[2,1] },
      { date:'2026-11-21', round:'Matchday 11', team1:'Arsenal FC', team2:'Fulham FC', score:[1,0] },
      { date:'2026-11-22', round:'Matchday 11', team1:'Manchester City FC', team2:'Chelsea FC', score:[2,1] },
      { date:'2026-11-28', round:'Matchday 12', team1:'Everton FC', team2:'Liverpool FC' },
      { date:'2026-11-28', round:'Matchday 12', team1:'Arsenal FC', team2:'Manchester City FC' },
      { date:'2026-11-28', round:'Matchday 12', team1:'Manchester United FC', team2:'Brentford FC' },
    ] },
    'de.1': { name:'Deutsche Bundesliga 2026/27', matches:[
      { date:'2026-11-29', round:'Matchday 11', team1:'Borussia Dortmund', team2:'Bayer 04 Leverkusen' },
    ] },
  };
  const date = '2026-11-29';
  const officialArsenal = {
    matchId:2043126, matchNumStr:'周日017', businessDate:date, matchDate:'2026-11-30', matchTime:'00:30:00',
    homeTeamAbbName:'阿森纳', awayTeamAllName:'曼彻斯特城',
    hhad:{ goalLine:'-1', goalLineValue:'-1.00', updateDate:date, updateTime:'00:55:10' },
  };
  const officialEverton = {
    matchId:2043116, matchNumStr:'周日007', matchDate:date, matchTime:'20:00',
    homeTeamAllName:'埃弗顿', awayTeamAbbName:'利物浦', hhad:{ goalLine:'+1' },
  };
  const officialDortmund = {
    matchId:2043128, matchNumStr:'周日019', matchDate:'2026-11-30', matchTime:'02:30:00',
    homeTeamAbbName:'多特蒙德', awayTeamAbbName:'勒沃库森',
    hhad:{ goalLine:'-0.75' },
  };
  const officialPayload = rows => ({ success:true, errorCode:'0', value:{
    matchInfoList:[{ matchNumDate:'261129', subMatchList:rows }],
  } });
  let officialCalls = 0;
  let providerCalls = 0;
  const token = 'superscore-token-available-on-server';
  const env = {
    DB, espnSoccerOutbound: reportsUnavailable, sofascoreOutbound: reportsUnavailable,
    async superscoreOutbound(url, options) {
      assert.equal(url.href,'https://api.superscore.cn/football/lottery/lotteryList?date=2026-11-29&classify=1');
      assert.equal(options.headers.token,token);
      providerCalls++;
      return Response.json({ success:true, data:[
        { matchId:31, matchCode:'017', time:Date.parse(arsenalKickoff)/1000,
          homeTeam:{ nameEn:'Arsenal FC' }, awayTeam:{ nameZh:'曼彻斯特城' }, handicap:'-2',
          spfOdds:[1.8,'3.4',4.1], rqspfOdds:[4.5,3.6,1.6], bfOdds:{ '2:1':'7.5' },
          zjqOdds:{ '3':'3.5' }, bqcOdds:{ '平/胜':'4.5' } },
        { matchId:32, matchCode:'周日019', time:Date.parse(dortmundKickoff),
          homeTeam:{ nameZh:'多特蒙德' }, awayTeam:{ nameZh:'勒沃库森' }, handicap:'-0.75',
          rqspfOdds:[1.5,3.4,6] },
      ] });
    },
    async sportteryOutbound(url,options) {
      assert.equal(url,'https://webapi.sporttery.cn/gateway/uniform/football/getMatchCalculatorV1.qry?channel=c');
      assert.equal(options.redirect,'manual');
      officialCalls++;
      return officialCalls === 1 ? Response.json(officialPayload([officialArsenal,officialEverton,officialDortmund]))
        : new Response(null,{ status:567 });
    },
    async fixtureOutbound(url) {
      const league = url.split('/').at(-1).slice(0,-5);
      return Response.json(fixtures[league]);
    },
    async archiveOutbound() { return new Response(null,{ status:503 }); },
    async oddsOutbound(url, options) {
      assert.equal(url.pathname,'/v4/sports/soccer_germany_bundesliga/odds');
      assert.equal(options.headers['x-api-key'],oddsKey);
      return Response.json([{
        id:'dortmund-leverkusen', sport_key:'soccer_germany_bundesliga', home_team:'Borussia Dortmund',
        away_team:'Bayer Leverkusen', commence_time:dortmundKickoff, bookmakers:[{
          key:'pinnacle', last_update:new Date(now-60_000).toISOString(), markets:[{
            key:'h2h', outcomes:[{ name:'Borussia Dortmund',price:2.1 },{ name:'Bayer Leverkusen',price:3.5 },{ name:'Draw',price:3.4 }],
          }],
        }],
      }]);
    },
    async openAIOutbound(url, options) {
      assert.equal(url,'https://api.siliconflow.cn/v1/chat/completions');
      const payload = JSON.parse(options.body);
      assert.equal(payload.model,model);
      assert.doesNotMatch(options.body,/fixture-(model|odds)-test-key/);
      const [match] = JSON.parse(payload.messages[1].content).matches;
      generated.push(match.matchId);
      modelInputs.push(match);
      const evidenceIds = match.evidence.filter(item => item.available).map(item => item.id);
      assert.equal(match.prematchFacts.jingcaiHandicap,undefined);
      assert.equal(match.prematchFacts.plays,undefined);
      assert.equal(match.prematchFacts.market,undefined);
      assert.ok(!evidenceIds.includes('odds'));
      return Response.json({ choices:[{ finish_reason:'stop', message:{ content:JSON.stringify({
        schemaVersion:2, predictions:[{ matchId:match.matchId, referenceScore:match.matchId === '周日017' ? [2,1] : [1,1], evidenceIds,
          explanation:'结合本站已有资料。', risk:'观察不确定性。' }],
      }) } }] });
    },
  };
  const request = async (path, body, status=200) => {
    const options = body === null ? { method:'POST' } : body
      ? { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body) } : {};
    const response = await worker.fetch(new Request('https://site.example/api'+path,options),env,{
      waitUntil(work) { background.push(work); },
    });
    const data = await response.json();
    assert.equal(response.status,status,JSON.stringify(data));
    return data;
  };
  const sales = [
    { number:'周日007', league:'英超', home:'埃弗顿', away:'利物浦', kickoff },
    { number:'周日017', league:'英超', home:'阿森纳', away:'曼城', kickoff:arsenalKickoff },
    { number:'周日019', league:'德甲', home:'多特蒙德', away:'勒沃库森', kickoff:dortmundKickoff },
    { number:'周日024', league:'英超', home:'曼联', away:'布伦特福德', kickoff },
  ];
  const importSchedule = matches => request('/sources/jingcai-schedule/import?date='+date,{ matches });
  let schedule = await importSchedule(sales);
  const predict = async (matchIds, marketKey) => {
    const id = crypto.randomUUID();
    await request('/prediction-runs',{ id, date, capturedAt:schedule.capturedAt, matchIds,
      credentials:{ provider:'siliconflow', key:'fixture-model-test-key', model },
      ...(marketKey && { oddsKey:marketKey }),
    },202);
    await background.at(-1);
    return request('/prediction-runs/'+id+'/result');
  };

  const legacySource = '/sources/jingcai-handicap?date='+date;
  await request(legacySource,null);
  const oddsOnly = await predict(['周日019'],oddsKey);
  assert.equal(oddsOnly.matches[0].status,'insufficient');
  assert.equal(oddsOnly.matches[0].marketQuotes[0].prices.away,3.5);
  assert.ok(oddsOnly.matches[0].dataAssessment.weights.every(item => item.percent === 0));
  assert.deepEqual(generated,[]);

  fixtures['de.1'].matches.push({
    date:'2026-11-22', round:'Matchday 10', team1:'Borussia Dortmund', team2:'Bayern München', score:[2,1],
  });
  await request('/sources/openfootball/import?league=de.1',fixtures['de.1']);
  const single = await predict(['周日019']);
  const [dortmund] = single.matches;
  assert.equal(dortmund.status,'predicted');
  assert.equal(dortmund.facts.kickoff,dortmundKickoff);
  assert.equal(dortmund.marketQuotes[0].source,'The Odds API');
  assert.equal(dortmund.marketQuotes[0].prices.away,3.5);
  assert.equal(dortmund.marketQuotes[0].capturedAt,now);
  assert.equal(dortmund.sample.model,model);
  assert.equal(dortmund.sample.metrics[1],null);
  assert.ok(dortmund.coverage.includes('三项让球数'));
  const { records } = await request('/history?mode=jingcai');
  assert.deepEqual(records.find(record => record.matches[0].status === 'predicted'),single);

  const batch = await predict(['周日007','周日017','周日024','周日019']);
  assert.deepEqual(batch.matches.map(match => [match.number,match.status]),[
    ['周日007','predicted'], ['周日017','predicted'], ['周日024','unmatched'], ['周日019','predicted'],
  ]);
  const derby = batch.matches[0];
  assert.equal(derby.facts.date,date);
  assert.equal(derby.facts.kickoff,kickoff);
  assert.equal(derby.facts.reschedule.originalDate,'2026-11-28');
  assert.equal(derby.facts.reschedule.kickoff,kickoff);
  assert.match(derby.facts.reschedule.source.url,/^https:\/\/www\.premierleague\.com\//);
  assert.deepEqual(derby.sample.evidence.find(item => item.id==='S04').value.reschedule,derby.facts.reschedule);
  assert.equal(derby.facts.home.daysSinceLastRecordedLeagueMatch,9);
  assert.equal(derby.sample.metrics[1],'让胜');
  const arsenal = batch.matches[1];
  assert.equal(arsenal.facts.date,date);
  assert.equal(arsenal.facts.kickoff,arsenalKickoff);
  assert.equal(arsenal.facts.reschedule.originalDate,'2026-11-28');
  assert.equal(arsenal.sample.metrics[1],'让平');
  assert.equal(arsenal.sample.jingcaiHandicap.line,-1);
  assert.equal(arsenal.sample.jingcaiHandicap.adjustedDifference,0);
  assert.equal(arsenal.sample.jingcaiHandicap.method,'official-fetch');
  assert.equal(arsenal.sample.jingcaiHandicap.capturedAt,now);
  assert.equal(arsenal.sample.jingcaiHandicap.updatedAt,Date.parse('2026-11-29T00:55:10+08:00'));

  t.mock.timers.setTime(now+301_000);
  assert.equal(officialCalls,1);
  await request(legacySource,null);
  const cached = await predict(['周日017']);
  assert.equal(cached.matches[0].sample.metrics[1],'让平');
  assert.equal(cached.matches[0].sample.jingcaiHandicap.capturedAt,now);
  const status = await request('/sources/jingcai-handicap?date='+date);
  assert.equal(status.lines,2);
  assert.match(status.issue,/HTTP 567/);
  assert.equal(officialCalls,2);

  const target = '/sources/jingcai-handicap/import?date='+date;
  await request(target,{ success:false },400);
  await request(target,officialPayload([{ ...officialArsenal, hhad:{ goalLine:'-1', goalLineValue:'+1.00' } }]),400);
  const imported = await request(target,officialPayload([
    { ...officialArsenal, hhad:{ goalLine:'-2' } },
    { ...officialEverton, matchTime:'20:01' },
    { ...officialDortmund, hhad:{ goalLine:'-1', updateDate:'2026-11-30', updateTime:'02:30' } },
  ]));
  assert.equal(imported.method,'file-import');
  t.mock.timers.setTime(now+302_000);
  const importedRun = await predict(['周日017','周日007','周日019']);
  assert.deepEqual(importedRun.matches.map(m => m.sample.metrics[1]),['让负',null,null]);
  assert.equal(importedRun.matches[0].sample.jingcaiHandicap.method,'file-import');
  assert.equal(importedRun.matches[0].sample.jingcaiHandicap.line,-2);
  assert.deepEqual((await request('/history?mode=jingcai')).records[0],importedRun);

  await request(target,officialPayload([officialArsenal,{ ...officialArsenal, matchId:2043199 }]));
  const ambiguous = await predict(['周日017']);
  assert.equal(ambiguous.matches[0].sample.metrics[1],null);
  assert.equal(ambiguous.matches[0].sample.jingcaiHandicap,undefined);

  schedule = await importSchedule([{ ...sales[0], kickoff:'2026-11-29T12:01:00.000Z' }]);
  const unverified = await predict(['周日007']);
  assert.equal(unverified.matches[0].status,'unmatched');
  assert.equal(unverified.matches[0].sample,undefined);
  assert.equal(generated.filter(n => n==='周日007').length,2);
  assert.equal(generated.filter(n => n==='周日017').length,4);

  env.JINGCAI_SUPERSCORE_TOKEN = token;
  schedule = await importSchedule(sales);
  const marketsPath = '/sources/jingcai-markets?date='+date;
  const priced = await request(marketsPath,null);
  assert.equal(priced.provider.state,'ready');
  assert.equal(providerCalls,1);
  const arsenalPrices = priced.matches.find(match => match.number === '周日017').plays;
  assert.deepEqual(arsenalPrices.result.prices,{ home:1.8,draw:3.4,away:4.1 });
  assert.deepEqual(arsenalPrices.handicap.prices,{ home:4.5,draw:3.6,away:1.6 });
  assert.deepEqual(arsenalPrices.score.prices,{ '2:1':7.5 });
  assert.deepEqual(arsenalPrices.goals.prices,{ '3':3.5 });
  assert.deepEqual(arsenalPrices.halfFull.prices,{ '平/胜':4.5 });
  const dortmundPrices = priced.matches.find(match => match.number === '周日019');
  assert.equal(dortmundPrices.plays.handicap,undefined);
  assert.equal(dortmundPrices.international[0].prices.away,3.5);
  assert.doesNotMatch(JSON.stringify(priced), new RegExp(token));

  const vendorRun = await predict(['周日017']);
  assert.equal(vendorRun.matches[0].sample.metrics[1],'让负');
  assert.equal(vendorRun.matches[0].sample.jingcaiHandicap.source.name,'百查数据');
  assert.equal(vendorRun.matches[0].plays.halfFull.prices['平/胜'],4.5);
  const reference = modelInputs.at(-1).prematchFacts.marketReference;
  assert.deepEqual(Object.keys(reference.plays),['result','handicap','score','goals','halfFull']);
  assert.deepEqual(reference, vendorRun.matches[0].facts.marketReference);
  assert.deepEqual(reference.plays.result.prices,{ home:1.8, draw:3.4, away:4.1 });
  assert.equal(reference.plays.handicap.line,-2);
  assert.equal(modelInputs.at(-1).analysisWeights.marketReference,2);
  assert.equal(arsenal.facts.marketReference,undefined);
  assert.equal(vendorRun.matches[0].dataAssessment.weights.reduce((sum,item) => sum + item.percent,0),100);
  const modelGaps = vendorRun.matches[0].dataAssessment.missing.filter(item => item.scope === 'model-odds');
  assert.match(modelGaps.find(item => item.item === '竞彩比分赔率').reason,/1\/31/);
  const missing = vendorRun.matches[0].dataAssessment.missing.filter(item => item.scope === 'market');
  assert.match(missing.find(item => item.item === '竞彩比分赔率').reason,/1\/31/);
  assert.match(missing.find(item => item.item === '竞彩总进球赔率').reason,/1\/8/);
  assert.match(missing.find(item => item.item === '竞彩半全场赔率').reason,/1\/9/);
  assert.equal(providerCalls,1);

  t.mock.timers.setTime(now+303_000);
  const uploadPath = '/sources/jingcai-markets/import?date='+date;
  const external = { date, source:'外部数据演示', includeSchedule:true };
  await request(uploadPath,{ ...external, matches:[{...sales[2],closed:false,plays:{handicap:{line:-0.75}}}] },400);
  await request(uploadPath,{ ...external, matches:[{...sales[1],plays:{handicap:{line:-1}}}] },400);
  await request(uploadPath,{ ...external, matches:[
    { ...sales[1], closed:false, plays:{ handicap:{ line:-1, prices:{ home:1.8, draw:3.2, away:3.5 } } } },
    { ...sales[2], closed:false, plays:{ result:{ home:2, draw:3, away:4 } } },
  ] });
  const combined = await request(marketsPath);
  assert.equal(combined.source.name,external.source);
  assert.equal(combined.matches[0].plays.handicap.source.name,external.source);
  assert.equal(combined.matches[0].plays.score.source.name,'百查数据');
  const fileRun = await request('/matches?mode=jingcai&date='+date);
  schedule = fileRun;
  const weekly = await worker.fetch(new Request('https://site.example/api/odds/weekly/import', {
    method:'POST', headers:{ 'Content-Type':'text/csv' },
    body:'Div,Date,Time,HomeTeam,AwayTeam,AvgH,AvgD,AvgA\nE0,29/11/2026,16:30,Arsenal,Man City,2.2,3.4,3.1',
  }),env);
  assert.equal(weekly.status,200);
  const [fileMatch] = (await predict(['周日017'])).matches;
  assert.equal(fileMatch.sample.metrics[1],'让平');
  assert.deepEqual(modelInputs.at(-1).prematchFacts.marketReference.weekly[0].prices,[2.2,3.4,3.1]);
  assert.deepEqual(fileMatch.facts.marketReference.weekly, fileMatch.weeklyQuotes);
});

test('a sale-source 403 preserves the cached schedule and flags dates without a snapshot', async t => {
  const now = Date.parse('2026-11-28T17:00:00Z');
  t.mock.timers.enable({ apis:['Date'], now });
  const DB = await openLocalDatabase(':memory:');
  t.after(() => DB.close());
  const date = '2026-11-29';
  const fetched = [];
  const env = {
    DB,
    async sportteryOutbound() { return new Response(null,{ status:503 }); },
    async jingcaiOutbound(url) {
      fetched.push(url);
      if (fetched.length > 1) return new Response(null,{ status:403 });
      return new Response('<h1>11月29日（周日）竞彩足球赛程赛果</h1>' +
        '<a>周日007 英超 11-29 20:00 埃弗顿 vs 利物浦</a>');
    },
  };
  const schedule = async (path,date) => {
    const response = await worker.fetch(new Request('https://site.example/api'+path+'&date='+date),env,{});
    assert.equal(response.status,200);
    return response.json();
  };
  const baseline = await schedule('/matches?mode=jingcai',date);
  assert.equal(baseline.matches.length,1);
  assert.equal(baseline.matches[0].open,true);
  t.mock.timers.setTime(now+121_000);
  const cached = await schedule('/matches?mode=jingcai',date);
  assert.match(cached.issue,/懂球帝.*403.*中国体育彩票竞彩计算器.*503/);
  assert.equal(cached.usingSavedSchedule,true);
  assert.equal(cached.capturedAt,baseline.capturedAt);
  assert.deepEqual(cached.matches,baseline.matches);
  assert.equal((await schedule('/sources/jingcai-schedule?view=upcoming',date)).issue,cached.issue);
  const missing = await schedule('/matches?mode=jingcai','2026-11-30');
  assert.match(missing.issue,/懂球帝.*403.*中国体育彩票竞彩计算器.*503/);
  assert.equal(missing.method,'unavailable');
  assert.equal(missing.capturedAt,null);
  assert.deepEqual(missing.matches,[]);
  assert.equal(fetched.length,3);
});
