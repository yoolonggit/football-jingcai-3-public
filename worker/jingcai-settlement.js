const jingcaiDirections = ['主胜', '平局', '客胜'];

function jingcaiScoreDirection([home, away]) {
  return jingcaiDirections[1 - Math.sign(home - away)];
}

function storedJingcaiBaseline(match, predictedAt) {
  const international = match.marketQuotes?.find(quote =>
    quote.source === 'The Odds API' && quote.bookmaker === 'pinnacle' && quote.market === 'international_1x2');
  const weekly = match.weeklyQuotes?.find(quote =>
    quote.source === 'Football-Data' && quote.bookmaker === '市场平均' && quote.market === '1x2');
  const jingcai = match.plays?.result;
  const priceList = quote => [quote.prices.home, quote.prices.draw, quote.prices.away];
  const candidates = [
    international && { ...international, prices: priceList(international) },
    weekly,
    jingcai && { source: jingcai.source.name, capturedAt: jingcai.capturedAt, prices: priceList(jingcai) },
  ];
  const quote = candidates.find(item => item && Number.isFinite(item.capturedAt) &&
    item.capturedAt <= predictedAt && item.prices.length === 3 &&
    item.prices.every(price => Number.isFinite(price) && price > 1));
  if (!quote) return null;
  const { source, bookmaker, capturedAt, prices } = quote;
  const lowest = Math.min(...prices);
  const index = prices.indexOf(lowest);
  const direction = index === prices.lastIndexOf(lowest) ? jingcaiDirections[index] : null;
  return { source, bookmaker, capturedAt, prices, direction };
}

const finalScoreKey = match => 'prematch-final:' + reportMatchKey(match);

async function refreshMatchFeedback(db, match, league, read, deadline) {
  const now = Date.now();
  const key = finalScoreKey(match);
  if (now >= deadline || !await claimReportRefresh(db, key, now, 25_000)) return;
  const found = await Promise.all(reportProviders.map(async provider => {
    try {
      const result = await provider.final(read, league, match);
      const expected = match.collection?.matches?.find(item => item.name === provider.name)?.id;
      if (result.state === 'ready' && expected && expected !== result.fixtureId) {
        return { name: provider.name, state: 'unmatched', lookup: result.lookup };
      }
      return { name: provider.name, ...result };
    } catch (failure) {
      return { name: provider.name, state: 'failed', issues: [upstreamIssue(failure)] };
    }
  }));
  const capturedAt = Date.now();
  const verified = found.filter(result => result.state === 'ready');
  const [first] = verified;
  let outcome = { notice: found.some(result => result.state === 'pending') ? 'awaiting_final'
    : found.every(result => result.state === 'unmatched') ? 'fixture_changed' : 'source_failed' };
  if (first) {
    outcome = verified.some(result => JSON.stringify(result.score) !== JSON.stringify(first.score))
      ? { notice: 'disputed_result' }
      : { actual: { score: first.score, source: first.name, url: first.url, capturedAt, method: 'full-time-feed' } };
  }
  await saveReportSnapshot(db, key, now, capturedAt, capturedAt + 5 * 60_000, outcome, found, outcome.actual ? 'ready' : 'unavailable');
}

async function refreshPredictionFeedback(db, record, current, env) {
  const now = Date.now();
  const pending = record.matches.flatMap((match, index) => {
    const league = automaticReportLeagues.get(match.fixtureIdentity?.league);
    if (!league || !match.collection || match.status !== 'predicted' || now < Date.parse(match.kickoff) ||
        current[index]?.actual || ['invalid_time', 'legacy'].includes(current[index]?.reason)) return [];
    return [{ match, league }];
  });
  const deadline = now + 7_000;
  const read = makeReportReader(env, deadline);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(2, pending.length) }, async () => {
    while (next < pending.length && Date.now() < deadline) {
      const { match, league } = pending[next++];
      await refreshMatchFeedback(db, match, league, read, deadline).catch(() => {});
    }
  }));
}

