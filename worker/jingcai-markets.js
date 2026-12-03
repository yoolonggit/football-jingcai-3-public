const jingcaiMarketLimit = 768 * 1024;
const superscoreEndpoint = 'https://api.superscore.cn/football/lottery/lotteryList';
const superscoreSource = { name:'百查数据', url:'https://www.superscore.cn/zh/docs/1/lottery-lotteryList/' };
const jingcaiMarketKey = (date, kind) => 'jingcai-market:' + date + ':' + kind;
const sourceMarketTypes = ['result','handicap','score','goals','halfFull'];

function marketPrices(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const fields = Object.entries(input);
  if (fields.length > 50) throw new SourceInputError('单项玩法的报价数超过上限。');
  const prices = fields.filter(([key,value]) => /^[\p{L}\p{N} +:：/_.-]{1,24}$/u.test(key) &&
    (typeof value === 'string' || typeof value === 'number') &&
    /^\d{1,5}(?:\.\d{1,8})?$/.test(String(value)) && Number(value) >= 1);
  return prices.length ? Object.fromEntries(prices.map(([key,value]) => [key,Number(value)])) : null;
}

function threeWayPrices(input) {
  const keys = ['home','draw','away'];
  const bySide = Array.isArray(input) && input.length === keys.length
    ? Object.fromEntries(keys.map((key,i) => [key,input[i]])) : input;
  return marketPrices(Object.fromEntries(keys.map(key => [key,bySide?.[key]])));
}

function sourceMarketRow(item, date, now) {
  const number = typeof item?.number === 'string' ? item.number.replace(/\s+/g,'') : '';
  const kickoffAt = typeof item?.kickoff === 'number' ? item.kickoff : oddsTimestamp(item?.kickoff);
  const start = Date.parse(date + 'T00:00:00+08:00');
  const home = item?.home ?? [];
  const away = item?.away ?? [];
  const sequence = Number(number.slice(2));
  if (!/^周[日一二三四五六]\d{3}$/.test(number) || sequence < 1 || sequence >= 300 ||
      number[1] !== jingcaiWeekday(date) || !Number.isSafeInteger(kickoffAt) ||
      kickoffAt < start || kickoffAt >= start + 2 * 86_400_000 || !home.length || !away.length) return null;
  const updatedAt = item.updatedAt ?? null;
  if (updatedAt !== null && (!Number.isSafeInteger(updatedAt) || updatedAt > now || updatedAt >= kickoffAt)) return null;
  const input = item.plays ?? {};
  const line = sportteryGoalLine({ goalLine:input.handicap?.line });
  const handicapPrices = line === null ? null : threeWayPrices(input.handicap?.prices);
  const plays = {
    result:threeWayPrices(input.result), handicap:line === null ? null : { line, prices:handicapPrices },
    score:marketPrices(input.score), goals:marketPrices(input.goals), halfFull:marketPrices(input.halfFull),
  };
  return { id:item.id ?? number, number, home, away, kickoffAt, updatedAt, plays };
}

function superscoreRows(payload, date, now) {
  if (payload?.success !== true || !Array.isArray(payload.data) || payload.data.length > 120) {
    throw new SourceInputError('百查数据未返回有效的竞彩指数列表，请检查授权与日期。');
  }
  const names = team => [team?.nameZh,team?.nameShortZh,team?.nameEn,team?.nameShortEn]
    .filter(name => sourceName(name) && name.length <= 80);
  return payload.data.map(item => {
    const code = String(item?.matchCode ?? '').trim();
    const time = Number(item?.time);
    return sourceMarketRow({
      id:String(item?.matchId ?? ''),
      number:/^\d{3}$/.test(code) ? '周' + jingcaiWeekday(date) + code : code,
      home:names(item?.homeTeam), away:names(item?.awayTeam),
      kickoff:time < 10_000_000_000 ? time * 1000 : time,
      plays:{ result:item?.spfOdds, handicap:{ line:item?.handicap, prices:item?.rqspfOdds },
        score:item?.bfOdds, goals:item?.zjqOdds, halfFull:item?.bqcOdds },
    },date,now);
  }).filter(Boolean);
}

function usableJingcaiMarketRows(rows, now) {
  return rows.filter(row => row.kickoffAt > now && sourceMarketTypes.some(type => row.plays[type]));
}

