const archiveSource = 'football-data-co-uk-d1';
const archiveCooldown = 96 * 60 * 60 * 1000;
const archiveMaxBytes = 384 * 1024;
const archivePageSize = 20;
const archiveLeagues = new Map([
  ['E0', { label: '英超', page: 'englandm.php' }],
  ['SP1', { label: '西甲', page: 'spainm.php' }],
  ['D1', { label: '德甲', page: 'germanym.php' }],
  ['I1', { label: '意甲', page: 'italym.php' }],
  ['F1', { label: '法甲', page: 'francem.php' }],
]);

class SourceInputError extends Error {}
class SourceSizeError extends SourceInputError {}

function europeanLeagueSeason(now) {
  const beijing = new Date(now + 8 * 60 * 60 * 1000);
  return beijing.getUTCFullYear() - Number(beijing.getUTCMonth() < 6);
}

function footballArchiveUrl(season, league) {
  const suffix = year => String(year % 100).padStart(2, '0');
  return 'https://football-data.co.uk/mmz4281/' + suffix(season) + suffix(season + 1) + '/' + league + '.csv';
}

async function downloadFootballDataCsv(url, outbound, timeout, normalize) {
  const alternate = new URL(url);
  alternate.hostname = 'www.football-data.co.uk';
  const issues = [];
  for (const endpoint of [url, alternate.href]) {
    try {
      const raw = await readUpstreamFile(outbound, endpoint, {
        format: 'CSV', accept: 'text/csv', maxBytes: archiveMaxBytes, timeout,
      });
      return { raw, normalized: normalize(raw), endpoint };
    } catch (failure) {
      issues.push(new URL(endpoint).hostname + ' · ' + upstreamIssue(failure));
    }
  }
  throw new SourceInputError(issues.join(' '));
}

async function readSourceText(body, format, maxBytes) {
  if (!body) throw new SourceInputError('未收到 ' + format + ' 内容。');
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let text = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new SourceSizeError(format + ' 超过 ' + maxBytes / 1024 + ' KB。');
      text += decoder.decode(value, { stream: true });
    }
  } catch (failure) {
    await reader.cancel().catch(() => {});
    if (failure instanceof SourceInputError) throw failure;
    throw new SourceInputError('无法读取完整的 UTF-8 ' + format + '。');
  } finally {
    reader.releaseLock();
  }
}

function parseArchiveCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let afterQuote = false;
  function pushField() {
    row.push(field);
    field = '';
    afterQuote = false;
  }
  function pushRow() {
    pushField();
    if (row.some(value => value.trim())) rows.push(row);
    row = [];
    if (rows.length > 400) throw new SourceInputError('CSV 超出单赛季行数。');
  }
  for (let index = 0; index < text.length; index++) {
    const ch = text[index];
    if (quoted) {
      if (ch === '"' && text[index + 1] === '"') {
        field += '"';
        index++;
      } else if (ch === '"') {
        quoted = false;
        afterQuote = true;
      } else {
        field += ch;
      }
    } else if (ch === ',') {
      pushField();
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[index + 1] === '\n') index++;
      pushRow();
    } else if (ch === '"' && !field && !afterQuote) {
      quoted = true;
    } else {
      if (afterQuote || ch === '"') throw new SourceInputError('CSV 引号格式无效。');
      field += ch;
    }
  }
  if (quoted) throw new SourceInputError('CSV 引号未闭合。');
  if (field || row.length || afterQuote) pushRow();
  return rows;
}

function archiveDate(value) {
  const parts = /^(\d{2})\/(\d{2})\/(\d{2}|\d{4})$/.exec(value);
  if (!parts) return null;
  const [, day, month, year] = parts;
  const date = (year.length === 2 ? '20' + year : year) + '-' + month + '-' + day;
  return validDate(date) ? date : null;
}

function archiveNumber(value, minimum, maximum) {
  if (!/^-?\d+(?:\.\d+)?$/.test(value)) return null;
  const number = Number(value);
  return number >= minimum && number <= maximum ? number : null;
}

function archiveQuote(read, bookmaker, market, phase, columns, lineColumn = null) {
  const prices = columns.map(column => archiveNumber(read(column), 1.001, 1000));
  const line = lineColumn ? archiveNumber(read(lineColumn), -20, 20) : null;
  if (prices.includes(null) || (lineColumn && (line === null || !Number.isInteger(line * 4)))) return null;
  return { bookmaker, market, phase, prices, line };
}

