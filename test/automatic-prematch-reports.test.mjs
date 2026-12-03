import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../dist/server/index.js';
import { openLocalDatabase } from '../scripts/local-db.mjs';

const date = '2026-11-30';
const baseTime = Date.parse(date + 'T14:00:00Z');
const italy = { id: '901', league: 'ita.1', file: 'it.1', competition: 'Italian Serie A',
  tournament: 23, kickoff: date + 'T14:45:00.000Z', sale: '意甲 11-30 22:45 国际米兰 vs 博洛尼亚',
  home: 'Internazionale', away: 'Bologna', number: '周一001' };
const spain = { id: '902', league: 'esp.1', file: 'es.1', competition: 'Spain Primera División',
  tournament: 8, kickoff: date + 'T20:00:00.000Z', sale: '西甲 12-01 04:00 皇家马德里 vs 塞维利亚',
  home: 'Real Madrid', away: 'Sevilla', number: '周一002' };
const england = { id: '903', league: 'eng.1', file: 'en.1', competition: 'English Premier League',
  tournament: 17, kickoff: date + 'T16:30:00.000Z', sale: '英超 12-01 00:30 诺丁汉森林 vs 考文垂',
  home: "Nott'm Forest", away: 'Coventry City', teams: ['Nottingham Forest FC', 'Coventry City FC'], number: '周一003' };
const germany = { id: '904', league: 'ger.1', file: 'de.1', competition: 'Deutsche Bundesliga',
  tournament: 35, kickoff: date + 'T19:30:00.000Z', sale: '德甲 12-01 03:30 拜仁慕尼黑 vs 美因茨',
  home: 'Bayern Munich', away: 'Mainz 05', teams: ['FC Bayern München', '1. FSV Mainz 05'], number: '周一004' };
const france = { id: '905', league: 'fra.1', file: 'fr.1', competition: 'French Ligue 1',
  tournament: 34, kickoff: date + 'T18:00:00.000Z', sale: '法甲 12-01 02:00 朗斯 vs 马赛',
  home: 'Lens', away: 'Marseille', teams: ['Racing Club de Lens', 'Olympique de Marseille'], number: '周一005' };
const firstEleven = ['Juan Alba', 'Alessio Neri', 'Simone Rossi', 'Franco Totti', 'Marco Vita', 'Enzo Silva',
  'Nico Verde', 'Omar Leone', 'Ivo Rio', 'Carlo Blanco', 'Renzo Bianchi'];
const key = 'mock-prematch-model-key';
const unavailable = () => new Response(null, { status: 503 });

function providerStatus(phase) {
  if (phase === 'live') return { state: 'in', name: 'STATUS_IN_PROGRESS', completed: false };
  if (phase === 'finished' || phase === 'conflict') return { state: 'post', name: 'STATUS_FULL_TIME', completed: true };
  return { state: 'pre', name: 'STATUS_SCHEDULED', completed: false };
}

function espnEvent(fixture, phase) {
  return { id: fixture.id, date: fixture.kickoff, competitions: [{
    id: fixture.id, date: fixture.kickoff, status: { type: providerStatus(phase) },
    competitors: [fixture.home, fixture.away].map((displayName, index) => ({
      homeAway: index ? 'away' : 'home', team: { id: String(Number(fixture.id) * 10 + index), displayName }, score: index ? '0' : '2',
    })),
  }] };
}

function sofascoreEventFixture(fixture, phase) {
  const [home, away] = fixture.teams ?? [fixture.home, fixture.away];
  return { id: Number(fixture.id), startTimestamp: Date.parse(fixture.kickoff) / 1000,
    tournament: { uniqueTournament: { id: fixture.tournament } }, homeTeam: { name: home }, awayTeam: { name: away },
    status: { type: phase === 'live' ? 'inprogress' : ['finished', 'conflict'].includes(phase) ? 'finished' : 'notstarted' },
    homeScore: { current: phase === 'conflict' ? 3 : 2 }, awayScore: { current: 0 },
  };
}

function story(fixture, headline, published, team) {
  return { headline, published, links: { web: { href: 'https://www.espn.com/soccer/story/_/id/' + fixture.id } },
    categories: team ? [{ type: 'team', teamId: team }] : [] };
}

