const oddsMinute = 60_000;
const oddsSlot = 15 * oddsMinute;
const oddsSport = 'soccer_germany_bundesliga';
const oddsLeagues = {
  soccer_epl: '英超',
  soccer_spain_la_liga: '西甲',
  [oddsSport]: '德甲',
  soccer_italy_serie_a: '意甲',
  soccer_france_ligue_one: '法甲',
};
const oddsMarkets = {
  international_1x2: '国际胜平负',
  international_asian_handicap: '国际亚洲让球（两项报价）',
  jingcai_1x2: '中国竞彩胜平负',
  jingcai_handicap_1x2: '中国竞彩让球胜平负',
};

function oddsTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(value)) return NaN;
  return Date.parse(value);
}

function normalizeOddsFeed(body, capturedAt, sport, through) {
  if (!Array.isArray(body) || body.length > 40) throw new Error('赔率响应格式不符合预期。');
  const seen = new Set();
  return body.flatMap(event => {
    const kickoff = oddsTimestamp(event?.commence_time);
    if (event?.sport_key !== sport || !/^[a-z0-9_-]{1,64}$/i.test(event.id ?? '') ||
        !sourceName(event.home_team) || !sourceName(event.away_team) || event.home_team === event.away_team ||
        !Number.isFinite(kickoff) || kickoff > through || seen.has(event.id)) return [];
    seen.add(event.id);
    const observations = [];
    if (kickoff > capturedAt && Array.isArray(event.bookmakers)) {
      for (const book of event.bookmakers) {
        if (book?.key !== 'pinnacle' || !Array.isArray(book.markets)) continue;
        for (const market of book.markets) {
          if (!['h2h', 'spreads'].includes(market?.key) || !Array.isArray(market.outcomes)) continue;
          const updatedAt = oddsTimestamp(market.last_update ?? book.last_update);
          if (!Number.isFinite(updatedAt) || updatedAt > capturedAt || updatedAt >= kickoff) continue;
          const home = market.outcomes.find(outcome => outcome?.name === event.home_team);
          const away = market.outcomes.find(outcome => outcome?.name === event.away_team);
          const draw = market.outcomes.find(outcome => outcome?.name === 'Draw');
          const threeWay = market.key === 'h2h';
          const marketKey = threeWay ? 'international_1x2' : 'international_asian_handicap';
          const prices = threeWay ? { home: home?.price, draw: draw?.price, away: away?.price }
            : { home: home?.price, away: away?.price };
          if (market.outcomes.length !== (threeWay ? 3 : 2) ||
              !Object.values(prices).every(price => typeof price === 'number' && Number.isFinite(price) && price > 1)) continue;
          if (!threeWay) {
            if (!Number.isFinite(home.point) || !Number.isFinite(away.point) || home.point !== -away.point ||
                Math.abs(home.point) > 20 || !Number.isInteger(home.point * 4)) continue;
            prices.line = home.point;
          }
          if (!observations.some(item => item.market === marketKey)) {
            observations.push({ bookmaker: book.key, market: marketKey, capturedAt, updatedAt, prices });
          }
        }
      }
    }
    return [{ key: 'odds-api:' + event.id, provider: 'the-odds-api', sport, kickoff,
      home: event.home_team, away: event.away_team, observations }];
  });
}

function writeOddsEvent(db, event, storedAt) {
  const statements = [db.prepare(`
    INSERT INTO odds_events (event_key, provider, home, away, kickoff_at, cutoff_at, sport_key)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (event_key) DO UPDATE SET home = excluded.home, away = excluded.away,
      kickoff_at = excluded.kickoff_at, cutoff_at = MIN(odds_events.cutoff_at, excluded.cutoff_at)
      WHERE odds_events.sport_key IS excluded.sport_key
  `).bind(event.key, event.provider, event.home, event.away, event.kickoff, event.kickoff,event.sport ?? null)];
  for (const item of event.observations) {
    statements.push(db.prepare(`
      INSERT INTO odds_observations (event_key, bookmaker, market, captured_at, kickoff_at, provider_updated_at, stored_at, prices_json)
      SELECT event_key, ?, ?, ?, ?, ?, ?, ? FROM odds_events
      WHERE event_key = ? AND sport_key IS ? AND ? < cutoff_at AND ? <= ?
      ON CONFLICT (event_key, bookmaker, market, captured_at) DO NOTHING
    `).bind(item.bookmaker, item.market, item.capturedAt, event.kickoff, item.updatedAt, storedAt,
      JSON.stringify(item.prices), event.key, event.sport ?? null, item.capturedAt, item.updatedAt, item.capturedAt));
  }
  return statements;
}

