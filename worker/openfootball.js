const fixtureLeagues = new Map([
  ['en.1', 'English Premier League'],
  ['es.1', 'Spain Primera División'],
  ['de.1', 'Deutsche Bundesliga'],
  ['it.1', 'Italian Serie A'],
  ['fr.1', 'French Ligue 1'],
]);
const fixtureFileLimit = 128 * 1024;
const fixtureCooldown = 12 * 60 * 60 * 1000;
const premierLeagueArchiveNames = new Map([
  ['AFC Bournemouth', 'Bournemouth'], ['Arsenal FC', 'Arsenal'], ['Aston Villa FC', 'Aston Villa'],
  ['Brentford FC', 'Brentford'], ['Brighton & Hove Albion FC', 'Brighton'], ['Chelsea FC', 'Chelsea'],
  ['Coventry City FC', 'Coventry'], ['Crystal Palace FC', 'Crystal Palace'], ['Everton FC', 'Everton'],
  ['Fulham FC', 'Fulham'], ['Hull City AFC', 'Hull'], ['Ipswich Town FC', 'Ipswich'],
  ['Leeds United FC', 'Leeds'], ['Liverpool FC', 'Liverpool'], ['Manchester City FC', 'Man City'],
  ['Manchester United FC', 'Man United'], ['Newcastle United FC', 'Newcastle'],
  ['Nottingham Forest FC', "Nott'm Forest"], ['Sunderland AFC', 'Sunderland'], ['Tottenham Hotspur FC', 'Tottenham'],
]);

function footballFixtureSource(season, league) {
  const folder = season + '-' + String((season + 1) % 100).padStart(2, '0');
  return {
    league, season,
    key: 'openfootball:' + folder + ':' + league,
    url: 'https://raw.githubusercontent.com/openfootball/football.json/master/' + folder + '/' + league + '.json',
    mirrorUrl: 'https://cdn.jsdelivr.net/gh/openfootball/football.json@master/' + folder + '/' + league + '.json',
    name: fixtureLeagues.get(league) + ' ' + folder.replace('-', '/'),
  };
}

function normalizeFootballFixtures(raw, source, season, today) {
  const data = readFixtureProviderJson(raw);
  if (data?.name !== source.name) {
    throw new SourceInputError('赛程文件与所选联赛和赛季不符。');
  }
  return normalizeFixtureRows(data.matches, season, today);
}

function normalizeFixtureRows(matches, season, today) {
  if (!Array.isArray(matches) || !matches.length || matches.length > 400) {
    throw new SourceInputError('来源没有返回有效赛程。');
  }
  const seen = new Set();
  return matches.map(match => {
    const date = match?.date;
    const homeName = match?.team1;
    const awayName = match?.team2;
    if (!validDate(date) || date < season + '-07-01' || date >= (season + 1) + '-07-01' ||
        !sourceName(homeName) || !sourceName(awayName) || homeName.trim() === awayName.trim() ||
        !sourceName(match.round) || (match.kickoff !== undefined && !Number.isFinite(oddsTimestamp(match.kickoff)))) {
      throw new SourceInputError('赛程含无效日期、轮次或球队。');
    }
    const home = homeName.trim();
    const away = awayName.trim();
    const key = JSON.stringify([home, away]);
    if (seen.has(key)) throw new SourceInputError('赛程包含重复比赛。');
    seen.add(key);
    const score = Array.isArray(match.score) ? match.score : match.score?.ft;
    if (score !== undefined && (!Array.isArray(score) || score.length !== 2 ||
        !score.every(goal => sourceInt(goal) && goal <= 40) || date > today)) {
      throw new SourceInputError('赛程含无效赛果。');
    }
    return { date, round: match.round.trim(), home, away, score: score ?? null,
      ...(match.kickoff && { kickoff: match.kickoff }), ...(match.pending === false && { pending: false }) };
  }).sort((one, two) => one.date.localeCompare(two.date));
}

function readFootballFixtureSnapshot(db, source) {
  return db.prepare(`SELECT id,captured_at,normalized_json FROM source_snapshots
    WHERE source=? AND dataset='fixtures' ORDER BY id DESC LIMIT 1`).bind(source.key).first();
}

