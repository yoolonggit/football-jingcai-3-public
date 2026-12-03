const sportteryHandicapEndpoint = 'https://webapi.sporttery.cn/gateway/uniform/football/getMatchCalculatorV1.qry?channel=c';
const sportteryHandicapPage = 'https://www.sporttery.cn/jc/jsq/zqspf/index.html';
const sportteryScheduleSource = { name:'中国体育彩票竞彩计算器', url:sportteryHandicapPage };
const sportteryHandicapInterval = 5 * 60_000;
const sportteryHandicapLimit = 768 * 1024;
const sportteryHandicapKey = date => 'jingcai-handicap:' + date;

function sportteryDate(value) {
  const text = String(value ?? '');
  if (validDate(text)) return text;
  const parts = /^(20)?(\d{2})(\d{2})(\d{2})$/.exec(text);
  return parts ? '20' + parts[2] + '-' + parts[3] + '-' + parts[4] : null;
}

function sportteryDateTime(date, time) {
  const day = sportteryDate(date);
  const clock = typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time) ? time : null;
  return day && validDate(day) && clock
    ? Date.parse(day + 'T' + (clock.length === 5 ? clock + ':00' : clock) + '+08:00')
    : null;
}

function sportteryGoalLine({goalLine,goalLineValue} = {}) {
  const values = [goalLine,goalLineValue].filter(v => v != null && String(v).trim() !== '').map(v => String(v).trim());
  if (!values.length || values.some(v => !/^[+-]?\d{1,2}(?:\.0+)?$/.test(v))) return null;
  const line = Number(values[0]);
  return values.every(v => Number(v) === line) ? line : null;
}

function* sportteryMatchesForDate(payload, date) {
  const groups = payload?.value?.matchInfoList;
  if (payload?.success !== true || String(payload.errorCode) !== '0' || !Array.isArray(groups)) {
    throw new SourceInputError('体彩计算器未返回有效赛程数据。');
  }
  for (const group of groups) {
    if (!Array.isArray(group?.subMatchList)) throw new SourceInputError('体彩赛程分组格式无效。');
    for (const item of group.subMatchList) {
      const businessDate = sportteryDate(item?.businessDate || item?.matchNumDate || group.businessDate || group.matchNumDate);
      const number = typeof item?.matchNumStr === 'string' ? item.matchNumStr.replace(/\s+/g,'') : '';
      if (businessDate !== date || !/^周[日一二三四五六]\d{3}$/.test(number) || number[1] !== jingcaiWeekday(date)) continue;
      yield {item, number};
    }
  }
}

function normalizeSportteryHandicaps(payload, date) {
  const rows = [];
  for (const {item, number} of sportteryMatchesForDate(payload,date)) {
    const kickoffAt = sportteryDateTime(item.matchDate,item.matchTime);
    const id = String(item.matchId ?? '');
    const home = [item.homeTeamAbbName,item.homeTeamAllName].filter(sourceName);
    const away = [item.awayTeamAbbName,item.awayTeamAllName].filter(sourceName);
    if (!kickoffAt || !/^\d{1,15}$/.test(id) || !home.length || !away.length) continue;
    const market = item.hhad ?? {};
    rows.push({ id, number, home, away, kickoffAt, line:sportteryGoalLine(market),
      updatedAt:sportteryDateTime(market.updateDate,market.updateTime) });
  }
  return rows;
}

function normalizeSportterySchedule(payload, date) {
  const rows = [...sportteryMatchesForDate(payload, date)];
  if (!rows.length) throw new SourceInputError('体彩计算器没有返回所选受注日的赛程。');
  return normalizeJingcaiMatches(rows.map(({ item, number }) => {
    const kickoff = sportteryDateTime(item.matchDate, item.matchTime);
    return {
      number, league: [item.leagueAbbName, item.leagueAllName].find(sourceName),
      home: [item.homeTeamAbbName, item.homeTeamAllName].find(sourceName),
      away: [item.awayTeamAbbName, item.awayTeamAllName].find(sourceName),
      kickoff: kickoff === null ? null : new Date(kickoff).toISOString(),
      closed: item.matchStatus !== 'Selling' || ![1, '1'].includes(item.sellStatus),
    };
  }), date);
}