async function environment(t, fixtures = [italy, spain]) {
  t.mock.timers.enable({ apis: ['Date'], now: baseTime });
  const DB = await openLocalDatabase(':memory:');
  t.after(() => DB.close());
  const background = [];
  const contacted = [];
  const model = [];
  let phase = 'prematch';
  const env = {
    DB, sportteryOutbound: unavailable, archiveOutbound: unavailable, fixtureMirrorOutbound: unavailable,
    openLigaSeasonOutbound: unavailable,
    jingcaiOutbound: async () => new Response('<h1>11月30日（周一）竞彩足球赛程赛果</h1>' +
      fixtures.map(fixture => '<a>' + fixture.number + ' ' + fixture.sale + '</a>').join('')),
    fixtureOutbound: async url => {
      const fixture = fixtures.find(item => url.endsWith('/' + item.file + '.json'));
      assert.ok(fixture, url);
      const [home, away] = fixture.teams ?? [fixture.home, fixture.away];
      return Response.json({ name: fixture.competition + ' 2026/27', matches: [
        { date: '2026-11-21', round: 'Matchday 12', team1: home, team2: 'Example FC', score: [1, 0] },
        { date: '2026-11-22', round: 'Matchday 12', team1: away, team2: 'Another FC', score: [1, 1] },
        { date, round: 'Matchday 13', team1: home, team2: away },
      ] });
    },
    async sofascoreOutbound(url, options) {
      contacted.push(url);
      assert.equal(options.redirect, 'manual');
      if (['outage', 'refresh'].includes(phase)) return unavailable();
      if (url.includes('/scheduled-events/')) {
        const events = fixtures.flatMap(fixture => {
          const event = sofascoreEventFixture(fixture, phase);
          return [event, { ...event, id: event.id + 1000, tournament: { uniqueTournament: { id: 999 } } },
            { ...event, id: event.id + 2000, startTimestamp: event.startTimestamp + 60 }];
        });
        return Response.json({ events });
      }
      if (phase === 'empty') return new Response(null, { status: 404 });
      const fixture = fixtures.find(item => url.endsWith('/' + item.id + '/lineups'));
      assert.ok(fixture, url);
      if (fixture === spain) return unavailable();
      const absence = fixture === germany ? { reason: 14, description: 'Ankle injury' } : { reason: 'Suspension' };
      return Response.json({ confirmed: true, home: {
        players: [...firstEleven.map(name => ({ player: { name }, substitute: false })),
          { player: { name: 'Bench Player' }, substitute: true }],
        missingPlayers: [{ player: { name: 'João Silva' }, type: 'missing', ...absence },
          { player: { name: 'Only Rumor' }, type: 'unknown' }],
      }, away: { players: (fixture === italy ? firstEleven.slice(0, 10) : firstEleven)
        .map(name => ({ player: { name }, substitute: false })) } });
    },
    async espnSoccerOutbound(url) {
      contacted.push(url);
      if (phase === 'outage') return unavailable();
      const fixture = fixtures.find(item => url.includes('/' + item.league + '/'));
      assert.ok(fixture, url);
      const event = espnEvent(fixture, phase);
      if (url.includes('/scoreboard?')) {
        assert.match(url, /dates=20261129-20261201/);
        return Response.json({ events: [event] });
      }
      if (phase === 'empty') return Response.json(url.includes('/news?') ? { headlines: [] } : { header: event });
      if (phase === 'news-outage') return url.includes('/news?') ? unavailable() : Response.json({ header: event });
      if (url.includes('/news?')) return Response.json({ headlines: [
        story(fixture, 'Regional headline to exclude', date + 'T13:00:00Z', '50000'),
        story(fixture, 'Best bets and odds', date + 'T13:55:00Z', Number(fixture.id) * 10),
        story(fixture, 'Article after kickoff', date + 'T21:00:00Z', Number(fixture.id) * 10),
        story(fixture, 'Local club appointed a new captain', date + 'T13:05:00Z', Number(fixture.id) * 10),
      ] });
      assert.match(url, new RegExp('summary\\?event=' + fixture.id + '$'));
      return Response.json({ header: event,
        rosters: phase === 'refresh' ? [] : [{ team: { id: Number(fixture.id) * 10 }, confirmed: false,
          roster: firstEleven.slice().reverse().map(displayName => ({ starter: true, athlete: { displayName } })) }],
        injuries: fixture === spain ? [{ team: { id: 9021 }, injuries: [
          { athlete: { displayName: 'Lucas Pérez' }, status: 'Questionable', type: { description: 'Ankle' } },
        ] }] : [],
        article: story(fixture, phase === 'refresh' ? 'Updated match preview' : 'Match preview and coach comments',
          phase === 'refresh' ? date + 'T14:01:00Z' : date + 'T13:30:00Z'),
      });
    },
    async openAIOutbound(url, options) {
      assert.equal(url, 'https://api.deepseek.com/chat/completions');
      assert.equal(options.headers.Authorization, 'Bearer ' + key);
      const input = JSON.parse(JSON.parse(options.body).messages[1].content);
      const [match] = input.matches;
      assert.ok(!JSON.stringify(input).includes(key));
      assert.doesNotMatch(JSON.stringify(input), /Best bets|Article after kickoff|Regional headline|Bench Player|Only Rumor|collection|source_failed/);
      assert.equal(match.prematchFacts.market, undefined);
      model.push(match);
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
        schemaVersion: 2, predictions: [{ matchId: match.matchId, referenceScore: [2, 0],
          explanation: '参考已核对的球队资料。', risk: '资料覆盖随来源更新时间变化。',
          evidenceIds: match.evidence.filter(item => item.available).map(item => item.id),
        }],
      }) } }] });
    },
  };
  async function request(path, input, expected = 200) {
    const options = input === true ? { method: 'POST' } : input ? {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    } : {};
    const response = await worker.fetch(new Request('https://site.example/api' + path, options), env,
      { waitUntil: work => background.push(work) });
    const data = await response.json();
    assert.equal(response.status, expected, JSON.stringify(data));
    return data;
  }
  async function predict(...matchIds) {
    const schedule = await request('/matches?mode=jingcai&date=' + date);
    const id = crypto.randomUUID();
    await request('/prediction-runs', { id, date, capturedAt: schedule.capturedAt, matchIds,
      credentials: { provider: 'deepseek', key, model: 'deepseek-chat' } }, 202);
    await background.at(-1);
    return request('/prediction-runs/' + id + '/result');
  }
  return { DB, contacted, model, request, predict, setPhase: value => { phase = value; } };
}

