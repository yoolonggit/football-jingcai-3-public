const jingcaiScheduleSnapshot = {
  date: '2026-11-27',
  source: {
    name: '懂球帝',
    url: 'https://m.dongqiudi.com/jingcai/riqi/2026-11-27',
  },
  matches: [
    ['周五001', '澳超', '麦克阿瑟FC', '墨尔本城', '2026-11-27T16:40:00+08:00'],
    ['周五002', '德乙', '海登海姆', '纽伦堡', '2026-11-28T01:30:00+08:00'],
    ['周五003', '荷甲', '格罗宁根', '威廉二世', '2026-11-28T03:00:00+08:00'],
    ['周五004', '荷乙', '芬洛', '瓦尔韦克', '2026-11-28T03:00:00+08:00'],
    ['周五005', '德甲', '云达不来梅', '门兴格拉德巴赫', '2026-11-28T03:30:00+08:00'],
    ['周五006', '意甲', '威尼斯', '博洛尼亚', '2026-11-28T03:45:00+08:00'],
    ['周五007', '法甲', '布雷斯特', '巴黎FC', '2026-11-28T03:45:00+08:00'],
    ['周五008', '英超', '诺丁汉森林', '切尔西', '2026-11-28T04:00:00+08:00'],
    ['周五009', '英冠', '南安普顿', '米德尔斯堡', '2026-11-28T04:00:00+08:00'],
    ['周五010', '西甲', '莱万特', '桑坦德竞技', '2026-11-28T04:00:00+08:00'],
    ['周五011', '美职联', '哥伦布机员', '迈阿密国际', '2026-11-28T09:00:00+08:00'],
  ].map(([number, league, home, away, kickoff]) => ({ number, league, home, away, kickoff })),
};

const jingcaiDateUrl = date => 'https://m.dongqiudi.com/jingcai/riqi/' + date;
const jingcaiScheduleInterval = 2 * 60_000;
const jingcaiWeekday = date => '日一二三四五六'[new Date(date + 'T00:00:00Z').getUTCDay()];
const comparedScheduleKey = date => 'jingcai-compared-schedule:' + date;

function normalizeJingcaiMatches(items, date) {
  if (!Array.isArray(items) || items.length > 120) throw new SourceInputError('竞彩场次列表格式无效。');
  const seen = new Set();
  return items.map(item => {
    const { number, league, home, away, kickoff, closed } = item ?? {};
    const time = oddsTimestamp(kickoff);
    const starts = Date.parse(date + 'T00:00:00+08:00');
    if (typeof number !== 'string' || !/^周[日一二三四五六]\d{3}$/.test(number) ||
        number[1] !== jingcaiWeekday(date) || Number(number.slice(2)) < 1 || Number(number.slice(2)) >= 300 ||
        seen.has(number) || ![league, home, away].every(value => sourceName(value) && value.length <= 65) ||
        home.trim() === away.trim() || !Number.isFinite(time) || time < starts || time >= starts + 2 * 86_400_000) {
      throw new SourceInputError('竞彩场次的编号、日期或队名不符合来源格式。');
    }
    seen.add(number);
    return { number, league: league.trim(), home: home.trim(), away: away.trim(),
      kickoff: new Date(time).toISOString(), closed: closed === true };
  }).sort((a,b) => a.number.localeCompare(b.number));
}

function jingcaiPageText(source) {
  return source.replace(/<!--[\s\S]*?-->|<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;|\u00a0/g, ' ').replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim();
}

