const demoResults = [
  {
    metrics: ['主胜', '让平（主队 −1 球）', '2–1', '偏多（3 球或以上）'],
    basis: '示例设定主队进攻占优，客队仍有反击得分机会。',
    risk: '示例比分只领先一球，主胜与让球结果可能不同。',
  },
  {
    metrics: ['平局', '让负（主队 −1 球）', '1–1', '偏少（0–2 球）'],
    basis: '示例设定两队实力接近，得分机会相当。',
    risk: '若一方早早进球，比赛节奏和总进球方向可能变化。',
  },
  {
    metrics: ['客胜', '让平（主队 +1 球）', '0–1', '偏少（0–2 球）'],
    basis: '示例设定客队防守更稳，并有小比分取胜机会。',
    risk: '比分差距较小，定位球或失误可能改变方向。',
  },
];
const demoDays = [
  [
    { league: '北区联赛', time: '19:30', home: '青岚城', away: '云桥联' },
    { league: '海湾杯', time: '21:00', home: '滨海竞技', away: '东港FC' },
    { league: '北区联赛', time: '22:15', home: '松原体育', away: '北岭队' },
  ],
  [
    { league: '南区联赛', time: '18:45', home: '白石城', away: '河谷联' },
    { league: '海湾杯', time: '20:30', home: '灯塔FC', away: '西湾竞技' },
  ],
];

const taskDurationMs = 3200;
const taskTimeoutMs = 6500;
const maxAttempts = 3;
const timeoutMessage = '模拟分析超过服务端时限。';
const timestamp = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
});
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const reply = (data, status = 200) => Response.json(data, { status, headers });
const error = (message, status) => reply({ error: message }, status);

async function readPageApiCredentials(request) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return null;
  try {
    const input = JSON.parse(await readSourceText(request.body, 'API 配置', 4096));
    const key = typeof input?.key === 'string' ? input.key.trim() : '';
    return /^[\x21-\x7e]{1,1024}$/.test(key) ? { ...input, key } : null;
  } catch {
    return null;
  }
}

function beijingDays(now) {
  return [now, now + 86_400_000].map(day => timestamp.format(day));
}

function validDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(date + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

const legacyStrategyId = 'demo-v1.0';

async function fixtures(db, date, day) {
  if (!demoDays[day]) return [];
  const weekday = '日一二三四五六'[new Date(date + 'T00:00:00Z').getUTCDay()];
  const select = db.prepare(`
    SELECT m.id AS storageId, m.slot AS id, m.number, m.kickoff, c.name AS league, h.name AS home, a.name AS away
    FROM matches m JOIN competitions c ON c.id = m.competition_id
    JOIN teams h ON h.id = m.home_team_id JOIN teams a ON a.id = m.away_team_id
    WHERE m.fixture_date = ? AND m.demo_day = ? ORDER BY m.slot
  `).bind(date, day);
  let { results } = await select.all();
  if (results.length === 0) {
    const addCompetition = 'INSERT INTO competitions (name) VALUES (?) ON CONFLICT (name) DO NOTHING';
    const addTeam = 'INSERT INTO teams (name) VALUES (?) ON CONFLICT (name) DO NOTHING';
    const statements = demoDays[day].flatMap((match, index) => [
      db.prepare(addCompetition).bind(match.league),
      db.prepare(addTeam).bind(match.home),
      db.prepare(addTeam).bind(match.away),
      db.prepare(`
        INSERT INTO matches (fixture_date, demo_day, slot, number, kickoff, competition_id, home_team_id, away_team_id)
        VALUES (?, ?, ?, ?, ?, (SELECT id FROM competitions WHERE name = ?),
          (SELECT id FROM teams WHERE name = ?), (SELECT id FROM teams WHERE name = ?))
        ON CONFLICT (fixture_date, demo_day, slot) DO NOTHING
      `).bind(date, day, index + 1, '周' + weekday + String(index + 1).padStart(3, '0'),
        date + 'T' + match.time + ':00+08:00', match.league, match.home, match.away),
    ]);
    await db.batch(statements);
    ({ results } = await select.all());
  }
  return results;
}

function taskStatus(task, now) {
  if (!task.state) {
    const elapsed = (task.cancelled_at ?? now) - task.created_at;
    const progress = Math.max(0, Math.min(100, Math.floor(elapsed * 100 / (task.ready_at - task.created_at))));
    const state = progress < 100 ? 'running' : task.scenario === 'success' ? 'succeeded' : 'failed';
    return { state: task.cancelled_at !== null ? 'cancelled' : state, progress };
  }
  const elapsed = now - (task.started_at ?? now);
  const progress = task.state === 'succeeded' ? 100 : task.state === 'running'
    ? Math.max(0, Math.min(95, Math.floor(elapsed * 100 / taskDurationMs))) : 0;
  return {
    state: task.state, progress, attempt: task.attempt,
    canRetry: ['failed', 'timed_out'].includes(task.state) && task.attempt < maxAttempts,
    error: task.error_code ? { code: task.error_code, message: task.error_message } : null,
  };
}

const getTask = (db, id) => db.prepare('SELECT * FROM prediction_tasks WHERE id = ?').bind(id).first();

async function expireTask(db, id, now) {
  await db.prepare(`
    UPDATE prediction_tasks SET state = 'timed_out', completed_at = ?, error_code = 'timeout', error_message = ?
    WHERE id = ? AND state IN ('queued', 'running') AND deadline_at <= ?
  `).bind(now, timeoutMessage, id, now).run();
}

async function listTaskMatches(db, id) {
  const { results } = await db.prepare(`
    SELECT m.id AS storageId, m.slot AS id, r.position, m.kickoff, c.name AS league, h.name AS home, a.name AS away
    FROM prediction_task_matches r JOIN matches m ON m.id = r.match_id
    JOIN competitions c ON c.id = m.competition_id
    JOIN teams h ON h.id = m.home_team_id JOIN teams a ON a.id = m.away_team_id
    WHERE r.task_id = ? ORDER BY r.position
  `).bind(id).all();
  return results;
}

async function runTask(db, id) {
  try {
    const started = Date.now();
    const claim = await db.prepare(`
      UPDATE prediction_tasks SET state = 'running', started_at = ?
      WHERE id = ? AND state = 'queued' AND deadline_at > ?
    `).bind(started, id, started).run();
    if (!claim.meta.changes) {
      await expireTask(db, id, started);
      return;
    }
    const task = await getTask(db, id);
    const matches = await listTaskMatches(db, id);
    let samples;
    if (task.strategy_id === legacyStrategyId) {
      const delay = task.run_mode === 'timeout'
        ? Math.max(0, task.deadline_at - Date.now()) + 50 : taskDurationMs;
      await new Promise(resolve => setTimeout(resolve, delay));
      if (Date.now() >= task.deadline_at) {
        await expireTask(db, id, Date.now());
        return;
      }
      if (task.run_mode === 'failure') throw new PredictionError('demo_failure', '模拟分析失败。');
      samples = matches.map(match => demoResults[match.id - 1]);
    } else {
      samples = await analyzePredictionTask(task, matches);
    }
    const completed = Date.now();
    if (completed >= task.deadline_at) {
      await expireTask(db, id, completed);
      return;
    }
    const statements = [db.prepare(`
      UPDATE prediction_tasks SET state = 'succeeded', completed_at = ?, ready_at = ? WHERE id = ? AND state = 'running'
    `).bind(completed, completed, id)];
    for (const [index, match] of matches.entries()) {
      statements.push(db.prepare(`
        INSERT INTO prediction_results (task_id, match_id, position, sample_json)
        SELECT id, ?, ?, ? FROM prediction_tasks WHERE id = ? AND state = 'succeeded' AND completed_at = ?
      `).bind(match.storageId, match.position, JSON.stringify(samples[index]), id, completed));
    }
    await db.batch(statements);
  } catch (failure) {
    const now = Date.now();
    const known = failure instanceof PredictionError;
    if (!known) console.error('Background task failed', id, failure);
    if (known && failure.code === 'timeout') {
      await expireTask(db, id, now);
      return;
    }
    await db.prepare(`
      UPDATE prediction_tasks SET state = 'failed', completed_at = ?, error_code = ?, error_message = ?
      WHERE id = ? AND state IN ('queued', 'running')
    `).bind(now, known ? failure.code : 'worker_error',
      known ? failure.message : '后台执行失败，可重试。', id).run();
  }
}

async function enqueueTask(db, ctx, date, mode, matches, parent = null) {
  const id = crypto.randomUUID();
  const now = Date.now();
  const attempt = parent ? parent.attempt + 1 : 1;
  const legacy = parent?.strategy_id === legacyStrategyId;
  const strategyId = legacy ? legacyStrategyId : engineVersion;
  const providerId = legacy ? null : mockDescriptor.id;
  const modelId = legacy ? null : mockDescriptor.model;
  const statements = [
    db.prepare('INSERT INTO strategy_versions (id, label) VALUES (?, ?) ON CONFLICT (id) DO NOTHING')
      .bind(strategyId, legacy ? '演示 v1.0' : '演示引擎 v1.1'),
    db.prepare(`
      INSERT INTO prediction_tasks (id, fixture_date, strategy_id, scenario, created_at, ready_at, state, run_mode, deadline_at, retry_of, attempt, provider_id, model_id, provider_scenario)
      VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (retry_of) DO NOTHING
    `).bind(id, date, strategyId, mode === 'success' ? 'success' : 'failure',
      now, now + taskDurationMs, mode === 'invalid' ? 'failure' : mode, now + taskTimeoutMs,
      parent?.id ?? null, attempt, providerId, modelId, legacy ? null : mode),
  ];
  for (const [position, match] of matches.entries()) {
    statements.push(db.prepare(`
      INSERT INTO prediction_task_matches (task_id, match_id, position)
      SELECT id, ?, ? FROM prediction_tasks WHERE id = ?
    `).bind(match.storageId, position, id));
  }
  const [, inserted] = await db.batch(statements);
  if (!inserted.meta.changes) {
    const existing = await db.prepare('SELECT * FROM prediction_tasks WHERE retry_of = ?').bind(parent.id).first();
    return { id: existing.id, ...taskStatus(existing, Date.now()) };
  }
  ctx.waitUntil(runTask(db, id).catch(failure => console.error('Could not persist background error', id, failure)));
  return { id, state: 'queued', progress: 0, attempt };
}

async function loadResults(db, tasks) {
  if (!tasks.length) return [];
  const ids = tasks.map(task => task.id);
  const { results } = await db.prepare(`
    SELECT r.task_id, m.number, r.sample_json, h.name AS home, a.name AS away
    FROM prediction_results r JOIN matches m ON m.id = r.match_id
    JOIN teams h ON h.id = m.home_team_id JOIN teams a ON a.id = m.away_team_id
    WHERE r.task_id IN (${ids.map(() => '?').join(', ')}) ORDER BY r.position
  `).bind(...ids).all();
  const matchesByTask = new Map(ids.map(id => [id, []]));
  for (const match of results) {
    matchesByTask.get(match.task_id).push({
      number: match.number,
      teams: match.home + '（主） 对 ' + match.away + '（客）',
      sample: JSON.parse(match.sample_json),
    });
  }
  return tasks.map(task => ({
    date: task.fixture_date,
    generatedAt: new Date(task.ready_at).toISOString(),
    demo: true,
    matches: matchesByTask.get(task.id),
  }));
}

function methodNotAllowed(method) {
  return Response.json({ error: '不支持此请求方法。' }, { status: 405, headers: { ...headers, Allow: method } });
}

async function handle(request, env, ctx) {
  const { pathname, searchParams } = new URL(request.url);
  const { method } = request;
  const now = Date.now();
  const [today, tomorrow] = beijingDays(now);
  if (env?.publicPreview && method !== 'GET') return error('公开预览仅开放数据浏览。', 403);
  if (pathname === '/') {
    if (method !== 'GET') return methodNotAllowed('GET');
    const page = env?.publicPreview
      ? html.replace('<html lang="zh-CN">', '<html lang="zh-CN" data-public-preview>') : html;
    return new Response(page, { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } });
  }
  const db = env?.DB;
  if ((method === 'POST' || method === 'DELETE') && request.headers.get('Sec-Fetch-Site') === 'cross-site') {
    return error('请从站点内发起请求。', 403);
  }
  if (pathname === '/api/health') {
    if (method !== 'GET') return methodNotAllowed('GET');
    await db.prepare('SELECT status FROM odds_collection_runs LIMIT 1').first();
    return reply({ status: 'ok', version: appVersion, stage: 'engine', database: 'ok', demo: true });
  }
  if (pathname === '/api/sources/openligadb') {
    if (method === 'GET') return reply(await readOpenLiga(db));
    if (method === 'POST') return reply(await collectOpenLiga(db, now, env.outbound ?? ((url, options) => fetch(url, options))));
    return methodNotAllowed('GET, POST');
  }
  if (pathname === '/api/sources/openligadb/browser') {
    if (method !== 'POST') return methodNotAllowed('POST');
    if (request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json') {
      return error('采集请求需要 JSON 格式。', 415);
    }
    const body = await request.text();
    if (body.length > 190_000) return error('采集数据超过大小限制。', 413);
    let input;
    try { input = JSON.parse(body); } catch { return error('采集数据格式无效。', 400); }
    if (input?.action === 'claim') return reply({ ticket: await claimBrowserOpenLiga(db, now) });
    if (input?.action !== 'save') return error('采集操作无效。', 400);
    if (!await saveBrowserOpenLiga(db, now, input)) return error('浏览器采集凭证已过期。', 409);
    return reply(await readOpenLiga(db));
  }
  if (pathname === '/api/sources/jingcai-schedule') {
    if (method !== 'GET') return methodNotAllowed('GET');
    const date = searchParams.get('date') ?? today;
    if (!validDate(date)) return error('受注日期无效。',400);
    return reply(await loadJingcaiSchedule(db,date,now,env));
  }
  if (pathname === '/api/sources/jingcai-schedule/import') {
    if (method !== 'POST') return methodNotAllowed('POST');
    if (searchParams.get('format') === 'sporttery') {
      return importSportterySchedule(db,searchParams.get('date'),request);
    }
    if (searchParams.get('format') === 'compared') {
      return importComparedSchedule(db,searchParams.get('date'),request);
    }
    return importJingcaiSchedule(db,searchParams.get('date'),request);
  }
  if (pathname === '/api/sources/jingcai-markets' || pathname === '/api/sources/jingcai-markets/import') {
    const date = searchParams.get('date') ?? today;
    if (!validDate(date)) return error('受注日期无效。',400);
    if (pathname.endsWith('/import')) return method === 'POST' ? importJingcaiMarkets(db,date,request) : methodNotAllowed('POST');
    if (!['GET','POST'].includes(method)) return methodNotAllowed('GET, POST');
    const [schedule] = await Promise.all([
      loadJingcaiSchedule(db,date,now,env),
      method === 'POST' ? refreshSuperscoreMarkets(db,date,now,env) : null,
    ]);
    return reply(await jingcaiMarketView(db,schedule,env,Date.now(),method === 'POST'));
  }
  if (pathname === '/api/sources/jingcai-handicap' || pathname === '/api/sources/jingcai-handicap/import') {
    const date = searchParams.get('date') ?? today;
    if (!validDate(date)) return error('受注日期无效。',400);
    if (pathname.endsWith('/import')) {
      return method === 'POST' ? importJingcaiHandicaps(db,date,request) : methodNotAllowed('POST');
    }
    if (method === 'GET') return reply(jingcaiHandicapStatus(await readJingcaiHandicaps(db,date)));
    if (method === 'POST') return reply(jingcaiHandicapStatus(await refreshJingcaiHandicaps(db,date,now,
      env.sportteryOutbound ?? fetchModelProvider)));
    return methodNotAllowed('GET, POST');
  }
  if (pathname === '/api/sources/openfootball' || pathname === '/api/sources/openfootball/import') {
    const league = searchParams.get('league') ?? 'en.1';
    const view = searchParams.get('view') ?? 'upcoming';
    if (!fixtureLeagues.has(league) || !['upcoming','results'].includes(view)) return error('联赛或赛程筛选无效。',400);
    const season = europeanLeagueSeason(now);
    const source = footballFixtureSource(season,league);
    if (pathname.endsWith('/import')) return method === 'POST'
      ? importFootballFixtures(db,request,source,season,view,now) : methodNotAllowed('POST');
    if (method === 'GET') return reply(await readFootballFixtures(db,source,view,now));
    if (method === 'POST') return reply(await refreshFootballFixtures(db,source,view,now,env));
    return methodNotAllowed('GET, POST');
  }
  if (pathname === '/api/sources/openfootball/trial') {
    if (method !== 'POST') return methodNotAllowed('POST');
    return runFootballFixtureTrial(db, searchParams, today, now, env, request);
  }
  if (pathname === '/api/sources/jingcai-reports') {
    return jingcaiFixtureReports(db,searchParams,request,now);
  }
  if (pathname === '/api/sources/openfootball/reports/import') {
    if (method !== 'POST') return methodNotAllowed('POST');
    return importFixtureReports(db, searchParams, request);
  }
  if (pathname === '/api/sources/openfootball/trials') {
    if (method !== 'GET') return methodNotAllowed('GET');
    return reply(await readFootballFixtureTrials(db));
  }
  if (pathname === '/api/sources/team-form') {
    if (method !== 'GET') return methodNotAllowed('GET');
    const league = searchParams.get('league') ?? 'en.1';
    if (!fixtureLeagues.has(league)) return error('联赛无效。',400);
    return reply(await readTeamForm(db,league,now));
  }
  if (pathname === '/api/odds/weekly/import') {
    return method === 'POST' ? importWeeklyOdds(db,request,now) : methodNotAllowed('POST');
  }
  if (pathname === '/api/odds/weekly') {
    if (method === 'GET') return reply(await readWeeklyOdds(db,now));
    if (method === 'POST') return reply(await refreshWeeklyOdds(db,now,
      env.archiveOutbound ?? ((url,options) => fetch(url,options))));
    return methodNotAllowed('GET, POST');
  }
  if (['/api/odds/archive','/api/odds/archive/import','/api/odds/archive/activate'].includes(pathname)) {
    const league = searchParams.get('league') ?? 'D1';
    if (!archiveLeagues.has(league)) return error('档案联赛无效。',400);
    const season = europeanLeagueSeason(now);
    if (pathname.endsWith('/activate')) return method === 'POST'
      ? activateArchive(db,request,season,now,league) : methodNotAllowed('POST');
    if (pathname.endsWith('/import')) return method === 'POST'
      ? importArchiveFile(db,request,season,now,league) : methodNotAllowed('POST');
    if (method === 'POST') return reply(await refreshArchive(db,season,now,
      env.archiveOutbound ?? ((url, options) => fetch(url, options)),league));
    if (method !== 'GET') return methodNotAllowed('GET, POST');
    const page = Number(searchParams.get('page') ?? '0');
    if (!Number.isInteger(page) || page < 0 || page > 20) return error('页码无效。',400);
    return reply(await readArchive(db,season,now,page,league));
  }
  if (pathname === '/api/odds') {
    if (method !== 'GET') return methodNotAllowed('GET');
    const key = searchParams.get('event');
    if (key === null) {
      const sport = searchParams.get('sport');
      if (sport !== null && !Object.hasOwn(oddsLeagues,sport)) return error('赔率联赛无效。',400);
      return reply(await listOddsEvents(db,Boolean(env.ODDS_API_KEY?.trim()),sport));
    }
    if (!/^(replay|odds-api):[a-z0-9_-]{1,64}$/i.test(key)) return error('赛事标识无效。', 400);
    const history = await readOddsHistory(db, key);
    return history ? reply(history) : error('暂无该场赔率历史。', 404);
  }
  if (pathname === '/api/odds/replay') {
    return method === 'POST' ? reply(await saveOddsReplay(db)) : methodNotAllowed('POST');
  }
  if (pathname === '/api/odds/connection' || pathname === '/api/odds/collect') {
    if (method !== 'POST') return methodNotAllowed('POST');
    const credentials = request.body ? await readPageApiCredentials(request) : { key: env.ODDS_API_KEY?.trim() };
    if (!credentials) return error('请检查 The Odds API 密钥格式。', 400);
    const outbound = env.oddsOutbound ?? ((url, options) => fetch(url, options));
    if (pathname === '/api/odds/connection') {
      return reply(await checkOddsConnection(db, credentials.key, now, outbound));
    }
    const sport = searchParams.get('sport') ?? oddsSport;
    if (!Object.hasOwn(oddsLeagues,sport)) return error('赔率联赛无效。',400);
    if (!credentials.key) return error('国际赔率源未配置，暂不能采集。', 503);
    const result = await collectLiveOdds(db, credentials.key, now, outbound, sport);
    return reply(result, result.status === 'failed' ? 502 : 200);
  }
  if (pathname === '/api/engine') {
    if (method !== 'GET') return methodNotAllowed('GET');
    return reply({ strategy: engineVersion, modules: engineModules, provider: mockDescriptor, fixtureProvider: hostedModelConfiguration(env), demo: true });
  }
  if (pathname === '/api/engine/openai/connection') {
    if (method !== 'POST') return methodNotAllowed('POST');
    const credentials = request.body ? await readFixtureModelCredentials(request, env, 'openai') : hostedModelCredentials(env, 'openai');
    if (!credentials) return error('请检查 OpenAI API 密钥和模型名称。', 400);
    return reply(await checkOpenAIConnection(credentials, env.openAIOutbound));
  }
  if (pathname === '/api/engine/models') {
    if (method !== 'POST') return methodNotAllowed('POST');
    const input = await readPageApiCredentials(request);
    if (!input || !modelServices.has(input.provider)) return error('请选择供应商并填写有效的 API 密钥。', 400);
    return reply(await discoverProviderModels(input.provider, input.key, env.openAIOutbound));
  }
  if (pathname === '/api/engine/hosted-models') {
    if (method !== 'POST') return methodNotAllowed('POST');
    const { provider, key } = hostedModelCredentials(env);
    if (provider !== 'siliconflow' || !key) return error('尚未配置服务端硅基流动密钥。', 503);
    return reply(await discoverProviderModels(provider, key, env.openAIOutbound));
  }
  if (pathname === '/api/matches') {
    if (method !== 'GET') return methodNotAllowed('GET');
    const date = searchParams.get('date') ?? (searchParams.get('day') === 'tomorrow' ? tomorrow : today);
    if (!validDate(date)) return error('日期格式无效。', 400);
    if (searchParams.get('mode') === 'jingcai') {
      const schedule = await loadJingcaiSchedule(db,date,now,env);
      return reply({ ...schedule, today, tomorrow, demo:false });
    }
    const stored = await fixtures(db, date, [today, tomorrow].indexOf(date));
    const matches = stored.map(({ id, number, kickoff, league, home, away }) =>
      ({ id, number, kickoff, league, home, away, time: kickoff.slice(11, 16) }));
    return reply({ date, today, tomorrow, demo: true, matches });
  }
  if (pathname === '/api/prediction-runs') {
    if (method !== 'POST') return methodNotAllowed('POST');
    return createJingcaiTask(db,ctx,env,request);
  }
  const jingcaiRun = /^\/api\/prediction-runs\/([a-f0-9-]{36})(?:\/(result|feedback))?$/.exec(pathname);
  if (jingcaiRun) {
    const [,id,action] = jingcaiRun;
    return handleJingcaiTask(db,id,action,method,now,env);
  }
  if (pathname === '/api/tasks') {
    if (method !== 'POST') return methodNotAllowed('POST');
    if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return error('任务请求需要 JSON 格式。', 415);
    }
    const body = await request.text();
    if (body.length > 2048) return error('任务内容过长。', 413);
    let input;
    try { input = JSON.parse(body); } catch { return error('任务内容格式无效。', 400); }
    const { date, matchIds, scenario } = input ?? {};
    const day = [today, tomorrow].indexOf(date);
    if (day < 0 || !Array.isArray(matchIds) || matchIds.length === 0 ||
        matchIds.length > demoDays[day].length || new Set(matchIds).size !== matchIds.length ||
        !matchIds.every(id => Number.isInteger(id) && id >= 1 && id <= demoDays[day].length) ||
        !['success', 'failure', 'timeout', 'invalid'].includes(scenario)) {
      return error('请选择有效日期的比赛和模拟情景。', 400);
    }
    const matches = await fixtures(db, date, day);
    return reply(await enqueueTask(db, ctx, date, scenario, matchIds.map(id => matches[id - 1])), 202);
  }
  const taskRoute = /^\/api\/tasks\/([a-f0-9-]{36})(?:\/(result|retry))?$/.exec(pathname);
  if (taskRoute) {
    const [, id, action] = taskRoute;
    const allowed = action === 'retry' ? ['POST'] : action === 'result' ? ['GET'] : ['GET', 'DELETE'];
    if (!allowed.includes(method)) return methodNotAllowed(allowed.join(', '));
    let task = await getTask(db, id);
    if (!task) return error('没有找到该演示任务。', 404);
    if (task.deadline_at !== null && task.deadline_at <= now && ['queued', 'running'].includes(task.state)) {
      await expireTask(db, id, now);
      task = await getTask(db, id);
    }
    if (action === 'retry') {
      if (!taskStatus(task, now).canRetry) return error('该任务无法重试或已达到三次尝试上限。', 409);
      const matches = await listTaskMatches(db, id);
      return reply(await enqueueTask(db, ctx, task.fixture_date, 'success', matches, task), 202);
    }
    if (method === 'DELETE') {
      const cancelledAt = Date.now();
      await db.prepare(`
        UPDATE prediction_tasks SET state = CASE WHEN state IS NULL THEN NULL ELSE 'cancelled' END,
          cancelled_at = ?, completed_at = ?
        WHERE id = ? AND cancelled_at IS NULL AND (
          (state IS NULL AND ready_at > ?) OR (state IN ('queued', 'running') AND deadline_at > ?)
        )
      `).bind(cancelledAt, cancelledAt, id, cancelledAt, cancelledAt).run();
      const current = await getTask(db, id);
      if (current.cancelled_at === null) return error('任务已结束。', 409);
      return reply(taskStatus(current, cancelledAt));
    }
    const status = taskStatus(task, now);
    if (!action) return reply(status);
    if (status.state !== 'succeeded') return error('任务暂无可用结果。', 409);
    const [result] = await loadResults(db, [task]);
    return reply(result);
  }
  if (pathname === '/api/backtest/archive-market') {
    if (method !== 'GET') return methodNotAllowed('GET');
    const league = searchParams.get('league');
    if (league !== null && !archiveLeagues.has(league)) return error('回测联赛无效。',400);
    return reply(await readArchiveMarketBacktest(db,europeanLeagueSeason(now),league));
  }
  if (pathname === '/api/backtest') {
    if (method !== 'GET') return methodNotAllowed('GET');
    return reply(await readBacktest(db, now));
  }
  if (pathname === '/api/backtest/replay') {
    if (method !== 'POST') return methodNotAllowed('POST');
    await seedBacktestReplay(db);
    return reply(await readBacktest(db, now));
  }
  if (pathname === '/api/history') {
    if (method !== 'GET') return methodNotAllowed('GET');
    if (searchParams.get('mode') === 'jingcai') {
      const records = await readJingcaiHistory(db);
      return reply({ demo: false, records, settlements: await readJingcaiSettlements(db, records, now) });
    }
    const { results: tasks } = await db.prepare(`
      SELECT id, fixture_date, ready_at FROM prediction_tasks
      WHERE id NOT LIKE 'backtest-replay-%' AND (state = 'succeeded' OR (state IS NULL AND scenario = 'success' AND cancelled_at IS NULL AND ready_at <= ?))
      ORDER BY created_at DESC, id DESC LIMIT 10
    `).bind(now).all();
    return reply({ demo: true, records: await loadResults(db, tasks) });
  }
  return error('未找到页面或接口。', 404);
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await handle(request, env, ctx);
    } catch (failure) {
      console.error('Database request failed', failure);
      return error('数据库暂不可用，请稍后重试。', 503);
    }
  },
};
