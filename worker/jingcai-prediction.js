const jingcaiLeagues = new Map([
  ['英超', ['en.1', 'soccer_epl']], ['西甲', ['es.1', 'soccer_spain_la_liga']],
  ['德甲', ['de.1', 'soccer_germany_bundesliga']], ['意甲', ['it.1', 'soccer_italy_serie_a']],
  ['法甲', ['fr.1', 'soccer_france_ligue_one']],
]);
const jingcaiTeamNames = new Map([
  ['诺丁汉森林', ['Nottingham Forest', "Nott'm Forest", 'Nottm Forest']], ['切尔西', ['Chelsea']],
  ['利兹联', ['Leeds United', 'Leeds']], ['考文垂', ['Coventry City', 'Coventry']],
  ['曼联', ['Manchester United', 'Man United']], ['布伦特福德', ['Brentford']],
  ['伊普斯维奇', ['Ipswich Town', 'Ipswich']], ['阿斯顿维拉', ['Aston Villa']],
  ['阿森纳', ['Arsenal']], ['曼城', ['曼彻斯特城', 'Manchester City', 'Man City']], ['利物浦', ['Liverpool']],
  ['热刺', ['Tottenham Hotspur', 'Tottenham']], ['托特纳姆热刺', ['Tottenham Hotspur', 'Tottenham']],
  ['埃弗顿', ['Everton']], ['富勒姆', ['Fulham']], ['桑德兰', ['Sunderland']],
  ['纽卡斯尔联', ['Newcastle United', 'Newcastle']], ['伯恩茅斯', ['Bournemouth']],
  ['布莱顿', ['Brighton & Hove Albion', 'Brighton']], ['水晶宫', ['Crystal Palace']],
  ['赫尔城', ['Hull City', 'Hull']],
  ['云达不来梅', ['Werder Bremen']], ['不来梅', ['Werder Bremen']],
  ['门兴格拉德巴赫', ['Borussia Mönchengladbach', 'Mönchengladbach', "M'gladbach"]],
  ['帕德博恩', ['Paderborn 07', 'Paderborn']], ['沙尔克04', ['Schalke 04', 'Schalke']],
  ['科隆', ['1. FC Köln', 'Köln', 'FC Koln', 'Cologne']], ['埃尔沃斯贝格', ['Elversberg', 'SV 07 Elversberg']],
  ['汉堡', ['Hamburger SV', 'Hamburg']], ['拜仁慕尼黑', ['Bayern München', 'Bayern Munich']],
  ['美因茨', ['Mainz 05', 'Mainz', '1. FSV Mainz 05', 'FSV Mainz 05']], ['柏林联合', ['Union Berlin', '1. FC Union Berlin']],
  ['斯图加特', ['Stuttgart']], ['法兰克福', ['Eintracht Frankfurt', 'Frankfurt']],
  ['多特蒙德', ['Borussia Dortmund', 'Dortmund']], ['勒沃库森', ['Bayer 04 Leverkusen', 'Bayer Leverkusen', 'Leverkusen']],
  ['弗赖堡', ['SC Freiburg', 'Freiburg']], ['RB莱比锡', ['RB Leipzig', 'Leipzig']],
  ['霍芬海姆', ['TSG 1899 Hoffenheim', 'TSG Hoffenheim', 'Hoffenheim']], ['奥格斯堡', ['FC Augsburg', 'Augsburg']],
  ['布雷斯特', ['Stade Brestois 29', 'Brest']], ['巴黎FC', ['Paris FC']],
  ['勒芒', ['Le Mans']], ['里尔', ['Lille OSC', 'Lille']],
  ['巴黎圣日耳曼', ['Paris Saint-Germain', 'Paris SG', 'PSG']], ['马赛', ['Olympique de Marseille', 'Marseille']],
  ['图卢兹', ['Toulouse FC', 'Toulouse']], ['雷恩', ['Stade Rennais FC 1901', 'Stade Rennais', 'Rennes']],
  ['里昂', ['Olympique Lyonnais', 'Lyon']], ['摩纳哥', ['AS Monaco FC', 'Monaco']],
  ['朗斯', ['Racing Club de Lens', 'RC Lens', 'Lens']], ['欧塞尔', ['AJ Auxerre', 'Auxerre']],
  ['昂热', ['Angers SCO', 'Angers']], ['洛里昂', ['FC Lorient', 'Lorient']],
  ['勒阿弗尔', ['Le Havre AC', 'Le Havre']], ['尼斯', ['OGC Nice', 'Nice']],
  ['斯特拉斯堡', ['RC Strasbourg Alsace', 'RC Strasbourg', 'Strasbourg']],
  ['特鲁瓦', ['ES Troyes AC', 'Troyes AC', 'Troyes']],
  ['威尼斯', ['Venezia']], ['博洛尼亚', ['Bologna', 'Bologna 1909']],
  ['弗罗西诺内', ['Frosinone']], ['帕尔马', ['Parma']], ['都灵', ['Torino']], ['拉齐奥', ['Lazio']],
  ['国际米兰', ['Inter Milan', 'Inter', 'Internazionale', 'Internazionale Milano']], ['国米', ['Inter', 'Inter Milan', 'Internazionale']],
  ['热那亚', ['Genoa']], ['尤文图斯', ['Juventus']], ['尤文', ['Juventus']],
  ['AC米兰', ['Milan', 'AC Milan']], ['那不勒斯', ['SSC Napoli', 'Napoli']],
  ['乌迪内斯', ['Udinese Calcio', 'Udinese']], ['佛罗伦萨', ['ACF Fiorentina', 'Fiorentina']],
  ['萨索洛', ['US Sassuolo Calcio', 'Sassuolo']], ['科莫', ['Como 1907', 'Como']],
  ['罗马', ['Roma']], ['亚特兰大', ['Atalanta', 'Atalanta BC']], ['维罗纳', ['Hellas Verona', 'Verona']],
  ['卡利亚里', ['Cagliari', 'Cagliari Calcio']], ['莱切', ['Lecce', 'US Lecce']], ['比萨', ['Pisa', 'Pisa Sporting Club']],
  ['克雷莫纳', ['Cremonese']], ['蒙扎', ['Monza']], ['萨勒尼塔纳', ['Salernitana']],
  ['恩波利', ['Empoli']], ['斯佩齐亚', ['Spezia']], ['萨姆普多利亚', ['Sampdoria']],
  ['巴勒莫', ['Palermo']], ['费拉拉', ['SPAL']], ['切塞纳', ['Cesena']],
  ['莱万特', ['Levante UD', 'Levante']], ['桑坦德竞技', ['Racing Santander', 'Real Racing Club']],
  ['皇家贝蒂斯', ['Real Betis', 'Betis']], ['巴列卡诺', ['Rayo Vallecano', 'Vallecano']],
  ['埃尔切', ['Elche']], ['马德里竞技', ['Atlético Madrid', 'Ath Madrid', 'Atletico de Madrid']],
  ['皇家马德里', ['Real Madrid']], ['皇马', ['Real Madrid']],
  ['巴塞罗那', ['Barcelona']], ['巴萨', ['Barcelona']], ['毕尔巴鄂竞技', ['Athletic Club', 'Ath Bilbao']],
  ['瓦伦西亚', ['Valencia CF', 'Valencia']], ['奥萨苏纳', ['CA Osasuna', 'Osasuna']],
  ['塞维利亚', ['Sevilla']], ['赫塔费', ['Getafe', 'Getafe CF']], ['皇家社会', ['Real Sociedad']],
  ['比利亚雷亚尔', ['Villarreal']], ['维戈塞尔塔', ['Celta Vigo', 'Celta de Vigo', 'Celta']],
  ['塞尔塔', ['Celta Vigo', 'Celta de Vigo', 'Celta']], ['赫罗纳', ['Girona']],
  ['西班牙人', ['Espanyol', 'Espanol', 'RCD Espanyol']], ['马略卡', ['Mallorca', 'RCD Mallorca']],
  ['阿拉维斯', ['Deportivo Alavés', 'Alavés']], ['皇家奥维耶多', ['Real Oviedo', 'Oviedo']],
  ['拉斯帕尔马斯', ['Las Palmas']], ['巴拉多利德', ['Real Valladolid', 'Valladolid']],
  ['格拉纳达', ['Granada']], ['加的斯', ['Cádiz']], ['阿尔梅里亚', ['Almería']],
  ['拉科鲁尼亚', ['RC Deportivo La Coruña', 'Deportivo La Coruña', 'La Coruna']],
]);
const jingcaiVerifiedReschedules = [{
  league: '英超', home: '埃弗顿', away: '利物浦',
  originalDate: '2026-11-28', date: '2026-11-29', kickoff: '2026-11-29T12:00:00.000Z',
  source: { name:'英超官方改期公告', url:'https://www.premierleague.com/en/news/4725630/merseyside-derby-two-other-everton-november-fixtures-moved' },
}, {
  league: '英超', home: '阿森纳', away: '曼城',
  originalDate: '2026-11-28', date: '2026-11-29', kickoff: '2026-11-29T16:30:00.000Z',
  source: { name:'英超官方改期公告', url:'https://www.premierleague.com/en/news/4725574' },
}];
const jingcaiPredictionBudget = 28_000;
const jingcaiActiveStates = ['queued', 'collecting', 'running'];
const jingcaiTimeout = '本次预测等待超时。';