function parseJingcaiDatePage(html, date) {
  const text = jingcaiPageText(html);
  const label = Number(date.slice(5,7)) + '月' + Number(date.slice(8)) + '日';
  if (!text.includes(label + '（周' + jingcaiWeekday(date) + '）竞彩足球赛程赛果') &&
      !text.includes(label + ' (周' + jingcaiWeekday(date) + ') 竞彩足球赛程赛果')) {
    throw new SourceInputError('来源未返回所选受注日。');
  }
  const expectedDays = [date, new Date(Date.parse(date + 'T00:00:00Z') + 86_400_000).toISOString().slice(0,10)];
  const matches = new Map();
  for (const row of html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a\s*>/gi)) {
    const value = jingcaiPageText(row[1]);
    const fields = /^(周[日一二三四五六]\d{3})\s*(.*?)\s+(\d{2}-\d{2})\s+(\d{2}:\d{2})\s*(.+?)\s+vs\s+(.+)$/i.exec(value);
    if (!fields) continue;
    const [, number, league, day, time, home, tail] = fields;
    if (Number(number.slice(2)) >= 300 || /NBA|篮球|男篮|女篮|北单/i.test(league)) continue;
    const kickoff = expectedDays.find(d => d.slice(5) === day);
    if (!kickoff) throw new SourceInputError('来源含不属于所选受注日的比赛。');
    const status = /\s*(?:已停售|取消|延期|已开赛|完场|已结束)\s*$/;
    const away = tail.replace(status, '').replace(/\s*\d{1,3}\.\d{2}\s*\d{1,3}\.\d{2}\s*\d{1,3}\.\d{2}\s*$/, '').trim();
    const match = { number, league, home, away, kickoff: kickoff + 'T' + time + ':00+08:00', closed: status.test(tail) };
    if (matches.has(number) && JSON.stringify(matches.get(number)) !== JSON.stringify(match)) {
      throw new SourceInputError('来源同一竞彩编号出现不同赛程。');
    }
    matches.set(number, match);
  }
  if (!matches.size && !/暂无(?:竞彩|比赛|足球)|(?:共|共计)\s*0\s*场/.test(text)) {
    throw new SourceInputError('未识别到来源的竞彩足球场次。');
  }
  return normalizeJingcaiMatches([...matches.values()], date);
}

async function readJingcaiSchedule(db, date, now) {
  const stored = await db.prepare('SELECT * FROM jingcai_sale_schedules WHERE sale_date = ?').bind(date).first();
  if (!stored) {
    const compared = await db.prepare(`SELECT captured_at,normalized_json FROM source_snapshots
      WHERE source=? AND dataset='fixtures' AND captured_at<=? ORDER BY id DESC LIMIT 1`)
      .bind(comparedScheduleKey(date),now).first();
    if (compared) {
      const { sources, matches } = JSON.parse(compared.normalized_json);
      return {
        date, source:{name:'交叉核对的备用赛程',url:sources[0].url}, comparisonSources:sources,
        capturedAt:compared.captured_at, method:'comparison-import', fallback:true, saleUnverified:true,
        matches:matches.map(match => {
          const analysisSupported = jingcaiLeagues.has(match.league);
          return { ...match, id:match.number, saleUnverified:true, analysisSupported,
            open:analysisSupported && !match.closed && Date.parse(match.kickoff) > now };
        }),
      };
    }
  }
  const fallback = date === jingcaiScheduleSnapshot.date ? jingcaiScheduleSnapshot.matches : null;
  const matches = stored ? JSON.parse(stored.matches_json) : fallback;
  const sourceName = matches?.[0]?.importSourceName;
  const sourceUrl = matches?.[0]?.importSourceUrl;
  return {
    date, source: sourceName ? { name:sourceName, ...(sourceUrl && { url:sourceUrl }) }
      : { name:'懂球帝', url:jingcaiDateUrl(date) },
    capturedAt: stored?.captured_at ?? null, method: stored?.method ?? (fallback ? 'snapshot' : 'unavailable'),
    fallback: stored?.method === 'source' && sourceUrl === sportteryScheduleSource.url,
    matches: (matches ?? []).map(({ importSourceName, importSourceUrl, ...match }) => ({
      ...match, id: match.number, open: !match.closed && Date.parse(match.kickoff) > now,
    })),
  };
}

