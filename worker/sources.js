const openLigaSource = 'openligadb-bl1';
const openLigaBase = 'https://api.openligadb.de/';
const sourceCooldown = 8 * 60 * 60 * 1000;
const sourceConnectionError = '连接超时或网络不可用';
const browserLeaseMarker = '["browser-collecting"]';
const browserLeaseMs = 45_000;

async function fetchOpenLiga(path, outbound) {
  let response;
  try {
    response = await outbound(openLigaBase + path, {
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(4000),
    });
  } catch (failure) {
    console.warn('OpenLigaDB request failed', path, failure?.name, failure?.message);
    throw new Error(sourceConnectionError);
  }
  if (!response.ok) throw new Error('上游返回 HTTP ' + response.status);
  const raw = await response.text();
  if (new TextEncoder().encode(raw).length > 90_000) throw new Error('上游数据超过保存上限');
  try {
    return { endpoint: response.url || openLigaBase + path, raw, value: JSON.parse(raw) };
  } catch {
    throw new Error('上游响应格式无效');
  }
}

const sourceInt = (value, minimum = 0) => Number.isSafeInteger(value) && value >= minimum;
const sourceName = value => typeof value === 'string' && value.trim() && value.length <= 200;
const sourceDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const positiveId = value => sourceInt(value, 1);