async function saveOddsReplay(db) {
  const kickoff = Date.UTC(2030, 5, 1, 12);
  const markets = [
    ['国际演示机构', 'international_1x2', [[2.25, 3.30, 3.20], [2.18, 3.32, 3.35], [2.07, 3.35, 3.55], [2.04, 3.38, 3.62]]],
    ['国际演示机构', 'international_asian_handicap', [[1.93, null, 1.95, -0.25], [1.91, null, 1.97, -0.25], [2.02, null, 1.86, -0.5], [2.00, null, 1.88, -0.5]]],
    ['竞彩演示样本', 'jingcai_1x2', [[2.15, 3.20, 3.08], [2.12, 3.22, 3.15], [2.02, 3.28, 3.28], [2.01, 3.29, 3.31]]],
    ['竞彩演示样本', 'jingcai_handicap_1x2', [[4.16, 3.75, 1.62, -1], [4.05, 3.72, 1.67, -1], [3.90, 3.65, 1.73, -1], [3.85, 3.63, 1.75, -1]]],
  ];
  const offsets = [2880, 360, 20, 5];
  const observations = markets.flatMap(([bookmaker, market, sample]) =>
    sample.map(([home, draw, away, line], index) => {
      const capturedAt = kickoff - offsets[index] * oddsMinute;
      return { bookmaker, market, capturedAt, updatedAt: capturedAt,
        prices: { home, ...(draw !== null ? { draw } : {}), away, ...(line !== undefined ? { line } : {}) } };
    }));
  const key = 'replay:b5';
  const result = await db.batch(writeOddsEvent(db, {
    key, provider: 'replay', kickoff, home: '青岚城', away: '云桥联', observations,
  }, Date.now()));
  return { key, inserted: result.slice(1).reduce((total, item) => total + item.meta.changes, 0) };
}

async function listOddsEvents(db, configured, sport) {
  const [{ results: events }, lastRun] = await Promise.all([
    db.prepare(`SELECT event_key AS key, provider, home, away, kickoff_at AS kickoff, sport_key AS sport
      FROM odds_events WHERE (? IS NULL OR sport_key = ?) ORDER BY provider, kickoff_at DESC LIMIT 36`).bind(sport,sport).all(),
    db.prepare(`SELECT started_at AS startedAt, status, saved, error, sport_key AS sport
      FROM odds_collection_runs WHERE (? IS NULL OR sport_key = ?) ORDER BY slot_at DESC LIMIT 1`).bind(sport,sport).first(),
  ]);
  return { markets: oddsMarkets, leagues:oddsLeagues, configured, events, lastRun };
}

async function readOddsHistory(db, key) {
  const event = await db.prepare('SELECT event_key AS key, provider, home, away, kickoff_at AS kickoff, cutoff_at AS cutoff FROM odds_events WHERE event_key = ?').bind(key).first();
  if (!event) return null;
  const { results } = await db.prepare(`
    WITH history AS (
      SELECT bookmaker, market, captured_at, provider_updated_at, stored_at, prices_json,
        ROW_NUMBER() OVER (PARTITION BY bookmaker, market ORDER BY captured_at ASC) AS first_rank,
        ROW_NUMBER() OVER (PARTITION BY bookmaker, market ORDER BY captured_at DESC) AS last_rank
      FROM odds_observations WHERE event_key = ? AND captured_at < ?
    )
    SELECT * FROM history WHERE first_rank = 1 OR last_rank <= 120 ORDER BY market, bookmaker, captured_at
  `).bind(key, event.cutoff).all();
  return { event, observations: results.map(row => ({
    bookmaker: row.bookmaker, market: row.market, capturedAt: row.captured_at,
    updatedAt: row.provider_updated_at, storedAt: row.stored_at, prices: JSON.parse(row.prices_json),
    first: row.first_rank === 1, latest: row.last_rank === 1,
    nearKickoff: row.captured_at >= event.cutoff - 60 * oddsMinute,
  })) };
}