test('new fixtures collect and freeze both sources for the selected teams and return verified post-match feedback', async t => {
  const { DB, contacted, model, request, predict, setPhase } = await environment(t);
  const initial = await predict(italy.number, spain.number);
  const [first, second] = initial.matches;
  assert.deepEqual(initial.matches.map(match => match.status), ['predicted', 'predicted']);
  assert.deepEqual(first.facts.reports.entries.find(entry => entry.kind === 'lineup').players, firstEleven);
  assert.equal(first.facts.reports.entries.find(entry => entry.kind === 'lineup').status, 'confirmed');
  assert.ok(first.facts.reports.entries.some(entry => entry.kind === 'injury' && entry.summary.includes('停赛')));
  assert.ok(first.facts.reports.entries.some(entry => entry.kind === 'news' && entry.side === 'match' && entry.source.publishedAt));
  assert.equal(second.facts.reports.entries.find(entry => entry.kind === 'lineup').status, 'projected');
  assert.ok(second.facts.reports.entries.some(entry => entry.kind === 'injury' && entry.summary.includes('出战成疑')));
  assert.equal(second.collection.feeds.find(feed => feed.name === 'Sofascore').state, 'failed');
  assert.equal(contacted.filter(url => url.includes('/scheduled-events/')).length, 1);
  const italianInput = model.find(match => match.matchId === italy.number);
  assert.deepEqual(first.facts, italianInput.prematchFacts);
  assert.deepEqual(italianInput.analysisWeights, { teamForm: 23, teamStrength: 15, lineups: 22, absences: 17, news: 23 });
  assert.deepEqual(first.dataAssessment.weights.filter(item => item.percent > 0).map(item => item.percent), Object.values(italianInput.analysisWeights));
  assert.deepEqual(first.dataAssessment.weights.map(item => item.coverage), [20, 20, 50, 50, 100, 0]);
  assert.deepEqual(italianInput.prematchFacts.standings, {
    resultThrough: '2026-11-22', rankedTeams: 4, teamsInSource: 4,
    home: { rank: 1, points: 3, played: 1 }, away: { rank: 2, points: 1, played: 1 },
  });
  assert.match(first.dataAssessment.missing.find(item => item.item === '主队赛季实力样本').reason, /1 场/);
  assert.equal(italianInput.dataAssessment, undefined);
  assert.ok(second.dataAssessment.missing.some(item => item.item === '主队确认首发' && item.reason.includes('预计首发')));
  assert.equal(second.dataAssessment.weights.find(item => item.id === 'lineups').coverage, 25);
  assert.ok(first.dataAssessment.missing.some(item => item.item === '球员个人表现' && item.reason.includes('尚未接入')));
  assert.ok(first.sample.evidence.some(item => item.id === 'auto-lineup-home' && item.used));
  const stored = await DB.prepare('SELECT raw_json,normalized_json FROM source_snapshots WHERE id=?').bind(first.collection.id).first();
  assert.equal(JSON.parse(stored.raw_json).length, 2);
  assert.deepEqual(JSON.parse(stored.normalized_json).matches, first.collection.matches);

  const calls = contacted.length;
  const again = await predict(italy.number);
  assert.equal(contacted.length, calls);
  assert.equal(again.matches[0].collection.state, 'cached');
  setPhase('refresh');
  t.mock.timers.setTime(baseTime + 120_000);
  const updated = (await predict(italy.number)).matches[0];
  assert.ok(updated.facts.reports.entries.some(entry => entry.summary === 'Updated match preview'));
  assert.deepEqual(updated.facts.reports.entries.find(entry => entry.kind === 'lineup'), first.facts.reports.entries.find(entry => entry.kind === 'lineup'));
  assert.deepEqual(updated.facts.reports.entries.find(entry => entry.kind === 'injury'), first.facts.reports.entries.find(entry => entry.kind === 'injury'));

  const feedback = '/prediction-runs/' + initial.taskId + '/feedback';
  const prior = await request(feedback, true);
  assert.deepEqual(prior.matches.map(match => match.reason), ['pending', 'pending']);
  setPhase('live');
  t.mock.timers.setTime(Date.parse(italy.kickoff) + 35 * 60_000);
  const live = await request(feedback, true);
  assert.equal(live.matches[0].reason, 'awaiting_final');
  assert.equal(live.matches[0].actual, undefined);
  setPhase('finished');
  t.mock.timers.setTime(Date.parse(italy.kickoff) + 3 * 60 * 60_000);
  const finished = await request(feedback, true);
  assert.deepEqual(finished.matches[0].actual.score, [2, 0]);
  assert.equal(finished.matches[0].model.hit, true);
  assert.equal(finished.matches[0].reason, 'missing_market');
  assert.equal(finished.matches[0].actual.source, 'Sofascore');
  assert.equal(finished.matches[1].reason, 'pending');
  setPhase('conflict');
  t.mock.timers.setTime(Date.parse(spain.kickoff) + 3 * 60 * 60_000);
  const disputed = await request(feedback, true);
  assert.equal(disputed.matches[1].reason, 'disputed_result');
  assert.equal(disputed.matches[1].actual, undefined);
  const history = await request('/history?mode=jingcai');
  const index = history.records.findIndex(record => record.taskId === initial.taskId);
  assert.deepEqual(history.settlements.byRecord[index][0].actual.score, [2, 0]);
  assert.deepEqual(await request('/prediction-runs/' + initial.taskId + '/result'), initial);
});