function jingcaiClubKey(name) {
  return name.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')
    .replace(/\b(?:fc|afc|cf|ac|as|sv|vfb|sc|ss|ud|calcio)\b/g, '')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

function jingcaiTeamsEqual(name, officialName) {
  const key = jingcaiClubKey(name);
  return [officialName, ...(jingcaiTeamNames.get(officialName) ?? [])].some(alias => jingcaiClubKey(alias) === key);
}

function jingcaiFixtureTeamsMatch(candidate, sale) {
  return jingcaiTeamsEqual(candidate.home,sale.home) && jingcaiTeamsEqual(candidate.away,sale.away);
}

function jingcaiFixtureReschedule(candidate, sale) {
  return jingcaiVerifiedReschedules.find(entry => entry.league === sale.league &&
    entry.home === sale.home && entry.away === sale.away && entry.originalDate === candidate.date &&
    Date.parse(entry.kickoff) === Date.parse(sale.kickoff) && jingcaiFixtureTeamsMatch(candidate,sale));
}

function jingcaiFixtureMatches(candidate, sale) {
  const kickoff = new Date(sale.kickoff);
  if (candidate.kickoff) {
    return (Date.parse(candidate.kickoff) === Number(kickoff) && jingcaiFixtureTeamsMatch(candidate, sale)) ||
      Boolean(jingcaiFixtureReschedule(candidate, sale));
  }
  const sameDate = candidate.date === kickoff.toISOString().slice(0,10) || candidate.date === timestamp.format(kickoff);
  return sameDate ? jingcaiFixtureTeamsMatch(candidate,sale) : Boolean(jingcaiFixtureReschedule(candidate,sale));
}

function jingcaiArchiveName(name, archiveNames) {
  const eplName = premierLeagueArchiveNames.get(name);
  if (archiveNames.includes(eplName)) return eplName;
  const aliases = [name];
  for (const [label, equivalents] of jingcaiTeamNames) {
    if (jingcaiTeamsEqual(name,label)) aliases.push(...equivalents);
  }
  const names = archiveNames.filter(candidate => aliases.some(alias => jingcaiClubKey(alias) === jingcaiClubKey(candidate)));
  return names.length === 1 ? names[0] : undefined;
}

async function jingcaiMarkets(db, sales, asOf) {
  const times = sales.map(sale => Date.parse(sale.kickoff));
  const { results } = await db.prepare(`
    WITH snapshots AS (
      SELECT e.event_key AS key,e.home,e.away,e.sport_key AS sport,e.kickoff_at AS kickoff,e.cutoff_at AS cutoff,
        o.bookmaker,o.market,o.captured_at AS capturedAt,o.provider_updated_at AS updatedAt,o.prices_json,
        ROW_NUMBER() OVER (PARTITION BY e.event_key,o.bookmaker,o.market ORDER BY o.captured_at DESC) AS latest
      FROM odds_events e LEFT JOIN odds_observations o ON o.event_key=e.event_key
        AND o.captured_at<e.cutoff_at AND o.captured_at<=? AND o.stored_at<=? AND o.provider_updated_at<=o.captured_at
      WHERE e.provider='the-odds-api' AND e.kickoff_at BETWEEN ? AND ?
    )
    SELECT * FROM snapshots WHERE latest=1
  `).bind(asOf,asOf,Math.min(...times),Math.max(...times)).all();
  const events = new Map();
  for (const row of results) {
    if (!events.has(row.key)) events.set(row.key,{ ...row, quotes:[] });
    if (row.market) events.get(row.key).quotes.push({
      source: 'The Odds API', bookmaker: row.bookmaker, market: row.market, label: oddsMarkets[row.market],
      capturedAt: row.capturedAt, updatedAt: row.updatedAt, prices: JSON.parse(row.prices_json),
    });
  }
  return sales.map((sale,i) => {
    const sport = jingcaiLeagues.get(sale.league)?.[1];
    const matched = [...events.values()].filter(event => event.sport===sport && event.kickoff===times[i] &&
      jingcaiTeamsEqual(event.home,sale.home) && jingcaiTeamsEqual(event.away,sale.away));
    return matched.length===1 ? { cutoff:matched[0].cutoff, quotes:matched[0].quotes } : null;
  });
}

async function collectJingcaiInputs(db, sales, env, deadline) {
  const now = Date.now();
  const reports = collectPredictionReports(db, sales, env, Math.min(now + automaticReportBudget, deadline - 13_000));
  const season = europeanLeagueSeason(now);
  const leagues = new Map(sales.map(sale => [sale.league, jingcaiLeagues.get(sale.league)]).filter(([, value]) => value));
  const collect = [];
  const fixtureSources = [];
  for (const [label, [league]] of leagues) {
    const source = footballFixtureSource(season,league);
    const leagueSales = sales.filter(sale => sale.league === label);
    const selection = {
      requested: leagueSales.length,
      accept: match => leagueSales.some(sale => jingcaiFixtureMatches(match,sale)),
      reschedule: match => leagueSales.map(sale => jingcaiFixtureReschedule(match,sale)).find(Boolean),
      archiveName: jingcaiArchiveName,
    };
    fixtureSources.push({ label, source, selection, archive: archiveFixtureLeagues.get(league) });
    collect.push(refreshFootballFixtures(db,source,'upcoming',now,env,selection));
  }
  const oldestArchive = await Promise.all(fixtureSources.map(async ({archive}) => {
    const snapshot = await readArchiveSnapshot(db,season,archive);
    return !snapshot || snapshot.imported_at <= now - archiveCooldown ? archive : null;
  }));
  const archive = oldestArchive.find(Boolean);
  if (archive) collect.push(refreshArchive(db,season,now,env.archiveOutbound ?? fetchModelProvider,archive));
  await Promise.allSettled(collect);
  const lookupAt = Date.now();
  const fixtures = await Promise.all(fixtureSources.map(async ({label,source,selection}) => {
    const view = await readFootballFixtures(db,source,'upcoming',lookupAt,selection);
    return [label, view];
  }));
  const automatic = await reports;
  const byLeague = new Map(fixtures);
  const candidates = sales.map(sale => {
    const view = byLeague.get(sale.league);
    return { view, matches: view?.matches.filter(match => jingcaiFixtureMatches(match,sale)) ?? [] };
  });
  const asOf = Date.now();
  const needsWeekly = candidates.some(({view,matches}) => view && matches.length === 0);
  const [weekly, manual] = await Promise.all([
    needsWeekly ? readWeeklyOdds(db,asOf,asOf).catch(() => null) : null,
    readReportsByKey(db,sales.map(jingcaiReportKey),asOf),
  ]);
  return Promise.all(sales.map(async (sale, index) => {
    const { view, matches } = candidates[index];
    const fixture = matches.length === 1 ? matches[0]
      : view && matches.length === 0 && weekly ? await readWeeklyFixtureFacts(db,sale,season,asOf,weekly) : null;
    const fixtureGap = fixture ? null : [
      !view ? '该联赛尚未接入球队赛程和战绩。' : !view.capturedAt ? '未取得可用的联赛赛程快照。'
        : '已入库的联赛赛程未能唯一匹配本场对阵和开球时间。',
      view?.issue,
    ].filter(Boolean).join(' ');
    const supplement = manual.get(jingcaiReportKey(sale));
    const manualReports = fixture && mergeJingcaiReports(fixture.inputPreview.reports,
      Date.parse(supplement?.capturedAt) < Date.parse(sale.kickoff) ? supplement : null);
    return { sale, fixture, fixtureGap, season, manualReports, automatic: automatic[index] };
  }));
}

async function readWeeklyFixtureFacts(db, sale, season, asOf, weekly) {
  const league = jingcaiLeagues.get(sale.league)[0];
  const row = findWeeklyFixture(weekly,sale,asOf);
  if (!row) return null;
  const archive = await readArchiveSnapshot(db,season,archiveFixtureLeagues.get(league));
  if (!archive || archive.imported_at > asOf) return null;
  const dataset = teamFormDataset('Football-Data.co.uk',archive.source_url,archive.imported_at,
    JSON.parse(archive.matches_json),beijingDays(asOf)[0]);
  const home = jingcaiArchiveName(row.home,dataset.teamNames);
  const away = jingcaiArchiveName(row.away,dataset.teamNames);
  if (!home || !away || home === away) return null;
  const match = { date:row.date, round:'轮次待核实', home:row.home, away:row.away };
  const facts = fixtureSeasonForm(dataset,row.date,home,away);
  const results = { id:archive.id, source:dataset.source, url:dataset.url,
    capturedAt:new Date(dataset.capturedAt).toISOString() };
  const source = { ...footballFixtureSource(season,league), url:weekly.url, providerName:'Football-Data 周度赛程' };
  const inputPreview = fixtureInputPreview(match,{ ...facts,results },source,weekly.capturedAt);
  return { inputPreview, exactKickoffOnly:true };
}

async function refreshPredictionComparisons(db, sales, oddsKey, env, date) {
  const now = Date.now();
  const updates = [refreshSuperscoreMarkets(db, date, now, env).then(async () => {
    const snapshots = await readJingcaiMarketSnapshots(db, date);
    await readMarketHandicaps(db, date, sales, snapshots, Date.now(), env, true);
  })];
  if (oddsKey) updates.push((async () => {
    const markets = await jingcaiMarkets(db, sales, now);
    const sale = sales.find((item, index) => jingcaiLeagues.has(item.league) &&
      (!markets[index]?.quotes.length || markets[index].quotes.every(quote => now - quote.capturedAt >= oddsSlot)));
    if (sale) {
      await collectLiveOdds(db, oddsKey, now, env.oddsOutbound ?? fetchModelProvider, jingcaiLeagues.get(sale.league)[1]);
    }
  })());
  await Promise.allSettled(updates);
}

async function readPredictionQuoteSet(db, sales, date, asOf, latestWeeklyAt) {
  const [markets, snapshots, weekly] = await Promise.all([
    jingcaiMarkets(db, sales, asOf), readJingcaiMarketSnapshots(db, date), readWeeklyOdds(db, asOf, latestWeeklyAt),
  ]);
  return { markets, snapshots, weekly };
}

function modelMarketReference(plays, international, weekly, asOf) {
  const fixed = Object.fromEntries(Object.entries(plays).flatMap(([type, play]) => {
    const prices = Object.fromEntries(Object.entries(play.prices ?? {}).filter(([, price]) => Number.isFinite(price) && price > 1));
    if (!Object.keys(prices).length) return [];
    return [[type, { prices, source: play.source, capturedAt: play.capturedAt,
      ...(play.updatedAt && { updatedAt: play.updatedAt }), ...(type === 'handicap' && { line: play.line }) }]];
  }));
  if (Object.keys(fixed).length || international.length || weekly.length) {
    return { asOf: new Date(asOf).toISOString(), plays: fixed, international, weekly };
  }
  return null;
}

async function readModelMarketReferences(db, sales, date, asOf) {
  const { markets, snapshots, weekly } = await readPredictionQuoteSet(db, sales, date, asOf, asOf);
  return sales.map((sale, index) => modelMarketReference(marketsForJingcaiSale(snapshots, sale, asOf),
    markets[index]?.quotes ?? [], weeklyOddsForJingcai(weekly, sale, asOf), asOf));
}

async function waitForModelMarketCollection(refresh, deadline) {
  const waitMs = Math.min(750, deadline - Date.now() - 13_500);
  if (waitMs <= 0) return;
  let timer;
  try {
    await Promise.race([refresh, new Promise(resolve => { timer = setTimeout(resolve, waitMs); })]);
  } finally {
    clearTimeout(timer);
  }
}

function liveComparisonGap(sport, configured, run, asOf) {
  if (!sport) return '实时国际赔率源当前未接入该联赛。';
  if (!configured) return '实时国际赔率接口未配置，本次也无同场已存报价。';
  if (run?.status === 'running') return '该联赛的实时赔率仍在采集，截止时未取得同场报价。';
  if (run?.status === 'failed') return '该联赛最近一次实时赔率采集失败。' + (run.error ? ' ' + run.error : '');
  if (run?.finished_at > asOf) return '该联赛最近一次采集在对照截止后完成，截止时暂无同场报价。';
  if (run?.status === 'empty') return '该联赛最近一次采集没有返回可用报价，本次也无同场已存报价。';
  return '截止时没有匹配同场的有效实时赔率。';
}

function appendMarketAssessment(match, input) {
  return { ...match, dataAssessment: { ...match.dataAssessment,
    missing: [...match.dataAssessment.missing, ...marketDataGaps(input)] } };
}

async function addPredictionComparisons(db, sales, matches, date, asOf, env, oddsConfigured) {
  const [{ markets, snapshots, weekly }, officialHandicaps, superscore, { results: oddsRuns }] = await Promise.all([
    readPredictionQuoteSet(db, sales, date, asOf), readJingcaiHandicaps(db, date),
    db.prepare('SELECT state,issues_json FROM source_refresh WHERE source=?').bind(jingcaiMarketKey(date, 'superscore')).first(),
    db.prepare(`SELECT sport_key,status,error,finished_at FROM odds_collection_runs
      WHERE slot_at IN (SELECT MAX(slot_at) FROM odds_collection_runs GROUP BY sport_key)`).all(),
  ]);
  const later = Date.now();
  const laterSnapshots = snapshots.filter(snapshot => snapshot.capturedAt > asOf);
  const issue = superscore && JSON.parse(superscore.issues_json)[0];
  const runs = new Map(oddsRuns.map(run => [run.sport_key, run]));
  return matches.map((match, index) => {
    if (!match) return match;
    const sale = sales[index];
    const plays = marketsForJingcaiSale(snapshots, sale, asOf);
    const marketQuotes = markets[index]?.quotes ?? [];
    const weeklyQuotes = weeklyOddsForJingcai(weekly, sale, asOf);
    const handicap = plays.handicap ?? jingcaiHandicapForSale(officialHandicaps, sale, asOf);
    const laterPlays = marketsForJingcaiSale(laterSnapshots, sale, later);
    const laterHandicap = laterPlays.handicap ?? jingcaiHandicapForSale(officialHandicaps, sale, later);
    const sport = jingcaiLeagues.get(sale.league)?.[1];
    const jingcaiReason = Object.keys(plays).length ? '同场竞彩报价快照未收录该玩法。'
      : superscore?.state === 'unavailable' && issue ? '竞彩报价源未取得可用资料。 ' + issue
        : !env.JINGCAI_SUPERSCORE_TOKEN?.trim() ? '自动竞彩报价源未配置授权，截止时也无同场导入报价。'
          : superscore?.state === 'collecting' ? '竞彩报价仍在采集，截止时未取得同场报价。'
            : '截止时未匹配到该场的赛前竞彩报价。';
    const weeklyReason = weeklyOddsForJingcai(weekly, sale, later).length && weekly.capturedAt > asOf
      ? '同场周度报价在对照截止后入库。'
      : ![...weeklyOddsLeagues.values()].includes(sale.league) ? '周度赔率文件当前未覆盖该联赛。'
        : weekly.refresh.issue?.startsWith('周度报价更新') ? weekly.refresh.issue
          : !weekly.capturedAt || weekly.capturedAt > asOf ? '本次对照截止前未取得可用周度文件。'
            : '截止时的周度文件没有匹配该场开球时间和对阵的报价。';
    const handicapReason = laterHandicap ? '同场整数让球数在本次对照截止后入库。'
      : officialHandicaps.issue ?? '未取得同场赛前有效的竞彩整数让球数。';
    const output = appendMarketAssessment({ ...match, plays, marketQuotes, weeklyQuotes }, {
      plays, handicap, marketQuotes, weeklyQuotes, laterPlays, jingcaiReason, handicapReason, weeklyReason,
      liveReason: liveComparisonGap(sport, oddsConfigured, runs.get(sport), asOf),
    });
    if (match.status !== 'predicted' || !handicap) return output;
    const [home, away] = match.sample.referenceScore;
    const adjustedDifference = home + handicap.line - away;
    const metrics = [...match.sample.metrics];
    metrics[1] = ['让负', '让平', '让胜'][Math.sign(adjustedDifference) + 1];
    return {
      ...output, coverage: match.coverage.filter(item => item !== '三项让球数'),
      sample: { ...match.sample, metrics, jingcaiHandicap: { ...handicap, adjustedDifference } },
    };
  });
}

function jingcaiTaskStatus(task) {
  const progress = !jingcaiActiveStates.includes(task.state) ? 100 : task.state === 'running'
    ? 40 + Math.floor(56 * task.done / task.total) : task.state === 'collecting' ? 18 : 0;
  return { id: task.id, state: task.state, progress, done: task.done, total: task.total,
    error: task.error_message ? { message: task.error_message } : null };
}

const getJingcaiTask = (db,id) => db.prepare('SELECT * FROM jingcai_prediction_tasks WHERE id=?').bind(id).first();

async function expireJingcaiTask(db, id, now) {
  await db.prepare(`
    UPDATE jingcai_prediction_tasks SET state='timed_out', completed_at=?, error_message=?
    WHERE id=? AND state IN ('queued','collecting','running') AND deadline_at<=?
  `).bind(now,jingcaiTimeout,id,now).run();
}

async function forecastJingcaiMatch({sale,fixture,fixtureGap,season,asOf,manualReports,automatic}, model, provider, deadline,
  marketReference, marketReadFailed) {
  const row = { ...sale, teams: sale.home + ' 对 ' + sale.away, ...(automatic && { collection: automatic.collection }) };
  const end = Date.parse(sale.kickoff);
  if (Date.now() >= end || !fixture) {
    const closed = Date.now() >= end;
    const message = closed ? '已到赛前数据截止时间。' : '当前资料源未唯一匹配到本场比赛。';
    return { ...row, status: closed ? 'closed' : 'unmatched', message,
      dataAssessment: assessPredictionData(null, { fixtureGap: closed ? message : fixtureGap, marketReferenceEnabled: true }) };
  }
  const preview = { ...fixture.inputPreview, kickoff: sale.kickoff, jingcaiNumber: sale.number,
    dataCutoff: new Date(asOf).toISOString(), reports: predictionReports(manualReports, automatic, sale, asOf),
    ...(marketReference && { marketReference }) };
  const dataAssessment = assessPredictionData(preview, { collection: automatic?.collection, marketReferenceEnabled: true, marketReadFailed });
  const weights = modelAnalysisWeights(dataAssessment);
  const match = prepareFixtureModel(sale.number, preview, weights);
  const facts = match.prematchFacts;
  const missing = footballFixtureCoverage(preview, asOf).unavailable;
  if (!facts.home.recent.length) missing.push('主队近期赛果');
  if (!facts.away.recent.length) missing.push('客队近期赛果');
  const prepared = { ...row, coverage: missing, facts, dataAssessment };
  if (!Object.keys(weights).length) {
    return { ...prepared, status: 'insufficient', message: '本场缺少可用于预测的球队或比赛资料。' };
  }
  try {
    const outputs = await runModel({ strategy_id: jingcaiEngineVersion, provider_scenario: 'success', started_at: asOf,
      deadline_at: Math.min(end,deadline,Date.now()+12_000) }, [match], provider, false);
    const predictedAt = Date.now();
    if (predictedAt >= end) return { ...prepared, status: 'closed', message: '出结果时已到赛前截止时间。' };
    const output = outputs.get(sale.number);
    const [home, away] = output.referenceScore;
    const fixtureIdentity = {
      league: jingcaiLeagues.get(sale.league)[0], season, date: facts.date,
      round: fixture.exactKickoffOnly ? null : facts.round, home: facts.home.name, away: facts.away.name,
    };
    return { ...prepared, coverage: [...missing, '三项让球数'], status: 'predicted',
      fixtureIdentity, predictedAt: new Date(predictedAt).toISOString(), sample: {
      metrics: [['客胜','平局','主胜'][Math.sign(home-away)+1], null, home+'–'+away,
        home+away >= demoGoalsThreshold ? '参考总进球 3 球或以上' : '参考总进球 0–2 球'],
      referenceScore: output.referenceScore,
      basis: output.explanation, risk: output.risk, evidence: match.evidence.map(item => ({
        ...item, used: output.evidenceIds.includes(item.id),
      })), strategy: jingcaiEngineVersion, provider: model.provider, model: model.model,
    } };
  } catch (failure) {
    return { ...prepared, status: 'failed', message: failure instanceof PredictionError
      ? failure.message : '本场模型分析未完成。' };
  }
}

async function runJingcaiTask(db, id, sales, model, oddsKey, env, schedule) {
  let comparisonRefresh;
  try {
    const claimed = await db.prepare("UPDATE jingcai_prediction_tasks SET state='collecting' WHERE id=? AND state='queued'")
      .bind(id).run();
    if (!claimed.meta.changes) return;
    const { deadline_at: deadline } = await getJingcaiTask(db,id);
    comparisonRefresh = refreshPredictionComparisons(db, sales, oddsKey, env, schedule.date);
    const inputs = await collectJingcaiInputs(db, sales, env, deadline);
    if (oddsKey || env.JINGCAI_SUPERSCORE_TOKEN?.trim()) await waitForModelMarketCollection(comparisonRefresh, deadline);
    const inputCutoff = Date.now();
    const marketReferences = await readModelMarketReferences(db, sales, schedule.date, inputCutoff).catch(() => null);
    const secretMarkers = [model.key, oddsKey, env.JINGCAI_SUPERSCORE_TOKEN?.trim()].filter(Boolean)
      .map(secret => JSON.stringify(secret).slice(1, -1));
    const running = await db.prepare("UPDATE jingcai_prediction_tasks SET state='running' WHERE id=? AND state='collecting'")
      .bind(id).run();
    if (!running.meta.changes) return;
    const provider = new RemoteFixtureProvider(modelServices.get(model.provider),model.model,model.key,env.openAIOutbound ?? fetchModelProvider);
    const matches = new Array(inputs.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(4,inputs.length) }, async () => {
      while (next < inputs.length) {
        const i = next++;
        if ((await getJingcaiTask(db,id)).state !== 'running') return;
        const reference = marketReferences?.[i];
        const serializedReference = reference ? JSON.stringify(reference) : '';
        const sensitive = secretMarkers.some(secret => serializedReference.includes(secret));
        matches[i] = await forecastJingcaiMatch({ ...inputs[i], asOf: inputCutoff }, model, provider, deadline - 1500,
          sensitive ? null : reference, marketReferences === null || sensitive);
        await db.prepare("UPDATE jingcai_prediction_tasks SET done=done+1 WHERE id=? AND state='running'").bind(id).run();
      }
    }));
    // Freeze the market comparison separately from the quotes sent to the model.
    const comparisonAsOf = matches.reduce((at, match) =>
      match?.predictedAt ? Math.min(at, Date.parse(match.predictedAt)) : at, Date.now());
    const outputMatches = await addPredictionComparisons(db, sales, matches, schedule.date, comparisonAsOf, env, Boolean(oddsKey))
      .catch(() => {
        const reason = '市场对照读取失败，未取得本次对应的报价。';
        return matches.map(match => appendMarketAssessment(match, {
          plays: {}, marketQuotes: [], weeklyQuotes: [], jingcaiReason: reason, handicapReason: reason,
          liveReason: reason, weeklyReason: reason,
        }));
      });
    const now = Date.now();
    if (now >= deadline) {
      await expireJingcaiTask(db,id,now);
      return;
    }
    const output = JSON.stringify({ taskId: id, version: appVersion, date: schedule.date,
      schedule: { source: schedule.source, capturedAt: schedule.capturedAt,
        ...(schedule.saleUnverified && { saleUnverified:true,comparisonSources:schedule.comparisonSources }) },
      generatedAt: new Date(now).toISOString(), demo: false, matches: outputMatches });
    if ([model.key,oddsKey].some(key => key && output.includes(JSON.stringify(key).slice(1,-1)))) {
      throw new PredictionError('sensitive_output','回应包含敏感内容，结果未留档。');
    }
    await db.prepare(`
      UPDATE jingcai_prediction_tasks SET state='succeeded', completed_at=?, result_json=? WHERE id=? AND state='running'
    `).bind(now,output,id).run();
  } catch (failure) {
    const message = failure instanceof PredictionError ? failure.message : '本次采集或预测任务未完成。';
    await db.prepare(`
      UPDATE jingcai_prediction_tasks SET state='failed', completed_at=?, error_message=?
      WHERE id=? AND state IN ('queued','collecting','running')
    `).bind(Date.now(),message,id).run();
  } finally {
    await comparisonRefresh;
  }
}

