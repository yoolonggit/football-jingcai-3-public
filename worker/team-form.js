const archiveFixtureLeagues = new Map([
  ['en.1','E0'], ['es.1','SP1'], ['de.1','D1'], ['it.1','I1'], ['fr.1','F1'],
]);

function teamFormDataset(source, url, capturedAt, rows, today) {
  const matches = rows.filter(match => match.score && match.date <= today)
    .sort((first, second) => second.date.localeCompare(first.date));
  return {
    source, url, capturedAt, matches, resultThrough: matches[0]?.date ?? null,
    teamNames: [...new Set(rows.flatMap(match => [match.home, match.away]))],
  };
}

function teamFormResult(goalsFor, goalsAgainst) {
  return goalsFor === goalsAgainst ? 'D' : goalsFor > goalsAgainst ? 'W' : 'L';
}

function teamFormRows(dataset) {
  const teams = new Map(dataset.teamNames.map(name => [name, {
    name, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, recent: [],
  }]));
  function record(team, opponent, venue, date, goalsFor, goalsAgainst) {
    const result = teamFormResult(goalsFor,goalsAgainst);
    team.played++;
    team.won += Number(result === 'W');
    team.drawn += Number(result === 'D');
    team.lost += Number(result === 'L');
    team.goalsFor += goalsFor;
    team.goalsAgainst += goalsAgainst;
    if (team.recent.length < 5) {
      team.recent.push({ date, opponent, venue, goalsFor, goalsAgainst, result });
    }
  }
  for (const { home, away, date, score: [homeGoals, awayGoals] } of dataset.matches) {
    record(teams.get(home),away,'home',date,homeGoals,awayGoals);
    record(teams.get(away),home,'away',date,awayGoals,homeGoals);
  }
  return [...teams.values()].map(team => ({
    ...team, goalDifference: team.goalsFor - team.goalsAgainst, points: team.won * 3 + team.drawn,
  })).sort((a,b) =>
    b.points - a.points || b.goalDifference - a.goalDifference || b.goalsFor - a.goalsFor || a.name.localeCompare(b.name));
}

async function readTeamForm(db, league, now) {
  const season = europeanLeagueSeason(now);
  const [today] = beijingDays(now);
  const fixtureSource = footballFixtureSource(season,league);
  const archiveLeague = archiveFixtureLeagues.get(league);
  const archive = await readArchiveSnapshot(db,season,archiveLeague);
  const fixtures = archive ? null : await readFootballFixtureSnapshot(db,fixtureSource);
  const dataset = fixtures ? JSON.parse(fixtures.normalized_json) : null;
  const provider = fixtureSnapshotProvider(dataset ?? {}, fixtureSource);
  const best = archive
    ? teamFormDataset('Football-Data.co.uk',archive.source_url,archive.imported_at,JSON.parse(archive.matches_json),today)
    : fixtures && teamFormDataset(provider.name, provider.url, fixtures.captured_at, dataset.rows, today);
  if (!best?.matches.length) return {
    season, league, coverage: null, teams: [],
  };
  return {
    season, league, coverage: {
      archiveId: archive?.id ?? null, source: best.source, url: best.url, capturedAt: best.capturedAt,
      resultThrough: best.resultThrough, matches: best.matches.length,
    },
    teams: teamFormRows(best),
  };
}