function fixtureSnapshotProvider(dataset, source) {
  return dataset.provider ?? { name: 'OpenFootball', url: source.url };
}

function fixtureSeasonForm(dataset, date, homeName, awayName) {
  const matches = dataset.matches.filter(row =>
    row.date < date && !(row.home === homeName && row.away === awayName));
  const teams = teamFormRows({ ...dataset, matches });
  const home = teams.find(team => team.name === homeName);
  const away = teams.find(team => team.name === awayName);
  const ranked = teams.filter(team => team.played > 0);
  const place = team => team?.played ? {
    rank: 1 + ranked.findIndex(row => row.points === team.points &&
      row.goalDifference === team.goalDifference && row.goalsFor === team.goalsFor),
    points: team.points, played: team.played,
  } : null;
  const stats = ({ played, points, goalDifference }) => ({
    played, points, pointsPerGame: Number((points / played).toFixed(2)), goalDifference,
  });
  return {
    form: { home: home?.recent ?? [], away: away?.recent ?? [] },
    strength: home?.played && away?.played ? { resultThrough: matches[0].date, home: stats(home), away: stats(away) } : null,
    standings: home?.played || away?.played ? {
      resultThrough: matches[0].date, rankedTeams: ranked.length, teamsInSource: teams.length,
      home: place(home), away: place(away),
    } : null,
  };
}

function selectFixtureSeasonForm(match, scheduleForm, archiveForm, archiveName = name => premierLeagueArchiveNames.get(name)) {
  const original = fixtureSeasonForm(scheduleForm, match.date, match.home, match.away);
  if (!archiveForm) return original;
  const home = archiveName(match.home, archiveForm.teamNames);
  const away = archiveName(match.away, archiveForm.teamNames);
  if (!home || !away) return original;
  const fromArchive = fixtureSeasonForm(archiveForm, match.date, home, away);
  if (!fromArchive.strength) return original;
  const { strength: current } = original;
  const { strength: alternative } = fromArchive;
  if (current && (alternative.home.played < current.home.played || alternative.away.played < current.away.played ||
      alternative.resultThrough < current.resultThrough ||
      (alternative.home.played === current.home.played && alternative.away.played === current.away.played &&
        alternative.resultThrough === current.resultThrough))) {
    return original;
  }
  return { ...fromArchive, results: {
    id: archiveForm.id, source: archiveForm.source, url: archiveForm.url,
    capturedAt: new Date(archiveForm.capturedAt).toISOString(),
  } };
}

function fixtureInputPreview(match, { form, strength, standings, results }, source, capturedAt, reports) {
  function team(name, games) {
    const recent = games.map(({date, opponent, venue, goalsFor, goalsAgainst}) =>
      ({date, opponent, venue, goalsFor, goalsAgainst}));
    const lastDate = recent[0]?.date;
    return {
      name, recent,
      daysSinceLastRecordedLeagueMatch: lastDate
        ? (Date.parse(match.date) - Date.parse(lastDate)) / 86_400_000 : null,
    };
  }
  return {
    format: 'prematch-facts-v1', competition: source.name, date: match.date, round: match.round,
    source: source.url, capturedAt: new Date(capturedAt).toISOString(),
    ...(source.providerName !== 'OpenFootball' && { sourceName: source.providerName }),
    home: team(match.home, form.home), away: team(match.away, form.away),
    ...(strength && { strength }),
    ...(standings && { standings }),
    ...(results && { results }),
    ...(reports && { reports }),
  };
}

function footballFixtureCoverage(facts, asOf) {
  const snapshotAgeMs = Math.max(0, asOf - Date.parse(facts.capturedAt));
  const unavailable = facts.strength ? [] : ['球队实力评分'];
  for (const [kind, label] of fixtureReportLabels) {
    const sides = new Set(facts.reports?.entries.filter(entry => entry.kind === kind).map(entry => entry.side));
    if (!sides.size) unavailable.push(label);
    else if (kind !== 'news' && sides.size === 1) unavailable.push((sides.has('home') ? '客队' : '主队') + label);
  }
  return {
    homeMatches: facts.home.recent.length,
    awayMatches: facts.away.recent.length,
    snapshotAgeMs,
    refreshWindowElapsed: snapshotAgeMs >= fixtureCooldown,
    unavailable,
  };
}