function oddsQuota(headers, name) {
  const value = headers.get(name);
  if (value === null || !/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

const oddsErrorCodes = new Map([
  ['MISSING_KEY', 'missing_key'],
  ['INVALID_KEY', 'invalid_key'],
  ['DEACTIVATED_KEY', 'deactivated_key'],
  ['OUT_OF_USAGE_CREDITS', 'quota_exhausted'],
  ['EXCEEDED_FREQ_LIMIT', 'rate_limited'],
]);

const oddsFailureMessages = {
  missing_key: '供应商未收到密钥，请重新启用后检查连接。',
  invalid_key: '供应商报告密钥无效或未关联订阅，请核对控制台中的密钥。',
  deactivated_key: '供应商报告密钥已停用，请检查订阅状态。',
  quota_exhausted: 'The Odds API 额度已用完。',
  rate_limited: 'The Odds API 暂时限流，请稍后重试。',
  access_denied: '供应商拒绝访问，请检查密钥和套餐权限。',
};

async function oddsFailureStatus(response, remaining) {
  let code;
  try {
    const raw = await readSourceText(response.body, 'JSON', 4096);
    code = JSON.parse(raw)?.error_code;
  } catch {
    // Error bodies can be empty or non-JSON. Keep only known diagnostics.
  }
  const status = oddsErrorCodes.get(code);
  if (status) return status;
  if (response.status === 429) return 'rate_limited';
  if (remaining === 0) return 'quota_exhausted';
  if (response.status === 401 || response.status === 403) return 'access_denied';
  return 'upstream_error';
}

async function checkOddsConnection(db, apiKey, now, outbound) {
  if (!apiKey) return { status:'unconfigured' };
  const claim = await db.prepare(`
    INSERT INTO source_refresh(source,attempted_at,next_attempt_at,state,issues_json)
    VALUES ('the-odds-api-connection',?,?,'ready','[]')
    ON CONFLICT(source) DO UPDATE SET attempted_at=excluded.attempted_at,next_attempt_at=excluded.next_attempt_at
    WHERE source_refresh.next_attempt_at <= excluded.attempted_at
    RETURNING attempted_at
  `).bind(now,now+60_000).first();
  if (!claim) return { status:'cooldown' };

  const url = new URL('https://api.the-odds-api.com/v4/sports/');
  try {
    const response = await outbound(url,{
      headers:{ Accept:'application/json', 'x-api-key':apiKey }, redirect:'manual', signal:AbortSignal.timeout(7000),
    });
    const remaining = oddsQuota(response.headers,'x-requests-remaining');
    const used = oddsQuota(response.headers,'x-requests-used');
    const details = { checkedAt:Date.now(), remaining, used };
    if (!response.ok) {
      return { ...details, status: await oddsFailureStatus(response, remaining), httpStatus: response.status };
    }
    const raw = await readSourceText(response.body,'JSON',128*1024);
    let sports;
    try { sports = JSON.parse(raw); } catch { return { ...details, status:'invalid_response' }; }
    if (!Array.isArray(sports) || !sports.every(item => typeof item?.key === 'string' && typeof item.active === 'boolean')) {
      return { ...details, status:'invalid_response' };
    }
    const active = new Set(sports.filter(item => item.active).map(item => item.key));
    return { ...details, status:remaining === 0 ? 'quota_exhausted' : 'connected',
      leagues:Object.keys(oddsLeagues).filter(sport => active.has(sport)).map(sport => oddsLeagues[sport]) };
  } catch {
    return { status:'unavailable', checkedAt:Date.now() };
  }
}

async function collectLiveOdds(db, apiKey, now, outbound, sport) {
  const slot = Math.floor(now / oddsSlot) * oddsSlot;
  const through = now + 7 * 24 * 60 * oddsMinute;
  await db.prepare(`
    UPDATE odds_collection_runs SET status='failed', finished_at=?, error='采集未收尾：运行实例中断或超时。'
    WHERE status='running' AND slot_at<? AND started_at<=?
  `).bind(now, slot, now - oddsSlot).run();
  const claimed = await db.prepare(`
    INSERT INTO odds_collection_runs (slot_at, started_at, status, sport_key) VALUES (?, ?, 'running', ?)
    ON CONFLICT (slot_at) DO NOTHING RETURNING slot_at
  `).bind(slot, now,sport).first();
  if (!claimed) return { status: 'already_attempted' };

  let saved = 0;
  let status = 'failed';
  let issue = '上游连接失败或响应无效。';
  try {
    const url = new URL('https://api.the-odds-api.com/v4/sports/' + sport + '/odds');
    url.search = new URLSearchParams({
      bookmakers: 'pinnacle', markets: 'h2h,spreads', oddsFormat: 'decimal',
      commenceTimeFrom: new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z'),
      commenceTimeTo: new Date(through).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    });
    const response = await outbound(url, {
      headers: { Accept: 'application/json', 'x-api-key': apiKey }, signal: AbortSignal.timeout(8000), redirect: 'manual',
    });
    if (!response.ok) {
      const reason = await oddsFailureStatus(response, oddsQuota(response.headers, 'x-requests-remaining'));
      issue = oddsFailureMessages[reason] ?? '赔率服务返回 HTTP ' + response.status + '。';
    } else {
      const body = await response.json();
      const capturedAt = Date.now();
      const events = normalizeOddsFeed(body,capturedAt,sport,through);
      if (JSON.stringify(events).includes(JSON.stringify(apiKey).slice(1, -1))) {
        throw new Error('赔率响应包含敏感内容。');
      }
      if (body.length && !events.length) throw new Error('未识别到有效赛事');
      issue = null;
      for (const event of events) {
        if (!event.observations.length && event.kickoff > capturedAt) continue;
        const result = await db.batch(writeOddsEvent(db, event, capturedAt));
        saved += result.slice(1).reduce((total, item) => total + item.meta.changes, 0);
      }
      status = saved ? 'saved' : 'empty';
    }
  } catch {
    issue = saved ? '部分数据已保存，后续采集未完成。' : '上游连接失败、响应无效或写入中断。';
  }
  await db.prepare("UPDATE odds_collection_runs SET finished_at = ?, status = ?, saved = ?, error = ? WHERE slot_at = ? AND status='running'")
    .bind(Date.now(), status, saved, issue, slot).run();
  return { status, sport, saved, error: issue };
}