test('outages and unpublished information use distinct feedback and keep predictions available', async t => {
  const { predict, setPhase } = await environment(t);
  setPhase('outage');
  const result = await predict(italy.number);
  const [match] = result.matches;
  assert.equal(match.status, 'predicted');
  assert.deepEqual(match.collection.categories.map(item => item.state), ['unavailable', 'unavailable', 'unavailable']);
  assert.ok(match.collection.feeds.every(feed => feed.issues[0].includes('503')));
  assert.equal(match.facts.reports, undefined);
  assert.ok(match.facts.home.recent.length > 0);
  assert.deepEqual(match.dataAssessment.weights.map(item => item.percent), [62, 38, 0, 0, 0, 0]);
  assert.match(match.dataAssessment.missing.find(item => item.item === '主队首发').reason, /请求失败.*503/);
  assert.match(match.dataAssessment.missing.find(item => item.item === '主队赛前新闻').reason, /ESPN.*503/);
  assert.doesNotMatch(match.dataAssessment.missing.find(item => item.item === '主队赛前新闻').reason, /Sofascore/);
  setPhase('empty');
  const unpublished = (await predict(spain.number)).matches[0];
  assert.equal(unpublished.status, 'predicted');
  assert.deepEqual(unpublished.collection.categories.map(item => item.state), ['unverified', 'unpublished', 'unverified']);
  assert.equal(unpublished.facts.reports, undefined);
  assert.match(unpublished.dataAssessment.missing.find(item => item.item === '主队首发').reason, /尚无可核对/);
});