function normalizeArchive(text, season, now, league) {
  const rows = parseArchiveCsv(text.replace(/^\uFEFF/, ''));
  const headings = rows.shift()?.map(value => value.trim());
  const required = ['Div','Date','HomeTeam','AwayTeam','FTHG','FTAG','FTR','AvgH','AvgD','AvgA','AvgCH','AvgCD','AvgCA'];
  if (!headings || new Set(headings).size !== headings.length || required.some(name => !headings.includes(name))) {
    throw new SourceInputError('CSV 缺少 Football-Data 档案字段。');
  }
  const indexes = new Map(headings.map((name, index) => [name, index]));
  const earliest = season + '-07-01';
  const latest = season + 1 + '-07-01';
  const today = new Date(now + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const archiveKeys = new Set();
  const matches = rows.map(row => {
    const read = name => row[indexes.get(name)]?.trim() ?? '';
    const date = archiveDate(read('Date'));
    const home = read('HomeTeam'), away = read('AwayTeam');
    const score = ['FTHG','FTAG'].map(name => archiveNumber(read(name), 0, 40));
    const outcome = ['A','D','H'][Math.sign(score[0] - score[1]) + 1];
    const key = JSON.stringify([date,home,away]);
    if (read('Div') !== league || !date || date < earliest || date >= latest || date > today ||
        !sourceName(home) || !sourceName(away) || home === away || !score.every(Number.isInteger) ||
        read('FTR') !== outcome || archiveKeys.has(key)) {
      throw new SourceInputError('档案有无效赛果、重复比赛，或与所选联赛和赛季不符。');
    }
    archiveKeys.add(key);
    const quotes = [];
    for (const phase of ['early','closing']) {
      const c = phase === 'early' ? '' : 'C';
      for (const [bookmaker, prefix] of [['市场平均','Avg'], ['Bet365','B365'], ['Pinnacle','PS']]) {
        quotes.push(archiveQuote(read, bookmaker, '1x2', phase, ['H','D','A'].map(suffix => prefix + c + suffix)));
      }
      quotes.push(archiveQuote(read, '市场平均', 'asian', phase,
        ['AHH','AHA'].map(suffix => 'Avg' + c + suffix), 'AH' + c + 'h'));
      quotes.push(archiveQuote(read, '市场平均', 'totals', phase, ['>2.5','<2.5'].map(suffix => 'Avg' + c + suffix)));
    }
    const stats = [
      ['xg','HxG','AxG'], ['shots','HS','AS'], ['onTarget','HST','AST'],
      ['corners','HC','AC'], ['fouls','HF','AF'], ['yellow','HY','AY'], ['red','HR','AR'],
    ].map(([name,h,a]) => [name, [archiveNumber(read(h),0,100), archiveNumber(read(a),0,100)]]);
    return { date, home, away, score, odds: quotes.filter(Boolean), stats: Object.fromEntries(stats) };
  });
  if (!matches.length || !matches.some(match => match.odds.length)) throw new SourceInputError('档案里没有可用的赔率记录。');
  return matches.sort((a,b) => b.date.localeCompare(a.date) || a.home.localeCompare(b.home));
}

async function saveArchive(db, text, season, now, method, league, download) {
  const matches = download?.normalized ?? normalizeArchive(text, season, now, league);
  const bytes = new TextEncoder().encode(text);
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map(byte => byte.toString(16).padStart(2, '0')).join('');
  await db.prepare(`
    INSERT INTO football_data_archives (season,source_url,imported_at,method,digest,raw_csv,matches_json,league)
    VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(season,digest) DO NOTHING
  `).bind(season,download?.endpoint ?? footballArchiveUrl(season,league),
    now,method,digest,text,JSON.stringify(matches),league).run();
  const stored = await db.prepare('SELECT id FROM football_data_archives WHERE season=? AND league=? AND digest=?')
    .bind(season,league,digest).first();
  return stored?.id ?? null;
}

function readArchiveSnapshot(db, season, league) {
  return db.prepare(`SELECT a.id,a.source_url,a.imported_at,a.method,a.matches_json
    FROM football_data_archive_active AS active JOIN football_data_archives AS a ON a.id=active.archive_id
    WHERE active.season=? AND active.league=?`).bind(season,league).first();
}

async function activateArchive(db, request, season, now, league) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return error('档案切换需要 JSON 格式。',415);
  }
  let input;
  try { input = JSON.parse(await readSourceText(request.body,'JSON',2048)); }
  catch { return error('档案切换请求无效。',400); }
  const { archiveId,currentArchiveId } = input ?? {};
  if (![archiveId,currentArchiveId].every(id => Number.isSafeInteger(id) && id > 0)) {
    return error('请选择有效的档案版本。',400);
  }
  const selected = await db.prepare(`UPDATE football_data_archive_active SET archive_id=?
    WHERE season=? AND league=? AND archive_id=?
      AND EXISTS (SELECT 1 FROM football_data_archives WHERE id=? AND season=? AND league=?)
    RETURNING archive_id`)
    .bind(archiveId,season,league,currentArchiveId,archiveId,season,league).first();
  if (!selected) return error('档案版本不可用或当前版本已改变，请重新读取后再切换。',409);
  return reply(await readArchive(db,season,now,0,league));
}