async function createJingcaiTask(db, ctx, env, request) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return error('任务请求需要 JSON 格式。',415);
  }
  let input;
  try { input = JSON.parse(await readSourceText(request.body,'预测任务',8192)); }
  catch { return error('任务内容格式无效或过长。',400); }
  const { id, date, matchIds } = input ?? {};
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id) || !validDate(date) ||
      !Array.isArray(matchIds) || !matchIds.length || matchIds.length>120 ||
      !matchIds.every(number => typeof number==='string' && /^周[日一二三四五六]\d{3}$/.test(number)) ||
      new Set(matchIds).size !== matchIds.length) return error('请选择有效的一组竞彩场次。',400);
  const existing = await getJingcaiTask(db,id);
  if (existing) return reply(jingcaiTaskStatus(existing),202);
  const now = Date.now();
  const schedule = await readJingcaiSchedule(db,date,now);
  if ((input.capturedAt ?? null) !== schedule.capturedAt) return error('受注赛程已有更新，请重新拉取比赛。',409);
  const byNumber = new Map(schedule.matches.map(match => [match.id,match]));
  const sales = matchIds.map(number => byNumber.get(number));
  if (sales.some(match => !match?.open)) return error('选中的场次已开赛、停售或已移除，请重新拉取比赛。',409);
  const model = input.credentials ?? resolveHostedModel(env, input.hostedModel);
  const oddsKey = input.oddsKey ?? env.ODDS_API_KEY?.trim() ?? null;
  const isKey = key => typeof key==='string' && /^[\x21-\x7e]{1,1024}$/.test(key);
  if (!isKey(model?.key) || !modelServices.has(model.provider) || !validModelName(model.model,model.key)) {
    return error('请在系统设置选择可用的大模型。',400);
  }
  if (oddsKey !== null && !isKey(oddsKey)) return error('赔率密钥格式有误。',400);
  const inserted = await db.prepare(`
    INSERT INTO jingcai_prediction_tasks (id,sale_date,created_at,deadline_at,state,total)
    VALUES (?,?,?,?,'queued',?) ON CONFLICT(id) DO NOTHING RETURNING id
  `).bind(id,date,now,now+jingcaiPredictionBudget,sales.length).first();
  if (inserted) ctx.waitUntil(runJingcaiTask(db,id,sales,model,oddsKey,env,schedule).catch(() => {}));
  return reply(jingcaiTaskStatus(await getJingcaiTask(db,id)),202);
}

