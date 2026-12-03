const weeklyOddsSource = 'football-data-co-uk-weekly';
const weeklyOddsUrl = 'https://football-data.co.uk/fixtures.csv';
const weeklyOddsTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone:'Europe/London', year:'numeric', month:'2-digit', day:'2-digit',
  hour:'2-digit', minute:'2-digit', hourCycle:'h23',
});
const weeklyOddsLeagues = new Map([
  ...[...archiveLeagues].map(([code, league]) => [code, league.label]),
  ['E1','英冠'], ['E2','英甲'], ['E3','英乙'], ['EC','英格兰全国联赛'],
  ['D2','德乙'], ['SP2','西乙'], ['I2','意乙'], ['F2','法乙'],
  ['SC0','苏超'], ['SC1','苏冠'], ['SC2','苏甲'], ['SC3','苏乙'],
  ['N1','荷甲'], ['B1','比甲'], ['P1','葡超'], ['T1','土超'], ['G1','希腊超'],
]);

function normalizeWeeklyOdds(text) {
  const rows = parseArchiveCsv(text.replace(/^\uFEFF/,''));
  const headings = rows.shift()?.map(name => name.trim());
  const fields = ['Div','Date','Time','HomeTeam','AwayTeam','AvgH','AvgD','AvgA'];
  if (!headings || new Set(headings).size !== headings.length ||
      fields.some(name => !headings.includes(name)) || ['FTHG','FTAG','FTR'].some(name => headings.includes(name))) {
    throw new SourceInputError('文件需使用 Football-Data 的周度赛前报价 CSV。');
  }
  const indexes = new Map(headings.map((name,index) => [name,index]));
  const seen = new Set();
  const matches = rows.map(row => {
    const read = name => row[indexes.get(name)]?.trim() ?? '';
    const league = read('Div');
    const date = archiveDate(read('Date'));
    const time = read('Time');
    const home = read('HomeTeam');
    const away = read('AwayTeam');
    const key = JSON.stringify([league,date,home,away]);
    if (!/^[A-Z0-9]{1,4}$/.test(league) || !date || !sourceName(home) || !sourceName(away) || home === away ||
        (time && !/^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(time)) || seen.has(key)) {
      throw new SourceInputError('周度文件含无效日期、来源时刻或重复比赛。');
    }
    seen.add(key);
    const quotes = [
      archiveQuote(read,'市场平均','1x2','weekly',['AvgH','AvgD','AvgA']),
      archiveQuote(read,'Bet365','1x2','weekly',['B365H','B365D','B365A']),
      archiveQuote(read,'市场平均','asian','weekly',['AvgAHH','AvgAHA'],'AHh'),
      archiveQuote(read,'市场平均','totals','weekly',['Avg>2.5','Avg<2.5']),
    ];
    return { league,date,time:time && time.padStart(5,'0'),home,away,odds:quotes.filter(Boolean) };
  }).sort((a,b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  if (!matches.some(match => match.odds.length)) throw new SourceInputError('该文件没有可用的赛前报价。');
  return { matches, from: matches[0].date, through: matches.at(-1).date };
}

async function saveWeeklyOdds(db, text, now, method, download) {
  const snapshot = download?.normalized ?? normalizeWeeklyOdds(text);
  const raw = JSON.stringify(text);
  const results = await db.batch([
    db.prepare(`INSERT INTO source_refresh(source,attempted_at,next_attempt_at,state,issues_json)
      VALUES (?,0,0,'ready','[]') ON CONFLICT(source) DO NOTHING`).bind(weeklyOddsSource),
    db.prepare(`INSERT INTO source_snapshots(source,dataset,endpoint,captured_at,raw_json,normalized_json)
      SELECT ?,'fixtures',?,?,?,?
      WHERE NOT EXISTS (
        SELECT 1 FROM source_snapshots WHERE source=? AND dataset='fixtures' AND raw_json=?
      ) AND ? >= COALESCE((
        SELECT json_extract(normalized_json,'$.through') FROM source_snapshots
        WHERE source=? AND dataset='fixtures' ORDER BY id DESC LIMIT 1
      ),'')`).bind(weeklyOddsSource,download?.endpoint ?? weeklyOddsUrl,now,raw,JSON.stringify({ ...snapshot,method }),
      weeklyOddsSource,raw,snapshot.through,weeklyOddsSource),
  ]);
  if (results[1].meta.changes) return;
  const duplicate = await db.prepare("SELECT 1 FROM source_snapshots WHERE source=? AND dataset='fixtures' AND raw_json=?")
    .bind(weeklyOddsSource,raw).first();
  if (!duplicate) throw new SourceInputError('导入文件早于当前档案，已保留当前数据。');
}

async function readWeeklyOdds(db, now, latestAt = Number.MAX_SAFE_INTEGER) {
  const [row,refresh] = await Promise.all([
    db.prepare(`SELECT endpoint,captured_at,normalized_json FROM source_snapshots
      WHERE source=? AND dataset='fixtures' AND captured_at<=? ORDER BY id DESC LIMIT 1`)
      .bind(weeklyOddsSource, latestAt).first(),
    readFootballDataRefresh(db,now),
  ]);
  const file = row ? JSON.parse(row.normalized_json) : { matches:[],from:null,through:null,method:null };
  const leagues = [...new Set(file.matches.map(match => match.league))].map(code => ({
    code, label: weeklyOddsLeagues.get(code) ?? code,
  }));
  return { ...file, leagues, capturedAt:row?.captured_at ?? null, refresh, url:row?.endpoint ?? weeklyOddsUrl };
}

function findWeeklyFixture(file, sale, asOf) {
  const kickoff = Date.parse(sale.kickoff);
  const { capturedAt } = file;
  if (!capturedAt || capturedAt > asOf || capturedAt >= kickoff || !Number.isFinite(kickoff)) return null;
  const localTime = weeklyOddsTime.format(kickoff);
  // A CSV time in the repeated autumn hour does not identify a unique start.
  if ([kickoff - 3_600_000, kickoff + 3_600_000].some(time => weeklyOddsTime.format(time) === localTime)) return null;
  const rows = file.matches.filter(row => weeklyOddsLeagues.get(row.league) === sale.league &&
    row.date + ' ' + row.time === localTime &&
    jingcaiFixtureTeamsMatch(row,sale));
  return rows.length === 1 ? rows[0] : null;
}

function weeklyOddsForJingcai(file, sale, asOf) {
  const row = findWeeklyFixture(file,sale,asOf);
  return row?.odds.map(quote => ({ ...quote, source:'Football-Data', capturedAt:file.capturedAt })) ?? [];
}

async function refreshWeeklyOdds(db, now, outbound) {
  if (!await claimFootballDataDownload(db,now)) return readWeeklyOdds(db,now);
  let issue = null;
  try {
    const download = await downloadFootballDataCsv(weeklyOddsUrl, outbound, 5_000, normalizeWeeklyOdds);
    await saveWeeklyOdds(db, download.raw, Date.now(), 'source-download', download);
  } catch (failure) {
    issue = '周度报价更新：' + (failure instanceof SourceInputError ? failure.message : '来源暂不可达，或保存未完成。');
  }
  await finishFootballDataDownload(db,now,issue);
  return readWeeklyOdds(db,Date.now());
}

async function importWeeklyOdds(db, request, now) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'text/csv') {
    return error('请选择 Football-Data 的周度赛前报价 CSV。',415);
  }
  try {
    const text = await readSourceText(request.body,'CSV',archiveMaxBytes);
    await saveWeeklyOdds(db,text,now,'file-import');
  } catch (failure) {
    if (failure instanceof SourceInputError) return error(failure.message,failure instanceof SourceSizeError ? 413 : 400);
    throw failure;
  }
  return reply(await readWeeklyOdds(db,now));
}
