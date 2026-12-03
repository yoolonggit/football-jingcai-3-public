const automaticReportLeagues = new Map([
  ['en.1', { espn: 'eng.1', sofascore: 17 }],
  ['es.1', { espn: 'esp.1', sofascore: 8 }],
  ['de.1', { espn: 'ger.1', sofascore: 35 }],
  ['it.1', { espn: 'ita.1', sofascore: 23 }],
  ['fr.1', { espn: 'fra.1', sofascore: 34 }],
]);
const espnSoccer = 'https://site.api.espn.com/apis/site/v2/sports/soccer/';
const sofascoreFootball = 'https://api.sofascore.com/api/v1/';
const reportSides = ['home', 'away'];
const reportDay = 86_400_000;
const reportMarketText = /\b(?:odds|bet|bets|betting|sportsbook|parlay|moneyline|gambling|point spread|over\/under|against the spread|betting picks)\b|赔率|盘口|让球|博彩/u;

function reportText(value, limit) {
  if (typeof value !== 'string') return '';
  const text = value.normalize('NFKC').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
  return text.length <= limit && !/[<>]/.test(text) && !reportMarketText.test(text.toLowerCase()) ? text : '';
}

function reportPlayer(value) {
  const name = reportText(value, 65);
  return /^[\p{L}\p{M}][\p{L}\p{M} .'\u2019-]*$/u.test(name) ? name : '';
}

function reportPublication(value) {
  return typeof value === 'string' && /T.+(?:Z|[+-]\d\d:\d\d)$/i.test(value) ? Date.parse(value) : NaN;
}

function reportSource(name, url, observedAt, publishedAt) {
  return { kind: 'media', name, url,
    observedAt: new Date(observedAt).toISOString(),
    ...(Number.isFinite(publishedAt) && {
      publishedOn: beijingDays(publishedAt)[0], publishedAt: new Date(publishedAt).toISOString(),
    }),
  };
}

function reportEntry(kind, side, summary, source, fields = {}) {
  return { id: 'auto-' + kind + '-' + side, kind, side, summary, source, ...fields };
}

function lineupEntry(side, rows, status, source) {
  const names = rows.map(reportPlayer);
  if (names.length !== 11 || names.some(name => !name) || new Set(names.map(name => name.toLowerCase())).size !== 11) return null;
  return reportEntry('lineup', side, names.join('、'), source, { status, players: names });
}

function availabilityEntry(side, rows, source) {
  const players = new Map();
  for (const { name, status, reason } of rows) {
    const player = reportPlayer(name);
    const labels = [reason, status].map(value => String(value ?? '').toLowerCase());
    let availability;
    if (labels.some(value => /suspend|suspension|ban|red card|yellow cards/.test(value))) availability = '停赛';
    else if (labels.some(value => /doubtful|questionable|day.to.day|game.time decision/.test(value))) availability = '出战成疑';
    else if (labels.some(value => /injur|illness|fitness|muscle|knock|hamstring|knee|ankle/.test(value))) availability = '伤病或身体原因';
    else if (labels.some(value => /^(?:missing|out|unavailable)$/.test(value))) availability = '缺阵，原因未注明';
    if (player && availability && !players.has(player.toLowerCase())) {
      players.set(player.toLowerCase(), { name: player, availability });
    }
  }
  const listed = [...players.values()].slice(0, 10);
  if (!listed.length) return null;
  const summary = listed.map(player => player.name + '（' + player.availability + '）').join('、');
  return reportEntry('injury', side, summary, source, { players: listed });
}

function espnCompetition(event, competition) {
  const competitors = Array.isArray(competition?.competitors) ? competition.competitors : [];
  const teams = reportSides.map(side => competitors.filter(team => team?.homeAway === side));
  if (teams.some(group => group.length !== 1)) return null;
  const [[home], [away]] = teams;
  const teamName = team => team?.displayName ?? team?.shortDisplayName ?? team?.name;
  const id = String(event?.id ?? competition?.id ?? '');
  const kickoff = reportPublication(competition?.date ?? event?.date);
  if (!/^\d{1,15}$/.test(id) || !Number.isFinite(kickoff) ||
      !sourceName(teamName(home.team)) || !sourceName(teamName(away.team)) ||
      !/^\d+$/.test(String(home.team.id)) || !/^\d+$/.test(String(away.team.id)) ||
      String(home.team.id) === String(away.team.id)) return null;
  return { id, kickoff, home: teamName(home.team), away: teamName(away.team),
    teamIds: { home: String(home.team.id), away: String(away.team.id) },
    competitors: [home, away], status: competition.status?.type ?? event?.status?.type };
}

function sofascoreEvent(event, tournament) {
  if (event?.tournament?.uniqueTournament?.id !== tournament || !positiveId(event.id) ||
      !positiveId(event.startTimestamp) || !sourceName(event.homeTeam?.name) || !sourceName(event.awayTeam?.name)) return null;
  return { id: String(event.id), kickoff: event.startTimestamp * 1000, home: event.homeTeam.name,
    away: event.awayTeam.name, status: event.status?.type,
    ...(event.homeScore && event.awayScore && { score: [event.homeScore.normaltime ?? event.homeScore.current,
      event.awayScore.normaltime ?? event.awayScore.current] }) };
}

function selectReportEvent(events, sale) {
  return events.filter(event => event?.kickoff === Date.parse(sale.kickoff) && jingcaiFixtureTeamsMatch(event, sale));
}

function espnPrematch(event) {
  return event.status?.state === 'pre' && !/postpon|cancel|abandon|suspend|forfeit/i.test(event.status?.name ?? '');
}

function articleUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && ['www.espn.com', 'espn.com', 'www.espn.co.uk'].includes(url.hostname) &&
        !url.username && !url.password && !url.port) {
      url.search = url.hash = '';
      return url.href;
    }
  } catch {}
  return null;
}