async function readArchiveMarketBacktest(db, season, selection) {
  const leagues = [...archiveLeagues].filter(([code]) => !selection || code === selection);
  const outcomes = ['H','D','A'];
  const rows = await Promise.all(leagues.map(async ([league,{label}]) => {
    const archive = await readArchiveSnapshot(db,season,league);
    const matches = archive ? JSON.parse(archive.matches_json) : [];
    const summary = { league,label,total:matches.length,evaluated:0,hits:0,missing:0,tied:0,
      archiveId:archive?.id ?? null,resultThrough:matches[0]?.date ?? null };
    const details = [];
    for (const {date,home,away,score,odds} of matches) {
      const prices = odds.find(quote => quote.phase === 'early' && quote.market === '1x2' &&
        quote.bookmaker === '市场平均')?.prices ?? null;
      const minimum = prices ? Math.min(...prices) : null;
      const choices = prices?.flatMap((price,index) => price === minimum ? [outcomes[index]] : []) ?? [];
      const predicted = choices.length === 1 ? choices[0] : null;
      const actual = outcomes[1-Math.sign(score[0]-score[1])];
      const hit = predicted === null ? null : predicted === actual;
      if (!prices) summary.missing++;
      else if (predicted === null) summary.tied++;
      else {
        summary.evaluated++;
        if (hit) summary.hits++;
      }
      if (details.length < 20) details.push({ date,home,away,score,prices,predicted,actual,hit });
    }
    return { summary,details };
  }));
  const summaries = rows.map(row => row.summary);
  const totals = {total:0,evaluated:0,hits:0,missing:0,tied:0};
  for (const summary of summaries) {
    for (const field of Object.keys(totals)) totals[field] += summary[field];
  }
  const details = rows.flatMap(row => row.details.map(match => ({ ...match, league:row.summary.label })))
    .sort((a,b) => b.date.localeCompare(a.date)).slice(0,20);
  return { strategy:'archive-market-early-1x2-v1',season,totals,leagues:summaries,details };
}

async function readFootballDataRefresh(db, now) {
  const row = await db.prepare('SELECT state,attempted_at,next_attempt_at,issues_json FROM source_refresh WHERE source=?')
    .bind(archiveSource).first();
  return row ? {
    state: row.state, lastAttemptAt: row.attempted_at, nextAttemptAt: row.next_attempt_at,
    issue: JSON.parse(row.issues_json)[0] ?? null, allowed: row.next_attempt_at <= now,
  } : { allowed: true };
}

function archivePrematchForm(match, matches) {
  function recentFor(team) {
    return matches.filter(row => row.date < match.date && (row.home === team || row.away === team))
      .slice(0,5).map(row => {
        const isHome = row.home === team;
        const [goalsFor,goalsAgainst] = isHome ? row.score : [row.score[1],row.score[0]];
        return {
          date:row.date, opponent:isHome ? row.away : row.home, venue:isHome ? 'home' : 'away',
          goalsFor, goalsAgainst, result:teamFormResult(goalsFor,goalsAgainst),
        };
      });
  }
  return { before:match.date, home:recentFor(match.home), away:recentFor(match.away) };
}