async function readFootballFixtures(db, source, view, now, selection) {
  const [snapshot, refresh, archive] = await Promise.all([
    readFootballFixtureSnapshot(db,source),
    db.prepare('SELECT attempted_at,next_attempt_at,state,issues_json FROM source_refresh WHERE source=?')
      .bind(source.key).first(),
    view === 'upcoming' && (source.league === 'en.1' || selection)
      ? readArchiveSnapshot(db, source.season, archiveFixtureLeagues.get(source.league)) : null,
  ]);
  const [today] = beijingDays(now);
  const dataset = snapshot ? JSON.parse(snapshot.normalized_json) : { rows: [], method: null };
  const provider = fixtureSnapshotProvider(dataset, source);
  const completed = dataset.rows.filter(match => match.score !== null);
  const filtered = view === 'results' ? completed.slice().reverse()
    : dataset.rows.filter(match => match.score === null && match.pending !== false && (selection
      ? selection.accept(match) : match.kickoff ? Date.parse(match.kickoff) > now : match.date >= today));
  const page = selection ? filtered : filtered.slice(0, 20);
  const reportSnapshots = await readFixtureReportSnapshots(db, source.league, view === 'upcoming' ? page : [], now);
  const seasonForm = view === 'upcoming' && snapshot
    ? teamFormDataset(provider.name, provider.url, snapshot.captured_at, dataset.rows, today)
    : null;
  const archiveForm = archive && archive.imported_at <= now ? {
    ...teamFormDataset('Football-Data.co.uk', archive.source_url, archive.imported_at, JSON.parse(archive.matches_json), today),
    id: archive.id,
  } : null;
  const matches = view === 'results' ? page : page.map(match => {
    const reschedule = selection?.reschedule?.(match);
    const effectiveMatch = reschedule ? { ...match, date:reschedule.date } : match;
    const season = selectFixtureSeasonForm(effectiveMatch, seasonForm, archiveForm, selection?.archiveName);
    const key = fixtureMatchKey(source.league, match.date, match.home, match.away);
    const inputPreview = fixtureInputPreview(effectiveMatch, season,
      { ...source, url: provider.url, providerName: provider.name }, snapshot.captured_at, reportSnapshots.get(key));
    if (reschedule) {
      inputPreview.reschedule = { originalDate:reschedule.originalDate, kickoff:reschedule.kickoff, source:reschedule.source };
    }
    return { ...match, prematchForm: season.form, canTrial: match.date > today,
      inputPreview, coverage: footballFixtureCoverage(inputPreview, now) };
  });
  return {
    source: provider, url: provider.url, capturedAt: snapshot?.captured_at ?? null, method: dataset.method,
    total: dataset.rows.length, completed: completed.length, resultThrough: completed.at(-1)?.date ?? null,
    shown: filtered.length, matches,
    checkedAt: refresh?.attempted_at || null, nextAttemptAt: refresh?.next_attempt_at || null,
    issue: refresh ? JSON.parse(refresh.issues_json)[0] ?? null : null,
    canRefresh: !refresh || refresh.next_attempt_at <= now,
  };
}