test('all five leagues can collect reports, predict and settle in the same run', async t => {
  const added = [england, france, germany];
  const fixtures = [...added, italy, spain];
  const { DB, contacted, model, request, predict, setPhase } = await environment(t, fixtures);
  const schedule = await request('/matches?mode=jingcai&date=' + date);
  const addedIds = new Set(added.map(fixture => fixture.number));
  await request('/sources/jingcai-markets/import?date=' + date, {
    date, source: '赛前测试报价',
    matches: schedule.matches.filter(match => addedIds.has(match.number)).map(match => ({
      ...match, plays: { result: { home: 1.8, draw: 3.6, away: 4.5 } },
    })),
  });
  const record = await predict(...fixtures.map(fixture => fixture.number));
  assert.deepEqual(record.matches.map(match => match.number), fixtures.map(fixture => fixture.number));
  assert.ok(record.matches.every(match => match.status === 'predicted'));
  assert.equal(contacted.filter(url => url.includes('/scheduled-events/')).length, 1);

  for (const [index, fixture] of added.entries()) {
    const match = record.matches[index];
    assert.deepEqual(match.collection.matches, [{ name: 'Sofascore', id: fixture.id }, { name: 'ESPN', id: fixture.id }]);
    assert.ok(match.collection.feeds.every(feed => feed.state === 'ready'));
    assert.deepEqual(match.collection.categories.map(item => item.state), ['available', 'available', 'available']);
    const reports = match.facts.reports.entries;
    assert.deepEqual(reports.filter(entry => entry.kind === 'lineup').map(entry => [entry.side, entry.status, entry.players.length]),
      [['home', 'confirmed', 11], ['away', 'confirmed', 11]]);
    assert.match(reports.find(entry => entry.kind === 'injury').summary, fixture === germany ? /伤病或身体原因/ : /停赛/);
    assert.ok(reports.some(entry => entry.kind === 'news' && entry.source.name === 'ESPN' && entry.source.publishedAt));
    const snapshot = await DB.prepare('SELECT raw_json,normalized_json FROM source_snapshots WHERE id=?')
      .bind(match.collection.id).first();
    assert.deepEqual(JSON.parse(snapshot.raw_json), match.collection.feeds);
    assert.deepEqual(JSON.parse(snapshot.normalized_json).entries, reports);
    const input = model.find(item => item.matchId === fixture.number);
    assert.deepEqual(input.prematchFacts, match.facts);
    assert.equal(input.prematchFacts.standings.home.points, 3);
    assert.equal(input.prematchFacts.marketReference.plays.result.prices.home, 1.8);
    assert.ok(['lineups', 'absences', 'news', 'marketReference'].every(field => input.analysisWeights[field] > 0));
  }

  setPhase('finished');
  t.mock.timers.setTime(Date.parse(date + 'T23:00:00Z'));
  const result = await request('/prediction-runs/' + record.taskId + '/feedback', true);
  for (const match of result.matches.slice(0, added.length)) {
    assert.deepEqual(match.actual.score, [2, 0]);
    assert.equal(match.actual.source, 'Sofascore');
    assert.equal(match.model.hit, true);
    assert.equal(match.market.hit, true);
  }
  assert.deepEqual(await request('/prediction-runs/' + record.taskId + '/result'), record);
});

test('an unreachable news feed reports the failure and retries while keeping other reports usable', async t => {
  const { predict, setPhase } = await environment(t, [england]);
  setPhase('news-outage');
  const [partial] = (await predict(england.number)).matches;
  assert.equal(partial.status, 'predicted');
  assert.equal(partial.collection.feeds.find(feed => feed.name === 'ESPN').state, 'partial');
  assert.deepEqual(partial.collection.categories.map(item => item.state), ['available', 'available', 'unavailable']);
  assert.match(partial.dataAssessment.missing.find(item => item.item === '主队赛前新闻').reason, /ESPN.*503/);
  assert.equal(partial.dataAssessment.weights.find(item => item.id === 'news').percent, 0);
  setPhase('prematch');
  t.mock.timers.setTime(baseTime + 91_000);
  const [recovered] = (await predict(england.number)).matches;
  assert.notEqual(recovered.collection.id, partial.collection.id);
  assert.equal(recovered.collection.categories.find(item => item.kind === 'news').state, 'available');
  assert.ok(recovered.facts.reports.entries.some(entry => entry.kind === 'news'));
  assert.ok(recovered.dataAssessment.weights.find(item => item.id === 'news').percent > 0);
});