async function readArchive(db, season, now, page, league, submittedArchiveId = null) {
  const [snapshot,refresh,{ results: coverage },{ results: versions }] = await Promise.all([
    readArchiveSnapshot(db,season,league), readFootballDataRefresh(db,now),
    db.prepare(`
      SELECT active.league,json_array_length(a.matches_json) AS total
      FROM football_data_archive_active AS active JOIN football_data_archives AS a ON a.id=active.archive_id
      WHERE active.season=?
    `).bind(season).all(),
    db.prepare(`SELECT id,imported_at AS importedAt,method,json_array_length(matches_json) AS total,
      json_extract(matches_json,'$[0].date') AS resultThrough
      FROM football_data_archives WHERE season=? AND league=? ORDER BY id DESC
    `).bind(season,league).all(),
  ]);
  const matches = snapshot ? JSON.parse(snapshot.matches_json) : [];
  const pageMatches = matches.slice(page * archivePageSize,(page+1)*archivePageSize)
    .map(match => ({ ...match, prematchForm:archivePrematchForm(match,matches) }));
  return {
    league, season, url: snapshot?.source_url ?? footballArchiveUrl(season,league),
    importedAt: snapshot?.imported_at ?? null, method: snapshot?.method ?? null,
    sourcePage: 'https://football-data.co.uk/' + archiveLeagues.get(league).page,
    archiveId: snapshot?.id ?? null, submittedArchiveId, versions,
    resultThrough: matches[0]?.date ?? null,
    coverage: [...archiveLeagues].flatMap(([code,{ label }]) => {
      const item = coverage.find(row => row.league === code);
      return item ? [{ ...item, label }] : [];
    }),
    total: matches.length, page, pageSize: archivePageSize, matches:pageMatches,
    refresh,
  };
}

function claimFootballDataDownload(db, now) {
  return db.prepare(`
    INSERT INTO source_refresh (source,attempted_at,next_attempt_at,state,issues_json)
    VALUES (?,?,?,'collecting','[]')
    ON CONFLICT(source) DO UPDATE SET attempted_at=excluded.attempted_at,next_attempt_at=excluded.next_attempt_at,
      state='collecting',issues_json='[]'
    WHERE source_refresh.next_attempt_at <= excluded.attempted_at
    RETURNING attempted_at
  `).bind(archiveSource,now,now+archiveCooldown).first();
}

function finishFootballDataDownload(db, now, issue) {
  return db.prepare('UPDATE source_refresh SET state=?,issues_json=? WHERE source=? AND attempted_at=?')
    .bind(issue ? 'unavailable' : 'ready',issue ? JSON.stringify([issue]) : '[]',archiveSource,now).run();
}

async function refreshArchive(db, season, now, outbound, league) {
  if (!await claimFootballDataDownload(db,now)) return readArchive(db,season,Date.now(),0,league);
  let issue = null;
  let submittedArchiveId = null;
  try {
    const download = await downloadFootballDataCsv(footballArchiveUrl(season, league), outbound, 4_000,
      raw => normalizeArchive(raw, season, Date.now(), league));
    submittedArchiveId = await saveArchive(db, download.raw, season, Date.now(), 'source-download', league, download);
  } catch (failure) {
    issue = archiveLeagues.get(league).label + '更新：' +
      (failure instanceof SourceInputError ? failure.message : '档案来源暂不可达，或保存未完成。');
  }
  await finishFootballDataDownload(db,now,issue);
  return readArchive(db,season,Date.now(),0,league,submittedArchiveId);
}

async function importArchiveFile(db, request, season, now, league) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'text/csv') {
    return error('请选择 Football-Data 的对应联赛 CSV。',415);
  }
  let submittedArchiveId;
  try {
    submittedArchiveId = await saveArchive(db,await readSourceText(request.body,'CSV',archiveMaxBytes),season,now,'file-import',league);
  } catch (failure) {
    if (failure instanceof SourceInputError) return error(failure.message,failure instanceof SourceSizeError ? 413 : 400);
    throw failure;
  }
  return reply(await readArchive(db,season,now,0,league,submittedArchiveId));
}