async function readJingcaiSettlements(db, records, now) {
  const snapshots = new Map();
  const finalScores = new Map();
  function getResults(league, season) {
    const source = footballFixtureSource(season, league);
    if (!snapshots.has(source.key)) {
      snapshots.set(source.key, readFootballFixtureSnapshot(db, source).then(snapshot => {
        if (!snapshot) return null;
        const dataset = JSON.parse(snapshot.normalized_json);
        const provider = fixtureSnapshotProvider(dataset, source);
        return { rows: dataset.rows, method: dataset.method, provider, capturedAt: snapshot.captured_at };
      }));
    }
    return snapshots.get(source.key);
  }

  async function getDirectResult(match) {
    if (!match.collection) return null;
    const key = finalScoreKey(match);
    if (!finalScores.has(key)) finalScores.set(key, readReportSnapshot(db, key, now));
    return finalScores.get(key);
  }

  async function settle(match) {
    if (match.status !== 'predicted') return { reason: 'not_predicted' };
    const { sample, fixtureIdentity: fixture, facts } = match;
    if (!settlementStrategies.has(sample.strategy) || !fixture || !fixtureLeagues.has(fixture.league) ||
        !Number.isInteger(fixture.season)) return { reason: 'legacy' };
    const kickoff = Date.parse(match.kickoff);
    const predictedAt = Date.parse(match.predictedAt);
    const dataCutoff = Date.parse(facts?.dataCutoff);
    if (!(dataCutoff <= predictedAt && predictedAt < kickoff && predictedAt <= now)) {
      return { reason: 'invalid_time' };
    }
    const { league, season, date, home, away, round } = fixture;
    const fixtureKey = JSON.stringify([league, kickoff, match.number]);
    if (now < kickoff) return { fixtureKey, predictedAt, reason: 'pending' };
    const [snapshot, direct] = await Promise.all([getResults(league, season), getDirectResult(match)]);
    let reason = 'missing_result';
    let actual;
    if (snapshot && snapshot.capturedAt >= kickoff && snapshot.capturedAt <= now) {
      const paired = snapshot.rows.filter(row => (row.home === home && row.away === away) ||
        jingcaiFixtureTeamsMatch(row, match));
      const candidates = paired.filter(row => round === null ? Date.parse(row.kickoff) === kickoff
        : row.date === date && row.round === round && (!row.kickoff || Date.parse(row.kickoff) === kickoff));
      if (paired.length && candidates.length !== 1) reason = 'fixture_changed';
      if (candidates.length === 1 && candidates[0].score) {
        actual = { score: candidates[0].score, source: snapshot.provider.name,
          url: snapshot.provider.url, method: snapshot.method, capturedAt: snapshot.capturedAt };
      }
    }
    if (direct?.capturedAt >= kickoff && direct?.actual && validReportScore(direct.actual.score)) {
      if (actual && JSON.stringify(actual.score) !== JSON.stringify(direct.actual.score)) {
        return { fixtureKey, predictedAt, reason: 'disputed_result' };
      }
      actual ??= direct.actual;
    }
    if (!actual) return { fixtureKey, predictedAt, reason: direct?.notice ?? reason,
      ...(direct && { checkedAt: direct.capturedAt }) };

    const actualDirection = jingcaiScoreDirection(actual.score);
    const modelDirection = jingcaiScoreDirection(sample.referenceScore);
    const market = storedJingcaiBaseline(match, predictedAt);
    return {
      fixtureKey, predictedAt,
      actual: { ...actual, direction: actualDirection },
      model: { direction: modelDirection, hit: modelDirection === actualDirection },
      market: market && { ...market, hit: market.direction ? market.direction === actualDirection : null },
      reason: !market ? 'missing_market' : market.direction === null ? 'tied_market' : null,
    };
  }

  const byRecord = await Promise.all(records.map(record => Promise.all(record.matches.map(settle))));
  const ordered = byRecord.flat().sort((a, b) => (a.predictedAt ?? Infinity) - (b.predictedAt ?? Infinity));
  const seen = new Set();
  const summary = { paired: 0, modelHits: 0, marketHits: 0, skipped: {} };
  for (const match of ordered) {
    if (match.fixtureKey) {
      if (seen.has(match.fixtureKey)) match.reason = 'duplicate';
      seen.add(match.fixtureKey);
    }
    if (match.reason) {
      summary.skipped[match.reason] = (summary.skipped[match.reason] ?? 0) + 1;
      continue;
    }
    summary.paired++;
    summary.modelHits += Number(match.model.hit);
    summary.marketHits += Number(match.market.hit);
  }
  return { summary, byRecord };
}