async function handleJingcaiTask(db, id, action, method, now, env) {
  const methods = action === 'feedback' ? ['GET', 'POST'] : action === 'result' ? ['GET'] : ['GET', 'DELETE'];
  if (!methods.includes(method)) return methodNotAllowed(methods.join(', '));
  await expireJingcaiTask(db,id,now);
  if (method==='DELETE') {
    await db.prepare(`
      UPDATE jingcai_prediction_tasks SET state='cancelled', completed_at=? WHERE id=? AND state IN ('queued','collecting','running')
    `).bind(now,id).run();
  }
  const task = await getJingcaiTask(db,id);
  if (!task) return error('未找到该任务。',404);
  if (action === 'feedback') {
    if (task.state !== 'succeeded') return error('任务结果还不可用。',409);
    const record = JSON.parse(task.result_json);
    let comparison = (await readJingcaiSettlements(db, [record], now)).byRecord[0];
    if (method === 'POST') {
      await refreshPredictionFeedback(db, record, comparison, env);
      comparison = (await readJingcaiSettlements(db, [record], Date.now())).byRecord[0];
    }
    return reply({ taskId: id, matches: comparison });
  }
  if (action==='result') return task.state==='succeeded' ? reply(JSON.parse(task.result_json)) : error('任务结果还不可用。',409);
  return reply(jingcaiTaskStatus(task));
}

async function readJingcaiHistory(db) {
  const { results } = await db.prepare(`
    SELECT result_json FROM jingcai_prediction_tasks WHERE state='succeeded' ORDER BY completed_at DESC,id DESC LIMIT 10
  `).all();
  return results.map(row => JSON.parse(row.result_json));
}