function espnReportNews(articles, event, exact, observedAt) {
  const bySide = new Map();
  for (const article of articles) {
    const time = reportPublication(article?.published ?? article?.publishedAt);
    const title = reportText(article?.headline, 240);
    const url = articleUrl(article?.links?.web?.href ?? article?.link);
    if (!title || !url || !(time <= observedAt && time < event.kickoff && time >= observedAt - 4 * reportDay)) continue;
    const categories = Array.isArray(article.categories) ? article.categories : [];
    const teamIds = categories.filter(category => category?.type === 'team').map(category => String(category.teamId ?? category.id));
    const sides = reportSides.filter(side => teamIds.includes(event.teamIds[side]));
    for (const side of sides.length ? sides : exact ? ['match'] : []) {
      if ((bySide.get(side)?.time ?? 0) < time) {
        bySide.set(side, { time, entry: reportEntry('news', side, title, reportSource('ESPN', url, observedAt, time)) });
      }
    }
  }
  return [...bySide.values()].map(item => item.entry);
}

async function espnReportFixture(read, league, sale) {
  const kickoff = Date.parse(sale.kickoff);
  // ESPN groups soccer fixtures by its calendar, while Jingcai uses Beijing sale dates.
  const days = [kickoff - reportDay, kickoff + reportDay].map(day => new Date(day).toISOString().slice(0, 10).replaceAll('-', ''));
  const lookup = espnSoccer + league.espn + '/scoreboard?dates=' + days.join('-') + '&limit=72';
  const scoreboard = await read('ESPN', lookup);
  if (!Array.isArray(scoreboard?.events)) throw new SourceInputError('ESPN 赛程格式无效。');
  const matches = selectReportEvent(scoreboard.events.map(event => espnCompetition(event, event?.competitions?.[0])), sale);
  return { lookup, event: matches.length === 1 ? matches[0] : null };
}

async function collectEspnReports(read, league, sale) {
  const base = espnSoccer + league.espn;
  const { lookup, event } = await espnReportFixture(read, league, sale);
  if (!event) return { state: 'unmatched', lookup };
  if (!espnPrematch(event)) return { state: 'closed', lookup };
  const endpoint = base + '/summary?event=' + event.id;
  const headlines = base + '/news?limit=25';
  const [summary, news] = await Promise.allSettled([read('ESPN', endpoint), read('ESPN', headlines)]);
  const observedAt = Date.now();
  const entries = [];
  const issues = [];
  const source = reportSource('ESPN', 'https://www.espn.com/soccer/match/_/gameId/' + event.id, observedAt);
  const data = summary.value;
  const verified = data && espnCompetition(data.header, data.header?.competitions?.[0]);
  const valid = verified && verified.id === event.id && selectReportEvent([verified], sale).length === 1 && espnPrematch(verified);
  if (valid) {
    const rosters = Array.isArray(data.rosters) ? data.rosters : [];
    const injuries = Array.isArray(data.injuries) ? data.injuries : [];
    for (const side of reportSides) {
      const roster = rosters.find(group => String(group?.team?.id) === event.teamIds[side]);
      const players = Array.isArray(roster?.roster) ? roster.roster : [];
      const status = roster?.confirmed === true ? 'confirmed' : roster?.confirmed === false ? 'projected' : 'reported';
      entries.push(lineupEntry(side, players.filter(item => item?.starter === true).map(item =>
        item.athlete?.displayName ?? item.athlete?.fullName), status, source));
      const group = injuries.find(item => String(item?.team?.id) === event.teamIds[side]);
      const rows = Array.isArray(group?.injuries) ? group.injuries : [];
      entries.push(availabilityEntry(side, rows.filter(Boolean).map(item => ({
        name: item.athlete?.displayName ?? item.athlete?.fullName, status: item.status, reason: item.type?.description,
      })), source));
    }
    entries.push(...espnReportNews([data.article, data.content?.articles?.preview], event, true, observedAt));
    entries.push(...espnReportNews(Array.isArray(data.news) ? data.news : [], event, false, observedAt));
  } else {
    issues.push(summary.status === 'rejected' ? upstreamIssue(summary.reason) : '详情与赛程未能核对。');
  }
  const leagueNewsChecked = Array.isArray(news.value?.headlines);
  const matchNewsChecked = valid && (Array.isArray(data.news) || data.article || data.content?.articles?.preview);
  if (news.status === 'rejected') issues.push(upstreamIssue(news.reason));
  else if (!leagueNewsChecked) issues.push('联赛新闻格式无效。');
  else entries.push(...espnReportNews(news.value.headlines, event, false, observedAt));
  return { state: issues.length ? 'partial' : 'ready', lookup, endpoint, headlines, fixtureId: event.id,
    entries: entries.filter(Boolean), issues,
    checked: { lineup: Boolean(valid), injury: Boolean(valid), news: Boolean(matchNewsChecked) || leagueNewsChecked } };
}