async function fetchSportteryCalculator(outbound, timeout = 5_000) {
  const raw = await readUpstreamFile(outbound, sportteryHandicapEndpoint, {
    format: '体彩计算器 JSON', accept: 'application/json', maxBytes: sportteryHandicapLimit, timeout,
  });
  try {
    return { raw, payload: JSON.parse(raw) };
  } catch {
    throw new SourceInputError('体彩计算器返回的 JSON 格式无效。');
  }
}

async function readJingcaiHandicaps(db, date) {
  const source = sportteryHandicapKey(date);
  const [snapshot, refresh] = await Promise.all([
    db.prepare("SELECT captured_at,normalized_json FROM source_snapshots WHERE source=? AND dataset='fixtures' ORDER BY captured_at DESC,id DESC LIMIT 1")
      .bind(source).first(),
    db.prepare('SELECT state,issues_json FROM source_refresh WHERE source=?').bind(source).first(),
  ]);
  return {
    date, ...(snapshot ? { capturedAt:snapshot.captured_at, ...JSON.parse(snapshot.normalized_json) }
      : { capturedAt:null, method:null, rows:[] }),
    issue:refresh?.state === 'collecting' ? '正在读取体彩让球数。' : JSON.parse(refresh?.issues_json ?? '[]')[0] ?? null,
  };
}

function jingcaiHandicapStatus(snapshot) {
  const { date, capturedAt, method, issue, rows } = snapshot;
  return { date, capturedAt, method, issue, lines:rows.filter(row => isPrematchHandicap(row,capturedAt)).length };
}

function isPrematchHandicap(row, capturedAt) {
  return Number.isInteger(row.line) && (row.updatedAt ?? 0) <= capturedAt && capturedAt < row.kickoffAt;
}

function sportteryHandicapSnapshot(db, date, capturedAt, method, raw, rows, startedAt = null) {
  const source = sportteryHandicapKey(date);
  return db.prepare(
    "INSERT INTO source_snapshots (source,dataset,endpoint,captured_at,raw_json,normalized_json) " +
    "SELECT ?,'fixtures',?,?,?,? WHERE ? IS NULL OR NOT EXISTS (" +
    "SELECT 1 FROM source_snapshots WHERE source=? AND dataset='fixtures' AND captured_at>=? " +
    "AND json_extract(normalized_json,'$.method')='file-import')"
  ).bind(source,sportteryHandicapEndpoint,capturedAt,raw,JSON.stringify({ method, rows }),startedAt,source,startedAt);
}

function pruneSportteryHandicaps(db, date) {
  const source = sportteryHandicapKey(date);
  return db.prepare("DELETE FROM source_snapshots WHERE source=? AND dataset='fixtures' AND id<>(" +
    "SELECT id FROM source_snapshots WHERE source=? AND dataset='fixtures' ORDER BY captured_at DESC,id DESC LIMIT 1)"
  ).bind(source,source);
}

async function refreshJingcaiHandicaps(db, date, now, outbound) {
  const source = sportteryHandicapKey(date);
  const claim = await db.prepare(
    "INSERT INTO source_refresh(source,attempted_at,next_attempt_at,state,issues_json) VALUES (?,?,?,'collecting','[]') " +
    "ON CONFLICT(source) DO UPDATE SET attempted_at=excluded.attempted_at,next_attempt_at=excluded.next_attempt_at, " +
    "state='collecting',issues_json='[]' WHERE source_refresh.next_attempt_at<=excluded.attempted_at RETURNING attempted_at"
  ).bind(source,now,now+sportteryHandicapInterval).first();
  if (!claim) return readJingcaiHandicaps(db,date);
  const changes = [];
  let issue;
  try {
    const { raw, payload } = await fetchSportteryCalculator(outbound);
    const rows = normalizeSportteryHandicaps(payload,date);
    const capturedAt = Date.now();
    if (rows.some(row => isPrematchHandicap(row,capturedAt))) {
      changes.push(sportteryHandicapSnapshot(db,date,capturedAt,'official-fetch',raw,rows,now),pruneSportteryHandicaps(db,date));
    } else {
      issue = '体彩计算器暂未提供所选受注日的让球数。';
    }
  } catch (failure) {
    issue = failure instanceof SourceInputError ? failure.message : '体彩让球来源暂不可用。';
  }
  changes.push(db.prepare('UPDATE source_refresh SET state=?,issues_json=? WHERE source=? AND attempted_at=?')
    .bind(issue ? 'unavailable' : 'ready',JSON.stringify(issue ? [issue] : []),source,now));
  await db.batch(changes);
  return readJingcaiHandicaps(db,date);
}