function jingcaiScheduleStatement(db, date, matches, capturedAt, method, source, startedAt = null) {
  const rows = source && matches.length
    ? [{ ...matches[0], importSourceName: source.name, importSourceUrl: source.url }, ...matches.slice(1)]
    : matches;
  return db.prepare(`
    INSERT INTO jingcai_sale_schedules (sale_date, captured_at, matches_json, method) VALUES (?,?,?,?)
    ON CONFLICT(sale_date) DO UPDATE SET captured_at=excluded.captured_at, matches_json=excluded.matches_json, method=excluded.method
    WHERE excluded.captured_at >= jingcai_sale_schedules.captured_at
      AND (? IS NULL OR jingcai_sale_schedules.captured_at <= ?)
      AND (excluded.method <> 'source' OR jingcai_sale_schedules.method <> 'verified-import'
        OR COALESCE(json_extract(jingcai_sale_schedules.matches_json,'$[0].importSourceUrl'),'') <> ?)
  `).bind(date, capturedAt, JSON.stringify(rows), method, startedAt, startedAt, sportteryScheduleSource.url);
}

async function saveJingcaiSchedule(db,date,matches,capturedAt,method) {
  await jingcaiScheduleStatement(db,date,matches,capturedAt,method).run();
}

async function loadJingcaiSchedule(db, date, now, env) {
  const previous = await readJingcaiSchedule(db,date,now);
  if ((previous.method === 'verified-import' && previous.source.url === sportteryScheduleSource.url) ||
      (previous.capturedAt && now - previous.capturedAt < jingcaiScheduleInterval)) return previous;
  const source = 'jingcai-sale:' + date;
  const claim = await db.prepare(`
    INSERT INTO source_refresh (source, attempted_at, next_attempt_at, state, issues_json)
    VALUES (?, ?, ?, 'collecting', '[]')
    ON CONFLICT(source) DO UPDATE SET attempted_at=excluded.attempted_at,next_attempt_at=excluded.next_attempt_at,state='collecting'
    WHERE source_refresh.next_attempt_at <= excluded.attempted_at RETURNING attempted_at
  `).bind(source,now,now+jingcaiScheduleInterval).first();
  if (!claim) {
    const refresh = await db.prepare('SELECT state, issues_json FROM source_refresh WHERE source=?').bind(source).first();
    const issue = refresh?.state === 'unavailable' ? (JSON.parse(refresh.issues_json)[0] ?? '来源暂不可达。')
      : refresh?.state === 'collecting' ? '来源正在更新。' : null;
    return { ...previous, issue, usingSavedSchedule: Boolean(issue && previous.matches.length) };
  }
  let result;
  const issues = [];
  try {
    const text = await readUpstreamFile(env.jingcaiOutbound ?? fetchModelProvider, jingcaiDateUrl(date), {
      format: '竞彩日期页', accept: 'text/html', maxBytes: 512 * 1024, timeout: 4_000,
    });
    result = { matches: parseJingcaiDatePage(text, date) };
  } catch (failure) {
    issues.push('懂球帝 · ' + upstreamIssue(failure));
  }
  if (!result) {
    try {
      const { raw, payload } = await fetchSportteryCalculator(env.sportteryOutbound ?? fetchModelProvider, 4_000);
      result = {
        matches: normalizeSportterySchedule(payload, date), source: sportteryScheduleSource, raw,
        handicaps: normalizeSportteryHandicaps(payload, date),
      };
    } catch (failure) {
      issues.push('中国体育彩票竞彩计算器 · ' + upstreamIssue(failure));
    }
  }
  const capturedAt = Date.now();
  const changes = [];
  if (result) {
    changes.push(jingcaiScheduleStatement(db, date, result.matches, capturedAt, 'source', result.source, now));
    if (result.handicaps) {
      const handicaps = result.handicaps.filter(row => isPrematchHandicap(row, capturedAt));
      const handicapIssues = handicaps.length ? [] : ['体彩计算器暂未提供所选受注日的让球数。'];
      changes.push(db.prepare(`
        INSERT INTO source_refresh (source, attempted_at, next_attempt_at, state, issues_json) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(source) DO UPDATE SET attempted_at=excluded.attempted_at, next_attempt_at=excluded.next_attempt_at,
          state=excluded.state, issues_json=excluded.issues_json
        WHERE source_refresh.state <> 'collecting' AND source_refresh.attempted_at <= ?
      `).bind(sportteryHandicapKey(date), now, now + sportteryHandicapInterval,
        handicaps.length ? 'ready' : 'unavailable', JSON.stringify(handicapIssues), now));
      if (handicaps.length) {
        changes.push(sportteryHandicapSnapshot(db, date, capturedAt, 'official-fetch', result.raw, handicaps, now),
          pruneSportteryHandicaps(db, date));
      }
    }
  }
  const issue = issues.length ? issues.join(' ') : null;
  changes.push(db.prepare('UPDATE source_refresh SET state=?, issues_json=? WHERE source=? AND attempted_at=?')
    .bind(result ? 'ready' : 'unavailable', JSON.stringify(issue ? [issue] : []), source, now));
  await db.batch(changes);
  const schedule = await readJingcaiSchedule(db, date, Date.now());
  return {
    ...schedule, issue,
    usingSavedSchedule: !result && schedule.matches.length > 0,
  };
}