async function sofascoreReportFixture(read, league, sale) {
  const date = new Date(sale.kickoff).toISOString().slice(0, 10);
  const lookup = sofascoreFootball + 'sport/football/scheduled-events/' + date;
  const schedule = await read('Sofascore', lookup);
  if (!Array.isArray(schedule?.events)) throw new SourceInputError('Sofascore 赛程格式无效。');
  const matches = selectReportEvent(schedule.events.map(event => sofascoreEvent(event, league.sofascore)), sale);
  return { lookup, event: matches.length === 1 ? matches[0] : null };
}

async function collectSofascoreReports(read, league, sale) {
  const { lookup, event } = await sofascoreReportFixture(read, league, sale);
  if (!event) return { state: 'unmatched', lookup };
  if (event.status !== 'notstarted') return { state: 'closed', lookup };
  const endpoint = sofascoreFootball + 'event/' + event.id + '/lineups';
  const data = await read('Sofascore', endpoint).catch(failure => {
    if (failure instanceof SourceInputError && failure.message === '上游返回 HTTP 404。') return {};
    throw failure;
  });
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new SourceInputError('Sofascore 阵容格式无效。');
  const source = reportSource('Sofascore', endpoint, Date.now());
  const status = data.confirmed === true ? 'confirmed' : data.confirmed === false ? 'projected' : 'reported';
  const entries = reportSides.flatMap(side => {
    const team = data[side];
    const starters = (Array.isArray(team?.players) ? team.players : []).filter(item => item?.substitute === false);
    const absences = Array.isArray(team?.missingPlayers) ? team.missingPlayers : [];
    return [lineupEntry(side, starters.map(item => item.player?.name), status, source),
      availabilityEntry(side, absences.filter(Boolean).map(item => ({
        name: item.player?.name, status: item.type,
        reason: item.reason?.description ?? (typeof item.reason === 'string' ? item.reason : item.description),
      })), source)];
  }).filter(Boolean);
  return { state: 'ready', lookup, endpoint, fixtureId: event.id, entries, checked: { lineup: true, injury: true } };
}

const validReportScore = score => Array.isArray(score) && score.length === 2 && score.every(goal => sourceInt(goal) && goal <= 40);

async function readEspnFullTime(read, league, sale) {
  const { lookup, event } = await espnReportFixture(read, league, sale);
  if (!event) return { state: 'unmatched', lookup };
  const { status } = event;
  if (status?.state !== 'post' || status.completed !== true ||
      !['STATUS_FULL_TIME', 'STATUS_FINAL'].includes(status.name)) return { state: 'pending', lookup };
  const score = event.competitors.map(item => /^\d{1,2}$/.test(String(item.score)) ? Number(item.score) : NaN);
  if (!validReportScore(score)) throw new SourceInputError('ESPN 完场比分格式无效。');
  return { state: 'ready', lookup, fixtureId: event.id, score,
    url: 'https://www.espn.com/soccer/match/_/gameId/' + event.id };
}

async function readSofascoreFullTime(read, league, sale) {
  const { lookup, event } = await sofascoreReportFixture(read, league, sale);
  if (!event) return { state: 'unmatched', lookup };
  if (event.status !== 'finished') return { state: 'pending', lookup };
  if (!validReportScore(event.score)) throw new SourceInputError('Sofascore 完场比分格式无效。');
  return { state: 'ready', lookup, fixtureId: event.id, score: event.score,
    url: sofascoreFootball + 'event/' + event.id };
}