async function runFootballFixtureTrial(db, params, today, now, env, request) {
  const providerId = params.get('provider') ?? 'mock';
  if (providerId !== 'mock' && !modelServices.has(providerId)) return error('试跑模型供应商无效。', 400);
  let credentials = null;
  if (providerId !== 'mock') {
    credentials = await readFixtureModelCredentials(request, env, providerId, params.get('hostedModel'));
    if (!credentials) return error('请检查模型 API 密钥和模型名称。', 400);
    if (!credentials.key || !credentials.model) return error('模型供应商尚未配置。', 503);
  }
  const league = params.get('league');
  const date = params.get('date');
  const home = params.get('home');
  const away = params.get('away');
  const capturedAt = Number(params.get('capturedAt'));
  if (!fixtureLeagues.has(league) || !validDate(date) || !sourceName(home) || !sourceName(away) ||
      !Number.isSafeInteger(capturedAt) || capturedAt <= 0 || capturedAt > now) {
    return error('赛程或资料快照无效，请重新读取赛程。', 400);
  }
  if (date <= today) return error('联赛试跑只开放给日期晚于今天的比赛。', 409);
  const source = footballFixtureSource(europeanLeagueSeason(now), league);
  const fixtures = await readFootballFixtures(db, source, 'upcoming', now);
  const match = fixtures.matches.find(item => item.date === date && item.home === home && item.away === away);
  const reportsId = match?.inputPreview.reports?.id;
  const resultsId = match?.inputPreview.results?.id;
  if (!match || fixtures.capturedAt !== capturedAt || params.get('reportsId') !== (reportsId ? String(reportsId) : null) ||
      params.get('resultsId') !== (resultsId ? String(resultsId) : null)) {
    return error('赛程或资料已有变化，请重新读取赛程后试跑。', 409);
  }
  const matchId = fixtureMatchKey(league, date, home, away);
  const dataAssessment = credentials && assessPredictionData(match.inputPreview, { trial: true });
  if (dataAssessment && !dataAssessment.weights.some(item => item.percent > 0)) {
    return reply({ error: '本场只有赛程，暂无可用于模型试跑的赛前资料。', dataAssessment }, 422);
  }
  let outcome;
  try {
    outcome = await trialFixturePrediction(matchId, match.inputPreview, now, providerId, credentials, env.openAIOutbound, dataAssessment);
  } catch (failure) {
    if (failure instanceof PredictionError) return error(failure.message, failure.code === 'timeout' ? 504 : 502);
    throw failure;
  }
  const completedAt = Date.now();
  if (date <= beijingDays(completedAt)[0]) {
    return error('试跑结束时已进入比赛日，结果无法按赛前记录保存。', 409);
  }
  const record = JSON.stringify(outcome);
  if (credentials && record.includes(JSON.stringify(credentials.key).slice(1, -1))) {
    return error('模型回应包含敏感内容，试跑未留档。', 502);
  }
  const id = crypto.randomUUID();
  await db.prepare(`INSERT INTO fixture_trial_records
    (id, league_key, started_at, completed_at, source_method, outcome_json) VALUES (?,?,?,?,?,?)`)
    .bind(id, league, now, completedAt, fixtures.method, record).run();
  return reply({ ...outcome, recordId: id });
}

async function readFootballFixtureTrials(db) {
  const { results } = await db.prepare(`SELECT id, league_key, started_at, completed_at, source_method, outcome_json
    FROM fixture_trial_records ORDER BY completed_at DESC, id DESC LIMIT 20`).all();
  return { records: results.map(row => {
    const outcome = JSON.parse(row.outcome_json);
    return {
      id: row.id, league: row.league_key, startedAt: row.started_at, completedAt: row.completed_at,
      sourceMethod: row.source_method, ...outcome, coverage: footballFixtureCoverage(outcome.input, row.started_at),
    };
  }) };
}

function storeFootballFixtures(db, source, raw, rows, now, method, provider = fixtureSnapshotProvider({}, source), expectedId = null) {
  return db.prepare(`
    INSERT INTO source_snapshots (source,dataset,endpoint,captured_at,raw_json,normalized_json)
    SELECT ?,'fixtures',?,?,?,?
    WHERE NOT EXISTS (
      SELECT 1 FROM source_snapshots WHERE raw_json=? AND endpoint=? AND id=(
        SELECT MAX(id) FROM source_snapshots WHERE source=? AND dataset='fixtures'
      )
    ) AND (? IS NULL OR ? = COALESCE((
      SELECT MAX(id) FROM source_snapshots WHERE source=? AND dataset='fixtures'
    ),0))
  `).bind(source.key, provider.url, now, raw, JSON.stringify({ rows, method, provider }),
    raw, provider.url, source.key, expectedId, expectedId, source.key);
}

function fixtureResultCoverage(rows, today) {
  const completed = rows.filter(match => match.score !== null);
  const through = completed.at(-1)?.date ?? '';
  return {
    through, count: completed.length, total: rows.length,
    behind: rows.some(match => match.date < today && match.date > through &&
      match.score === null && match.pending !== false),
  };
}