async function importJingcaiHandicaps(db, date, request) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return error('请选择体彩计算器的 JSON 文件。',415);
  }
  let raw, rows;
  try {
    raw = await readSourceText(request.body,'体彩计算器 JSON',sportteryHandicapLimit);
    rows = normalizeSportteryHandicaps(JSON.parse(raw),date);
  } catch (failure) {
    return error(failure instanceof SourceInputError ? failure.message : '体彩让球文件格式无效。',failure instanceof SourceSizeError ? 413 : 400);
  }
  const now = Date.now();
  if (!rows.some(row => isPrematchHandicap(row,now))) {
    return error('文件里没有所选受注日的有效赛前让球数。',400);
  }
  await db.batch(sportteryHandicapImportStatements(db,date,now,raw,rows));
  return reply(jingcaiHandicapStatus(await readJingcaiHandicaps(db,date)));
}

function sportteryHandicapImportStatements(db, date, now, raw, rows) {
  const source = sportteryHandicapKey(date);
  return [
    db.prepare("INSERT OR IGNORE INTO source_refresh(source,attempted_at,next_attempt_at,state,issues_json) VALUES (?,?,?,'ready','[]')")
      .bind(source,now,now+sportteryHandicapInterval),
    sportteryHandicapSnapshot(db,date,now,'file-import',raw,rows),
    pruneSportteryHandicaps(db,date),
  ];
}

async function importSportterySchedule(db, date, request) {
  if (!validDate(date)) return error('受注日期无效。',400);
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return error('请选择体彩计算器的 JSON 文件。',415);
  }
  let raw, schedule, lines, now;
  try {
    raw = await readSourceText(request.body,'体彩计算器 JSON',sportteryHandicapLimit);
    const payload = JSON.parse(raw);
    schedule = normalizeSportterySchedule(payload,date);
    now = Date.now();
    lines = normalizeSportteryHandicaps(payload,date).filter(row => isPrematchHandicap(row,now));
  } catch (failure) {
    return error(failure instanceof SourceInputError ? failure.message : '体彩赛程文件格式无效。',failure instanceof SourceSizeError ? 413 : 400);
  }
  const changes = [jingcaiScheduleStatement(db,date,schedule,now,'verified-import',sportteryScheduleSource)];
  if (lines.length) {
    changes.push(...sportteryHandicapImportStatements(db,date,now,raw,lines));
  }
  await db.batch(changes);
  return reply({ date, source:sportteryScheduleSource, scheduleMatches:schedule.length, lines:lines.length });
}

function matchJingcaiSourceRow(rows, sale, kickoffAt = Date.parse(sale.kickoff)) {
  const agrees = (names, name) => names.some(candidate => jingcaiTeamsEqual(candidate,name) || jingcaiTeamsEqual(name,candidate));
  const matches = rows.filter(row => row.number === sale.number && row.kickoffAt === kickoffAt &&
    agrees(row.home,sale.home) && agrees(row.away,sale.away));
  return matches.length === 1 ? matches[0] : null;
}

function jingcaiHandicapForSale(snapshot, sale, asOf) {
  const kickoffAt = Date.parse(sale.kickoff);
  if (!snapshot?.capturedAt || snapshot.capturedAt > asOf || snapshot.capturedAt >= kickoffAt) return null;
  const row = matchJingcaiSourceRow(snapshot.rows,sale,kickoffAt);
  if (!row || !isPrematchHandicap(row,snapshot.capturedAt)) return null;
  const { id, line, updatedAt } = row;
  return { line, matchId:id, capturedAt:snapshot.capturedAt, updatedAt, method:snapshot.method,
    source:sportteryScheduleSource };
}