async function importJingcaiSchedule(db, date, request) {
  if (!validDate(date)) return error('受注日期无效。',400);
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return error('请提交 JSON 格式的受注赛程。',415);
  }
  let matches;
  try {
    const body = JSON.parse(await readSourceText(request.body,'受注赛程',32*1024));
    matches = normalizeJingcaiMatches(body?.matches,date);
  } catch (failure) {
    return error(failure instanceof SourceInputError ? failure.message : '受注赛程格式有误。',400);
  }
  await saveJingcaiSchedule(db,date,matches,Date.now(),'verified-import');
  return reply(await readJingcaiSchedule(db,date,Date.now()));
}

async function importComparedSchedule(db, date, request) {
  if (!validDate(date)) return error('受注日期无效。',400);
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return error('请提交 JSON 格式的备用赛程。',415);
  }
  let payload, sources, matches;
  try {
    payload = JSON.parse(await readSourceText(request.body,'备用赛程',32*1024));
    if (payload?.date !== date || !Array.isArray(payload.sources) || payload.sources.length < 2 ||
        payload.sources.length > 6 || !payload.matches?.length) {
      throw new SourceInputError('备用赛程须包含所选受注日、比赛和至少两个核对来源。');
    }
    const domains = new Set();
    sources = payload.sources.map(source => {
      if (!sourceName(source?.name) || typeof source?.url !== 'string' || source.url.length > 600) {
        throw new SourceInputError('每个来源须有名称和有效的 HTTPS 地址。');
      }
      const url = new URL(source.url);
      if (url.protocol !== 'https:' || url.username || url.password) {
        throw new SourceInputError('每个来源须有名称和有效的 HTTPS 地址。');
      }
      const domain = url.hostname.replace(/^www\./,'');
      if (domains.has(domain)) throw new SourceInputError('核对来源须来自不同网站。');
      domains.add(domain);
      return { name:source.name.trim(), url:url.href };
    });
    matches = normalizeJingcaiMatches(payload.matches,date);
  } catch (failure) {
    return error(failure instanceof SourceInputError ? failure.message : '备用赛程格式无效。',failure instanceof SourceSizeError ? 413 : 400);
  }
  const now = Date.now();
  const key = comparedScheduleKey(date);
  const snapshot = JSON.stringify({ date,sources,matches });
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO source_refresh(source,attempted_at,next_attempt_at,state,issues_json)
      VALUES (?,?,?,'ready','[]')`).bind(key,now,now),
    db.prepare(`INSERT INTO source_snapshots(source,dataset,endpoint,captured_at,raw_json,normalized_json)
      SELECT ?,'fixtures',?,?,?,? WHERE ? <> COALESCE((
        SELECT normalized_json FROM source_snapshots WHERE source=? AND dataset='fixtures' ORDER BY id DESC LIMIT 1
      ),'')`).bind(key,sources[0].url,now,JSON.stringify(payload),snapshot,snapshot,key),
  ]);
  const active = await readJingcaiSchedule(db,date,now);
  return reply({ date, source:{name:'交叉核对的备用赛程'}, scheduleMatches:matches.length,
    active:active.method === 'comparison-import' });
}
