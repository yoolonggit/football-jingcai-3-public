const fixtureReportLabels = new Map([
  ['injury', '伤停'], ['lineup', '预计首发'], ['news', '新闻'],
]);
const fixtureReportSourceKinds = new Set(['club', 'league', 'media']);

function fixtureMatchKey(league, date, home, away) {
  return JSON.stringify([league, date, home, away]);
}

async function readFixtureReportSnapshots(db, league, matches, now) {
  const keys = matches.map(({ date, home, away }) => fixtureMatchKey(league, date, home, away));
  return readReportsByKey(db, keys, now);
}

async function readReportsByKey(db, keys, now) {
  const queries = [];
  // D1 accepts at most 100 parameters per statement. Reserve one for the cutoff.
  for (let start = 0; start < keys.length; start += 99) {
    const batch = keys.slice(start, start + 99);
    queries.push(db.prepare(`
      SELECT id, fixture_key, captured_at, reports_json FROM fixture_report_snapshots
      WHERE id IN (
        SELECT MAX(id) FROM fixture_report_snapshots
        WHERE fixture_key IN (${batch.map(() => '?').join(',')}) AND captured_at <= ?
        GROUP BY fixture_key
      )
    `).bind(...batch, now).all());
  }
  const rows = (await Promise.all(queries)).flatMap(query => query.results);
  return new Map(rows.map(row => [row.fixture_key, {
    id: row.id, capturedAt: new Date(row.captured_at).toISOString(), entries: JSON.parse(row.reports_json),
  }]));
}

function jingcaiReportKey(sale) {
  return JSON.stringify(['jingcai', sale.league, sale.kickoff, sale.home, sale.away]);
}

function mergeJingcaiReports(fixture, match) {
  if (!match) return fixture;
  if (!fixture) return match;
  const entries = [...match.entries];
  for (const entry of fixture.entries) {
    if (!match.entries.some(item => item.kind === entry.kind && item.side === entry.side)) {
      entries.push({ ...entry, id: 'fixture-' + entry.id });
    }
  }
  return { ...match, capturedAt: [match.capturedAt, fixture.capturedAt].sort().at(-1), entries };
}

function normalizeFixtureReports(input, today) {
  if (!Array.isArray(input?.reports) || input.reports.length < 1 || input.reports.length > 12) {
    throw new SourceInputError('每次需提交 1 至 12 条赛前资料。');
  }
  const counts = new Map();
  return input.reports.map(entry => {
    const { kind, side, summary, source } = entry ?? {};
    if (!fixtureReportLabels.has(kind) || !['home', 'away'].includes(side) ||
        typeof summary !== 'string' || !summary.trim() || summary.length > 480 ||
        !sourceName(source?.name) || !fixtureReportSourceKinds.has(source?.kind) ||
        !validDate(source?.publishedOn) || source.publishedOn > today) {
      throw new SourceInputError('每条资料须包含主客队、类型、摘要、来源和有效的发布日期。');
    }
    let url;
    if (typeof source.url === 'string' && source.url.length <= 600) {
      try { url = new URL(source.url); } catch {}
    }
    if (url?.protocol !== 'https:' || url.username || url.password) {
      throw new SourceInputError('请填写来源的 HTTPS 页面地址。');
    }
    const ordinal = (counts.get(kind) ?? 0) + 1;
    counts.set(kind, ordinal);
    return { id: kind + '-' + ordinal, kind, side, summary: summary.trim(), source: {
      kind: source.kind, name: source.name.trim(), url: url.href, publishedOn: source.publishedOn,
    } };
  });
}

async function storeFixtureReports(db, key, request, before = Infinity) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return error('请提交赛前资料 JSON。', 415);
  }
  let reports;
  try {
    const input = JSON.parse(await readSourceText(request.body, '赛前资料 JSON', 24 * 1024));
    reports = normalizeFixtureReports(input, beijingDays(Date.now())[0]);
  } catch (failure) {
    if (failure instanceof SourceInputError) return error(failure.message, 400);
    if (failure instanceof SyntaxError) return error('赛前资料 JSON 格式无效。', 400);
    throw failure;
  }
  const now = Date.now();
  if (now >= before) return error('比赛已开球，不能补录赛前资料。', 409);
  const json = JSON.stringify(reports);
  const inserted = await db.prepare(`
    INSERT INTO fixture_report_snapshots (fixture_key, captured_at, reports_json)
    SELECT ?, ?, ?
    WHERE COALESCE((
      SELECT reports_json FROM fixture_report_snapshots WHERE fixture_key = ? ORDER BY id DESC LIMIT 1
    ), '') <> ?
    RETURNING id
  `).bind(key, now, json, key, json).first();
  return reply({ status: inserted ? 'saved' : 'unchanged', count: reports.length });
}

async function jingcaiFixtureReports(db, params, request, now) {
  const date = params.get('date');
  const number = params.get('number');
  if (!validDate(date) || !/^周[日一二三四五六]\d{3}$/.test(number ?? '')) {
    return error('请填写有效的受注日和场次编号。', 400);
  }
  const schedule = await readJingcaiSchedule(db, date, now);
  const sale = schedule.matches.find(match => match.number === number);
  if (!sale || !jingcaiLeagues.has(sale.league)) return error('当前赛程未找到该场五大联赛比赛。', 404);
  const key = jingcaiReportKey(sale);
  const kickoff = Date.parse(sale.kickoff);
  if (request.method === 'GET') {
    const snapshots = await readReportsByKey(db, [key], Math.min(now, kickoff - 1));
    return reply({ number, home: sale.home, away: sale.away, kickoff: sale.kickoff, reports: snapshots.get(key) ?? null });
  }
  if (request.method !== 'POST') return methodNotAllowed('GET, POST');
  if (!sale.open) return error('本场未开放赛前资料补录。', 409);
  if (params.get('kickoff') !== sale.kickoff) return error('开球时间已变更，请重新核对场次。', 409);
  return storeFixtureReports(db, key, request, kickoff);
}

async function importFixtureReports(db, params, request) {
  const league = params.get('league');
  const date = params.get('date');
  const home = params.get('home');
  const away = params.get('away');
  if (!fixtureLeagues.has(league) || !validDate(date) || !sourceName(home) || !sourceName(away)) {
    return error('比赛联赛、日期或主客队无效。', 400);
  }
  const now = Date.now();
  const [today] = beijingDays(now);
  const source = footballFixtureSource(europeanLeagueSeason(now), league);
  const fixtures = await readFootballFixtureSnapshot(db, source);
  const match = fixtures && JSON.parse(fixtures.normalized_json).rows.find(row =>
    row.date === date && row.home === home && row.away === away && row.score === null);
  if (!match) return error('当前赛程没有这场待赛比赛。', 404);
  let cutoff = match.kickoff ? Date.parse(match.kickoff) : Infinity;
  if (date <= today) {
    const previousDay = timestamp.format(now-86_400_000);
    const schedules = await Promise.all([previousDay,today].map(day => readJingcaiSchedule(db,day,now)));
    const verified = schedules.flatMap(schedule => schedule.matches).find(sale =>
      sale.open && jingcaiLeagues.get(sale.league)?.[0] === league && jingcaiFixtureMatches(match,sale));
    if (!verified) return error('本场尚无可核对且未到达的开球时间。',409);
    cutoff = Date.parse(verified.kickoff);
  }
  return storeFixtureReports(db, fixtureMatchKey(league, date, home, away), request, cutoff);
}