function cacheJingcaiMarkets(db, key, endpoint, raw, rows, source, method, now) {
  return [
    db.prepare("INSERT INTO source_snapshots (source,dataset,endpoint,captured_at,raw_json,normalized_json) VALUES (?,'fixtures',?,?,?,?)")
      .bind(key,endpoint,now,raw,JSON.stringify({ rows,source,method })),
    db.prepare("DELETE FROM source_snapshots WHERE source=? AND dataset='fixtures' AND id NOT IN (" +
      "SELECT id FROM source_snapshots WHERE source=? AND dataset='fixtures' ORDER BY captured_at DESC,id DESC LIMIT ?)")
      .bind(key,key,method === 'file-import' ? 25 : 5),
  ];
}

async function refreshSuperscoreMarkets(db, date, now, env) {
  const token = env.JINGCAI_SUPERSCORE_TOKEN?.trim();
  if (!token) return;
  const key = jingcaiMarketKey(date,'superscore');
  const claim = await db.prepare(
    "INSERT INTO source_refresh (source,attempted_at,next_attempt_at,state,issues_json) VALUES (?,?,?,'collecting','[]') " +
    "ON CONFLICT(source) DO UPDATE SET attempted_at=excluded.attempted_at,next_attempt_at=excluded.next_attempt_at, " +
    "state='collecting',issues_json='[]' WHERE source_refresh.next_attempt_at<=excluded.attempted_at RETURNING attempted_at"
  ).bind(key,now,now+60_000).first();
  if (!claim) return;
  const changes = [];
  let issue;
  try {
    const url = new URL(superscoreEndpoint);
    url.search = new URLSearchParams({ date, classify:'1' });
    const response = await (env.superscoreOutbound ?? fetchModelProvider)(url,{
      headers:{ Accept:'application/json',token }, redirect:'manual', signal:AbortSignal.timeout(5500),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new SourceInputError('百查数据返回 HTTP ' + response.status + '。');
    }
    const raw = await readSourceText(response.body,'百查数据 JSON',jingcaiMarketLimit);
    const capturedAt = Date.now();
    const rows = usableJingcaiMarketRows(superscoreRows(JSON.parse(raw),date,capturedAt),capturedAt);
    if (!rows.length) throw new SourceInputError('百查数据未返回所选受注日的赛前报价。');
    if (raw.includes(token)) throw new SourceInputError('百查数据响应无法留档。');
    changes.push(...cacheJingcaiMarkets(db,key,superscoreEndpoint,raw,rows,superscoreSource,'provider',capturedAt));
  } catch (failure) {
    issue = failure instanceof SourceInputError ? failure.message : '百查数据暂不可读取。';
  }
  changes.push(db.prepare('UPDATE source_refresh SET state=?,issues_json=? WHERE source=? AND attempted_at=?')
    .bind(issue ? 'unavailable' : 'ready',JSON.stringify(issue ? [issue] : []),key,now));
  await db.batch(changes);
}

async function readJingcaiMarketSnapshots(db, date) {
  const { results } = await db.prepare("SELECT captured_at,normalized_json FROM source_snapshots " +
    "WHERE source IN (?,?) AND dataset='fixtures' ORDER BY captured_at DESC,id DESC")
    .bind(jingcaiMarketKey(date,'import'),jingcaiMarketKey(date,'superscore')).all();
  return results.map(row => ({ capturedAt:row.captured_at, ...JSON.parse(row.normalized_json) }));
}

function marketsForJingcaiSale(snapshots, sale, asOf) {
  const kickoffAt = Date.parse(sale.kickoff);
  const plays = {};
  for (const snapshot of snapshots) {
    if (snapshot.capturedAt > asOf || snapshot.capturedAt >= kickoffAt) continue;
    const row = matchJingcaiSourceRow(snapshot.rows,sale,kickoffAt);
    if (!row) continue;
    for (const type of sourceMarketTypes) {
      if (!plays[type] && row.plays[type]) {
        const value = row.plays[type];
        plays[type] = {
          ...(type === 'handicap' ? value : { prices:value }),
          matchId:row.id, capturedAt:snapshot.capturedAt, updatedAt:row.updatedAt,
          source:snapshot.source, method:snapshot.method,
        };
      }
    }
  }
  return plays;
}

async function readMarketHandicaps(db, date, sales, snapshots, now, env, refresh) {
  const official = await readJingcaiHandicaps(db, date);
  if (refresh && sales.some(sale => sale.open && Date.parse(sale.kickoff) > now &&
      !marketsForJingcaiSale(snapshots, sale, now).handicap && !jingcaiHandicapForSale(official, sale, now))) {
    return refreshJingcaiHandicaps(db, date, now, env.sportteryOutbound ?? fetchModelProvider);
  }
  return official;
}

async function jingcaiMarketView(db, schedule, env, now, refresh) {
  const { date } = schedule;
  const hasWeeklyLeague = schedule.matches.some(sale => sale.open && [...weeklyOddsLeagues.values()].includes(sale.league));
  const snapshots = await readJingcaiMarketSnapshots(db, date);
  const [provider, official, weekly] = await Promise.all([
    db.prepare('SELECT state,issues_json FROM source_refresh WHERE source=?')
      .bind(jingcaiMarketKey(date,'superscore')).first(),
    readMarketHandicaps(db, date, schedule.matches, snapshots, now, env, refresh),
    hasWeeklyLeague
      ? refreshWeeklyOdds(db,now,env.weeklyOddsOutbound ?? env.archiveOutbound ?? fetch)
      : readWeeklyOdds(db,now),
  ]);
  const asOf = Date.now();
  const international = schedule.matches.length ? await jingcaiMarkets(db,schedule.matches,asOf) : [];
  return {
    ...schedule,
    provider:{ ...superscoreSource, configured:Boolean(env.JINGCAI_SUPERSCORE_TOKEN?.trim()),
      state:provider?.state ?? null, issue:JSON.parse(provider?.issues_json ?? '[]')[0] ?? null },
    weeklyFeed:{ url:weekly.url, capturedAt:weekly.capturedAt, nextAttemptAt:weekly.refresh.nextAttemptAt ?? null,
      issue:weekly.refresh.issue?.startsWith('周度报价更新') ? weekly.refresh.issue : null },
    matches:schedule.matches.map((sale,i) => {
      const plays = marketsForJingcaiSale(snapshots,sale,asOf);
      plays.handicap ??= jingcaiHandicapForSale(official,sale,asOf) ?? undefined;
      return { ...sale, open:sale.open && Date.parse(sale.kickoff) > asOf, plays,
        international:international[i]?.quotes.slice(0,24) ?? [],
        weekly:weeklyOddsForJingcai(weekly,sale,asOf) };
    }),
  };
}

async function importJingcaiMarkets(db, date, request) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return error('请选择 JSON 文件。',415);
  }
  const now = Date.now();
  let raw, file, rows, schedule;
  try {
    raw = await readSourceText(request.body,'赛程和赔率 JSON',jingcaiMarketLimit);
    file = JSON.parse(raw);
    if (file?.date !== date || !sourceName(file.source) || file.source.trim().length > 80 ||
        !Array.isArray(file.matches) || !file.matches.length || file.matches.length > 120 ||
        (file.includeSchedule !== undefined && typeof file.includeSchedule !== 'boolean')) {
      throw new SourceInputError('请填写与所选受注日一致的日期、来源名称和比赛。');
    }
    const seen = new Set();
    const asNames = name => sourceName(name) && name.length <= 80 ? [name] : [];
    rows = file.matches.map(item => {
      const updatedAt = item?.updatedAt == null ? null : oddsTimestamp(item.updatedAt);
      const row = sourceMarketRow({ number:item?.number, home:asNames(item?.home), away:asNames(item?.away),
        kickoff:oddsTimestamp(item?.kickoff), updatedAt, plays:item?.plays },date,now);
      if (!row || seen.has(row.number)) throw new SourceInputError('编号、球队、开球或报价时间有误，或同一编号重复。');
      if (item.plays?.handicap && row.plays.handicap === null) {
        throw new SourceInputError('让球胜平负需要填写明确的主队整数让球数。');
      }
      seen.add(row.number);
      return row;
    });
    rows = usableJingcaiMarketRows(rows,now);
    if (file.includeSchedule) {
      if (!file.matches.every(item => typeof item.closed === 'boolean')) {
        throw new SourceInputError('同时导入赛程时，每场须明确填写 closed 的 true 或 false。');
      }
      schedule = normalizeJingcaiMatches(file.matches,date);
    }
    if (!rows.length && !schedule) throw new SourceInputError('文件没有所选受注日可用的赛前报价。');
  } catch (failure) {
    return error(failure instanceof SourceInputError ? failure.message : '导入文件格式无效。',failure instanceof SourceSizeError ? 413 : 400);
  }
  const source = { name:file.source.trim() };
  const key = jingcaiMarketKey(date,'import');
  const changes = [];
  if (schedule) changes.push(jingcaiScheduleStatement(db,date,schedule,now,'verified-import',source));
  if (rows.length) changes.push(
    db.prepare("INSERT OR IGNORE INTO source_refresh(source,attempted_at,next_attempt_at,state,issues_json) VALUES (?,?,?,'ready','[]')")
      .bind(key,now,now),
    ...cacheJingcaiMarkets(db,key,'file-import',raw,rows,source,'file-import',now),
  );
  await db.batch(changes);
  return reply({ date, source, scheduleMatches:schedule?.length ?? 0, marketMatches:rows.length });
}
