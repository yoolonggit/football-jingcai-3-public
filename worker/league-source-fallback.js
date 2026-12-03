const footballDataCompetitions = new Map([
  ['en.1', ['PL', 'Europe/London']],
  ['es.1', ['PD', 'Europe/Madrid']],
  ['de.1', ['BL1', 'Europe/Berlin']],
  ['it.1', ['SA', 'Europe/Rome']],
  ['fr.1', ['FL1', 'Europe/Paris']],
]);
const footballDataStatuses = new Set([
  'SCHEDULED', 'TIMED', 'IN_PLAY', 'PAUSED', 'FINISHED', 'SUSPENDED', 'POSTPONED', 'CANCELLED', 'AWARDED',
]);

function leagueCalendar(timezone) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
}

function readFixtureProviderJson(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    throw new SourceInputError('赛程 JSON 格式无效。');
  }
}

function fixtureProviderDate(calendar, timestamp) {
  const kickoff = oddsTimestamp(timestamp);
  if (!Number.isFinite(kickoff)) throw new SourceInputError('赛程开球时间无效。');
  return { date: calendar.format(kickoff), kickoff: new Date(kickoff).toISOString() };
}

function normalizeOpenLigaSeason(raw, season, today) {
  const data = readFixtureProviderJson(raw);
  if (!Array.isArray(data) || !data.length || data.length > 400) {
    throw new SourceInputError('OpenLigaDB 未返回德甲整季赛程。');
  }
  const calendar = leagueCalendar('Europe/Berlin');
  const fixtures = data.map(match => {
    if (match?.leagueShortcut !== 'bl1' || match.leagueSeason !== season ||
        !positiveId(match.group?.groupOrderID) || typeof match.matchIsFinished !== 'boolean') {
      throw new SourceInputError('OpenLigaDB 赛程的联赛、赛季或轮次有误。');
    }
    const final = Array.isArray(match.matchResults)
      ? match.matchResults.filter(result => result?.resultTypeID === 2) : [];
    if (match.matchIsFinished && final.length !== 1) {
      throw new SourceInputError('OpenLigaDB 已完场比赛缺少唯一的全场比分。');
    }
    return {
      ...fixtureProviderDate(calendar, match.matchDateTimeUTC),
      round: 'Matchday ' + match.group.groupOrderID,
      team1: match.team1?.teamName, team2: match.team2?.teamName,
      score: match.matchIsFinished ? [final[0].pointsTeam1, final[0].pointsTeam2] : undefined,
    };
  });
  return normalizeFixtureRows(fixtures, season, today);
}

function normalizeFootballDataOrg(raw, code, timezone, season, today) {
  const data = readFixtureProviderJson(raw);
  if (data?.competition?.code !== code || !Array.isArray(data.matches) ||
      !data.matches.length || data.matches.length > 400) {
    throw new SourceInputError('football-data.org 赛程与所选联赛不符。');
  }
  const calendar = leagueCalendar(timezone);
  const fixtures = data.matches.map(match => {
    if (!footballDataStatuses.has(match?.status) || !positiveId(match.matchday)) {
      throw new SourceInputError('football-data.org 赛程状态或轮次无效。');
    }
    const final = match.status === 'FINISHED' ? match.score?.fullTime : null;
    if (match.status === 'FINISHED' && !final) throw new SourceInputError('football-data.org 缺少完场比分。');
    return {
      ...fixtureProviderDate(calendar, match.utcDate),
      round: 'Matchday ' + match.matchday, team1: match.homeTeam?.name, team2: match.awayTeam?.name,
      score: final ? [final.home, final.away] : undefined,
      pending: ['SCHEDULED', 'TIMED'].includes(match.status),
    };
  });
  return normalizeFixtureRows(fixtures, season, today);
}

function fixtureProviders(source, env) {
  const providers = [{
    name: 'OpenFootball', url: source.url, maxBytes: fixtureFileLimit,
    outbound: env.fixtureOutbound ?? fetchModelProvider,
    normalize: (raw, today) => normalizeFootballFixtures(raw, source, source.season, today),
  }];
  if (source.league === 'de.1') {
    providers.push({
      name: 'OpenLigaDB', url: openLigaBase + 'getmatchdata/bl1/' + source.season, maxBytes: 1024 * 1024,
      outbound: env.openLigaSeasonOutbound ?? fetchModelProvider,
      normalize: (raw, today) => normalizeOpenLigaSeason(raw, source.season, today),
    });
  }
  const token = env.FOOTBALL_DATA_ORG_TOKEN?.trim();
  if (token) {
    const [code, timezone] = footballDataCompetitions.get(source.league);
    providers.push({
      name: 'football-data.org', url: 'https://api.football-data.org/v4/competitions/' + code + '/matches?season=' + source.season,
      maxBytes: 1024 * 1024, headers: { 'X-Auth-Token': token },
      outbound: env.footballDataOrgOutbound ?? fetchModelProvider,
      normalize: (raw, today) => {
        if (raw.includes(token)) throw new SourceInputError('football-data.org 响应无法留档。');
        return normalizeFootballDataOrg(raw, code, timezone, source.season, today);
      },
    });
  }
  providers.push({
    ...providers[0], via: 'jsDelivr', url: source.mirrorUrl,
    outbound: env.fixtureMirrorOutbound ?? fetchModelProvider,
  });
  return providers;
}