async function readUpstreamFile(outbound, url, { format, accept, maxBytes, timeout, headers = {} }) {
  const response = await outbound(url, {
    headers: { Accept: accept, ...headers }, redirect: 'manual', signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new SourceInputError('上游返回 HTTP ' + response.status + '。');
  }
  return readSourceText(response.body, format, maxBytes);
}

function upstreamIssue(failure) {
  return failure instanceof SourceInputError ? failure.message : '连接失败或超时。';
}

function normalizeOpenLigaMatches(value) {
  if (!Array.isArray(value) || !value.length || value.length > 34) throw new Error('上游未返回有效德甲轮次');
  const season = value[0]?.leagueSeason;
  const round = value[0]?.group?.groupOrderID;
  const groupId = value[0]?.group?.groupID;
  if (!sourceInt(season, 1963) || !positiveId(round) || !positiveId(groupId)) throw new Error('赛季或轮次格式无效');
  const rows = value.map(match => {
    if (match?.leagueShortcut !== 'bl1' || match.leagueSeason !== season || match.group?.groupID !== groupId ||
        match.group?.groupOrderID !== round || !positiveId(match.matchID) || !positiveId(match.team1?.teamId) ||
        !positiveId(match.team2?.teamId) || match.team1.teamId === match.team2.teamId ||
        !sourceName(match.team1.teamName) || !sourceName(match.team2.teamName) || !sourceDate(match.matchDateTimeUTC) ||
        !/(Z|[+-]00:00)$/.test(match.matchDateTimeUTC) || typeof match.matchIsFinished !== 'boolean') {
      throw new Error('上游比赛字段缺失或格式无效');
    }
    const final = match.matchIsFinished && Array.isArray(match.matchResults) &&
      match.matchResults.find(result => result?.resultTypeID === 2 &&
        sourceInt(result.pointsTeam1) && sourceInt(result.pointsTeam2));
    return {
      id: match.matchID, kickoff: new Date(match.matchDateTimeUTC).toISOString(),
      home: match.team1.teamName.trim(), away: match.team2.teamName.trim(),
      homeId: match.team1.teamId, awayId: match.team2.teamId,
      venue: sourceName(match.location?.locationStadium) ? match.location.locationStadium.trim() : null,
      status: match.matchIsFinished ? 'finished' : 'unfinished',
      score: final ? [final.pointsTeam1, final.pointsTeam2] : null,
    };
  });
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error('上游比赛编号重复');
  rows.sort((left, right) => left.kickoff.localeCompare(right.kickoff) || left.id - right.id);
  const revision = value.map(match => match.lastUpdateDateTime).filter(sourceDate).sort().at(-1) ?? null;
  return { season, round, groupId, revision, rows };
}

function normalizeOpenLigaStandings(value, season) {
  if (!Array.isArray(value) || !value.length || value.length > 34) throw new Error('上游暂未返回积分榜');
  const rows = value.map((team, index) => {
    const id = team?.teamInfoId ?? team?.teamId;
    if (!positiveId(id) || !sourceName(team.teamName) || !Number.isSafeInteger(team.points) ||
        ![team.matches, team.won, team.draw, team.lost, team.goals, team.opponentGoals].every(count => sourceInt(count)) ||
        team.won + team.draw + team.lost !== team.matches) throw new Error('上游积分榜字段缺失或格式无效');
    return {
      rank: index + 1, id, team: team.teamName.trim(), points: team.points, matches: team.matches,
      won: team.won, draw: team.draw, lost: team.lost, goals: team.goals, conceded: team.opponentGoals,
    };
  });
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error('上游积分榜球队重复');
  return { season, rows };
}

async function readOpenLiga(db) {
  const [attempt, { results }] = await Promise.all([
    db.prepare('SELECT * FROM source_refresh WHERE source = ?').bind(openLigaSource).first(),
    db.prepare(`
      SELECT dataset, endpoint, captured_at, normalized_json FROM source_snapshots
      WHERE id IN (SELECT MAX(id) FROM source_snapshots WHERE source = ? GROUP BY dataset)
    `).bind(openLigaSource).all(),
  ]);
  const datasets = Object.fromEntries(results.map(row => [row.dataset, {
    endpoint: row.endpoint, capturedAt: row.captured_at, ...JSON.parse(row.normalized_json),
  }]));
  const interrupted = attempt?.state === 'collecting' && attempt.next_attempt_at <= Date.now();
  const issues = interrupted ? ['上一次采集未完成，可重新发起。']
    : attempt && attempt.state !== 'collecting' ? JSON.parse(attempt.issues_json) : [];
  return {
    browserAvailable: attempt?.failure_count === 1 &&
      issues.some(issue => issue.endsWith('：' + sourceConnectionError)),
    state: interrupted ? 'unavailable' : attempt?.state ?? 'idle',
    attemptedAt: attempt?.attempted_at ?? null,
    nextAttemptAt: attempt?.next_attempt_at ?? null,
    issues,
    datasets,
  };
}

async function collectOpenLiga(db, now, outbound) {
  const lease = await db.prepare(`
    INSERT INTO source_refresh (source, attempted_at, next_attempt_at, state, issues_json)
    VALUES (?, ?, ?, 'collecting', '[]')
    ON CONFLICT (source) DO UPDATE SET attempted_at = excluded.attempted_at,
      next_attempt_at = excluded.next_attempt_at, state = 'collecting', issues_json = '[]'
    WHERE source_refresh.next_attempt_at <= excluded.attempted_at
    RETURNING failure_count
  `).bind(openLigaSource, now, now + 30_000).first();
  if (!lease) return readOpenLiga(db);

  const existing = await readOpenLiga(db);
  let { fixtures, standings } = existing.datasets;
  const issues = [];
  const snapshots = [];
  function save(dataset, response, normalized) {
    snapshots.push(db.prepare(`
      INSERT INTO source_snapshots (source, dataset, endpoint, captured_at, raw_json, normalized_json)
      SELECT source, ?, ?, ?, ?, ? FROM source_refresh WHERE source = ? AND attempted_at = ?
    `).bind(dataset, response.endpoint, Date.now(), response.raw, JSON.stringify(normalized), openLigaSource, now));
  }

  let fixturesConfirmed = false;
  try {
    let needsFixtures = true;
    if (fixtures) {
      const { value: group } = await fetchOpenLiga('getcurrentgroup/bl1', outbound);
      if (!positiveId(group?.groupID) || !positiveId(group.groupOrderID)) throw new Error('当前轮次格式无效');
      if (group.groupID === fixtures.groupId && group.groupOrderID === fixtures.round && fixtures.revision) {
        const { value: revision } = await fetchOpenLiga('getlastchangedate/bl1/' + fixtures.season + '/' + fixtures.round, outbound);
        if (!sourceDate(revision)) throw new Error('更新时间格式无效');
        needsFixtures = revision !== fixtures.revision;
      }
    }
    if (needsFixtures) {
      const response = await fetchOpenLiga('getmatchdata/bl1', outbound);
      fixtures = normalizeOpenLigaMatches(response.value);
      save('fixtures', response, fixtures);
    }
    fixturesConfirmed = true;
  } catch (failure) {
    issues.push('德甲赛程：' + failure.message);
  }

  if (fixturesConfirmed && (!standings || standings.season !== fixtures.season ||
      snapshots.length || now - standings.capturedAt >= 24 * 60 * 60 * 1000)) {
    try {
      const response = await fetchOpenLiga('getbltable/bl1/' + fixtures.season, outbound);
      standings = normalizeOpenLigaStandings(response.value, fixtures.season);
      save('standings', response, standings);
    } catch (failure) {
      issues.push('德甲积分榜：' + failure.message);
    }
  }

  const failures = issues.length ? lease.failure_count + 1 : 0;
  const wait = failures === 1 ? 30 * 60 * 1000 : sourceCooldown;
  const state = issues.length ? fixtures || standings ? 'partial' : 'unavailable' : 'ready';
  snapshots.push(db.prepare(`
    UPDATE source_refresh SET state = ?, failure_count = ?, issues_json = ?, next_attempt_at = ?
    WHERE source = ? AND attempted_at = ?
  `).bind(state, failures, JSON.stringify(issues), Date.now() + wait, openLigaSource, now));
  await db.batch(snapshots);
  return readOpenLiga(db);
}


async function claimBrowserOpenLiga(db, now) {
  const claim = await db.prepare(`
    UPDATE source_refresh SET attempted_at = ?, next_attempt_at = ?, state = 'collecting', issues_json = ?
    WHERE source = ? AND state IN ('unavailable', 'partial') AND failure_count = 1
      AND EXISTS (SELECT 1 FROM json_each(source_refresh.issues_json) WHERE value IN (?, ?))
    RETURNING attempted_at
  `).bind(now, now + browserLeaseMs, browserLeaseMarker, openLigaSource,
    '德甲赛程：' + sourceConnectionError, '德甲积分榜：' + sourceConnectionError).first();
  return claim?.attempted_at ?? null;
}

function parseBrowserSource(raw) {
  if (typeof raw !== 'string' || new TextEncoder().encode(raw).length > 90_000) {
    throw new Error('响应缺失或超过保存上限');
  }
  try { return JSON.parse(raw); } catch { throw new Error('响应格式无效'); }
}

async function saveBrowserOpenLiga(db, now, input) {
  const ticket = input?.ticket;
  if (!positiveId(ticket)) return false;
  const lease = await db.prepare(`
    SELECT attempted_at FROM source_refresh
    WHERE source = ? AND attempted_at = ? AND state = 'collecting' AND issues_json = ? AND next_attempt_at > ?
  `).bind(openLigaSource, ticket, browserLeaseMarker, now).first();
  if (!lease) return false;
  const issues = [];
  const statements = [];
  function save(dataset, path, raw, normalized) {
    statements.push(db.prepare(`
      INSERT INTO source_snapshots (source, dataset, endpoint, captured_at, raw_json, normalized_json)
      SELECT source, ?, ?, ?, ?, ? FROM source_refresh
      WHERE source = ? AND attempted_at = ? AND state = 'collecting' AND issues_json = ? AND next_attempt_at > ?
    `).bind(dataset, openLigaBase + path, now, raw, JSON.stringify({ ...normalized, acquisition: 'browser' }),
      openLigaSource, ticket, browserLeaseMarker, now));
  }
  let fixtures;
  try {
    fixtures = normalizeOpenLigaMatches(parseBrowserSource(input.fixtures));
    save('fixtures', 'getmatchdata/bl1', input.fixtures, fixtures);
  } catch (failure) {
    issues.push('浏览器采集德甲赛程：' + (input.fixtures === undefined ? sourceConnectionError : failure.message));
  }
  if (fixtures) {
    try {
      const standings = normalizeOpenLigaStandings(parseBrowserSource(input.standings), fixtures.season);
      save('standings', 'getbltable/bl1/' + fixtures.season, input.standings, standings);
    } catch (failure) {
      issues.push('浏览器采集德甲积分榜：' + (input.standings === undefined ? sourceConnectionError : failure.message));
    }
  }
  const previous = await readOpenLiga(db);
  const state = issues.length ? fixtures || Object.keys(previous.datasets).length ? 'partial' : 'unavailable' : 'ready';
  statements.push(db.prepare(`
    UPDATE source_refresh SET state = ?, failure_count = ?, issues_json = ?, next_attempt_at = ?
    WHERE source = ? AND attempted_at = ? AND state = 'collecting' AND issues_json = ? AND next_attempt_at > ?
  `).bind(state, issues.length ? 2 : 0, JSON.stringify(issues), now + sourceCooldown,
    openLigaSource, ticket, browserLeaseMarker, now));
  const results = await db.batch(statements);
  return results.at(-1).meta.changes > 0;
}