function compareFixtureResults(left, right) {
  return left.through.localeCompare(right.through) || left.count - right.count;
}

function fixtureCoverageRegresses(current, previous) {
  return previous && (current.total < previous.total || current.count < previous.count || current.through < previous.through);
}

async function refreshFootballFixtures(db, source, view, now, env, selection) {
  const claim = await db.prepare(`
    INSERT INTO source_refresh(source,attempted_at,next_attempt_at,state,issues_json)
    VALUES (?,?,?,'collecting','[]')
    ON CONFLICT(source) DO UPDATE SET attempted_at=excluded.attempted_at,next_attempt_at=excluded.next_attempt_at,
      state='collecting',issues_json='[]'
    WHERE source_refresh.next_attempt_at <= excluded.attempted_at
    RETURNING attempted_at
  `).bind(source.key,now,now+fixtureCooldown).first();
  if (!claim) return readFootballFixtures(db,source,view,now,selection);
  const [today] = beijingDays(now);
  const cached = await readFootballFixtureSnapshot(db, source);
  const cachedCoverage = cached && fixtureResultCoverage(JSON.parse(cached.normalized_json).rows, today);
  const providers = fixtureProviders(source, env);
  const issues = [];
  let primaryAvailable = false;
  let selected;
  for (const provider of providers) {
    if (provider.via && primaryAvailable) continue;
    try {
      const raw = await readUpstreamFile(provider.outbound, provider.url, {
        format: '赛程 JSON', accept: 'application/json', maxBytes: provider.maxBytes,
        timeout: providers.length > 1 ? 4_000 : 8_000, headers: provider.headers,
      });
      const rows = provider.normalize(raw, today);
      const coverage = fixtureResultCoverage(rows, today);
      if (fixtureCoverageRegresses(coverage, cachedCoverage)) {
        throw new SourceInputError('赛程或赛果覆盖低于已保存快照。');
      }
      if (provider.url === source.url) primaryAvailable = true;
      const requestedMatches = selection ? rows.filter(match =>
        match.score === null && match.pending !== false && selection.accept(match)).length : 0;
      const better = selected ? requestedMatches - selected.requestedMatches || compareFixtureResults(coverage, selected.coverage) : 1;
      if (better > 0) {
        selected = { raw, rows, coverage, requestedMatches,
          provider: { name: provider.name, url: provider.url, ...(provider.via && { via: provider.via }) } };
      }
      if (!selected.coverage.behind && selected.requestedMatches >= (selection?.requested ?? 0)) break;
    } catch (failure) {
      issues.push((provider.via ?? provider.name) + ' · ' + upstreamIssue(failure));
    }
  }
  const changes = [];
  if (selected) {
    changes.push(storeFootballFixtures(db, source, selected.raw, selected.rows, Date.now(),
      'source-download', selected.provider, cached?.id ?? 0));
  } else if (cached) {
    issues.push('已保留现有赛程快照。');
  }
  changes.push(db.prepare('UPDATE source_refresh SET state=?,issues_json=? WHERE source=? AND attempted_at=?')
    .bind(selected ? 'ready' : 'unavailable', JSON.stringify(issues.length ? [issues.join(' ')] : []), source.key, now));
  await db.batch(changes);
  return readFootballFixtures(db,source,view,Date.now(),selection);
}

async function importFootballFixtures(db, request, source, season, view, now) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return error('请选择 OpenFootball 的 JSON 文件。',415);
  }
  let raw, rows;
  try {
    raw = await readSourceText(request.body,'JSON',fixtureFileLimit);
    rows = normalizeFootballFixtures(raw,source,season,beijingDays(now)[0]);
  } catch (failure) {
    if (failure instanceof SourceInputError) return error(failure.message,failure instanceof SourceSizeError ? 413 : 400);
    throw failure;
  }
  await db.batch([
    db.prepare(`INSERT INTO source_refresh(source,attempted_at,next_attempt_at,state,issues_json)
      VALUES (?,0,0,'ready','[]') ON CONFLICT(source) DO NOTHING`).bind(source.key),
    storeFootballFixtures(db,source,raw,rows,now,'file-import'),
  ]);
  return reply(await readFootballFixtures(db,source,view,now));
}
