const automaticReportBudget = 7_000;
const reportProviders = [
  { name: 'Sofascore', binding: 'sofascoreOutbound', collect: collectSofascoreReports, final: readSofascoreFullTime },
  { name: 'ESPN', binding: 'espnSoccerOutbound', collect: collectEspnReports, final: readEspnFullTime },
];

function reportMatchKey(sale) {
  return JSON.stringify([sale.league, sale.number, Date.parse(sale.kickoff),
    jingcaiClubKey(sale.home), jingcaiClubKey(sale.away)]);
}

function reportEntryTime(entry) {
  return Date.parse(entry.source.publishedAt ?? entry.source.observedAt);
}

function usableReport(entry, kickoff, now) {
  const observed = Date.parse(entry.source.observedAt);
  const time = reportEntryTime(entry);
  const maxAge = entry.kind === 'lineup' ? reportDay : 4 * reportDay;
  return observed <= now && observed < kickoff && time <= observed &&
    (entry.kind === 'lineup' && entry.status === 'confirmed' || time >= now - maxAge);
}

const reportLineupRank = { confirmed: 3, projected: 2, reported: 1 };
const reportEntryKey = entry => entry.kind + ':' + entry.side;

function selectAutomaticReports(oldEntries, candidates, sale, now) {
  const selected = new Map();
  for (const entry of [...oldEntries, ...candidates]) {
    if (!usableReport(entry, Date.parse(sale.kickoff), now)) continue;
    const key = reportEntryKey(entry);
    const previous = selected.get(key);
    const rank = (reportLineupRank[entry.status] ?? 0) - (reportLineupRank[previous?.status] ?? 0);
    if (!previous || rank > 0 || (rank === 0 && reportEntryTime(entry) >= reportEntryTime(previous))) {
      selected.set(key, entry);
    }
  }
  return [...selected.values()];
}

async function readReportSnapshot(db, key, now) {
  const row = await db.prepare(`SELECT id,captured_at,normalized_json FROM source_snapshots
    WHERE source=? AND dataset='fixtures' AND captured_at<=? ORDER BY id DESC LIMIT 1`).bind(key, now).first();
  return row && { ...JSON.parse(row.normalized_json), id: row.id, capturedAt: row.captured_at };
}

function claimReportRefresh(db, key, now, interval) {
  return db.prepare(`INSERT INTO source_refresh(source,attempted_at,next_attempt_at,state,issues_json)
    VALUES (?,?,?,'collecting','[]')
    ON CONFLICT(source) DO UPDATE SET attempted_at=excluded.attempted_at,next_attempt_at=excluded.next_attempt_at,
      state='collecting',issues_json='[]'
    WHERE source_refresh.next_attempt_at<=excluded.attempted_at RETURNING attempted_at`)
    .bind(key, now, now + interval).first();
}

async function saveReportSnapshot(db, key, startedAt, capturedAt, nextAt, result, trace, state) {
  await db.batch([
    db.prepare(`INSERT INTO source_snapshots(source,dataset,endpoint,captured_at,raw_json,normalized_json)
      SELECT source,'fixtures',?,?,?,? FROM source_refresh WHERE source=? AND attempted_at=? AND state='collecting'`)
      .bind(trace[0]?.endpoint ?? trace[0]?.lookup ?? 'prematch-collection', capturedAt, JSON.stringify(trace),
        JSON.stringify(result), key, startedAt),
    db.prepare(`UPDATE source_refresh SET state=?,next_attempt_at=?,issues_json=?
      WHERE source=? AND attempted_at=? AND state='collecting'`)
      .bind(state, nextAt, JSON.stringify(trace.flatMap(feed => feed.issues ?? [])), key, startedAt),
  ]);
}

function makeReportReader(env, deadline) {
  const requests = new Map();
  return (name, url) => {
    if (!requests.has(url)) {
      const timeout = Math.min(2_800, deadline - Date.now());
      const binding = reportProviders.find(provider => provider.name === name).binding;
      const read = async () => {
        if (timeout <= 0) throw new SourceInputError('本轮资料查询时限已到。');
        const raw = await readUpstreamFile(env[binding] ?? fetchModelProvider, url, {
          format: '赛前资料 JSON', accept: 'application/json', timeout, maxBytes: name === 'Sofascore' ? 6 * 1024 * 1024 : 768 * 1024,
        });
        try { return JSON.parse(raw); }
        catch { throw new SourceInputError('来源返回的 JSON 格式无效。'); }
      };
      requests.set(url, read());
    }
    return requests.get(url);
  };
}

function automaticCollectionView(snapshot, sale, now, skip) {
  const entries = (snapshot?.entries ?? []).filter(entry => usableReport(entry, Date.parse(sale.kickoff), now));
  const feeds = snapshot?.feeds ?? [];
  const categories = [...fixtureReportLabels.keys()].map(kind => {
    const found = entries.filter(entry => entry.kind === kind);
    const relevant = kind === 'news' ? feeds.filter(feed => feed.name === 'ESPN') : feeds;
    const checked = relevant.some(feed => feed.checked?.[kind]);
    const failed = relevant.some(feed => feed.state === 'failed' || feed.state === 'partial');
    const closed = relevant.length > 0 && relevant.every(feed => feed.state === 'closed');
    const state = found.length ? 'available' : (skip === 'cached' ? null : skip) ?? (checked ? (kind === 'lineup' ? 'unpublished' : 'unverified')
      : failed ? 'unavailable' : closed ? 'closed' : 'unmatched');
    return { kind, state, count: found.length,
      sides: [...new Set(found.map(entry => entry.side))],
      sources: [...new Set(found.map(entry => entry.source.name))] };
  });
  return { entries, collection: {
    id: snapshot?.id ?? null, checkedAt: snapshot?.capturedAt ?? null, feeds, categories,
    matches: snapshot?.matches ?? [], ...(skip && { state: skip }),
  } };
}

async function refreshAutomaticReports(db, sale, league, read, deadline) {
  const key = 'prematch-report:' + reportMatchKey(sale);
  const now = Date.now();
  const previous = await readReportSnapshot(db, key, now);
  if (now >= deadline || now >= Date.parse(sale.kickoff)) {
    return automaticCollectionView(previous, sale, now, now >= Date.parse(sale.kickoff) ? 'closed' : 'budget');
  }
  if (!await claimReportRefresh(db, key, now, 25_000)) {
    return automaticCollectionView(previous, sale, now, previous ? 'cached' : 'collecting');
  }
  const results = await Promise.all(reportProviders.map(async provider => {
    try { return { name: provider.name, ...await provider.collect(read, league, sale) }; }
    catch (failure) { return { name: provider.name, state: 'failed', issues: [upstreamIssue(failure)] }; }
  }));
  const capturedAt = Date.now();
  const feeds = results.map(({ entries, ...feed }) => feed);
  const candidates = capturedAt < Date.parse(sale.kickoff) ? results.flatMap(feed => feed.entries ?? []) : [];
  const entries = selectAutomaticReports(previous?.entries ?? [], candidates, sale, capturedAt);
  const matches = new Map((previous?.matches ?? []).map(match => [match.name, match]));
  if (capturedAt < Date.parse(sale.kickoff)) {
    for (const feed of feeds.filter(item => item.fixtureId)) {
      matches.set(feed.name, { name: feed.name, id: feed.fixtureId });
    }
  }
  const result = { entries, feeds, matches: [...matches.values()] };
  const complete = feeds.every(feed => feed.state === 'ready');
  const status = complete ? 'ready' : entries.length ? 'partial' : 'unavailable';
  const delay = complete && Date.parse(sale.kickoff) - capturedAt > 2 * 60 * 60_000 ? 10 * 60_000 : 90_000;
  await saveReportSnapshot(db, key, now, capturedAt, capturedAt + delay, result, feeds, status);
  return automaticCollectionView(await readReportSnapshot(db, key, capturedAt), sale, capturedAt);
}

async function collectPredictionReports(db, sales, env, deadline) {
  const read = makeReportReader(env, deadline);
  const output = new Array(sales.length).fill(null);
  const requested = sales.flatMap((sale, index) => {
    const league = automaticReportLeagues.get(jingcaiLeagues.get(sale.league)?.[0]);
    return league ? [{ sale, index, league }] : [];
  });
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(2, requested.length) }, async () => {
    while (next < requested.length) {
      const { sale, index, league } = requested[next++];
      output[index] = await refreshAutomaticReports(db, sale, league, read, deadline)
        .catch(() => automaticCollectionView(null, sale, Date.now(), 'unavailable'));
    }
  }));
  return output;
}

function predictionReports(manual, automatic, sale, now) {
  if (!automatic?.entries.length) return manual;
  const valid = automatic.entries.filter(entry => usableReport(entry, Date.parse(sale.kickoff), now));
  if (!valid.length) return manual;
  const officialLineups = new Set(valid.filter(entry => entry.kind === 'lineup' && entry.status === 'confirmed')
    .map(entry => entry.side));
  const existing = (manual?.entries ?? []).filter(entry => entry.kind !== 'lineup' || !officialLineups.has(entry.side));
  const manualLineups = new Set(existing.filter(entry => entry.kind === 'lineup').map(entry => entry.side));
  const added = valid.filter(entry => entry.kind !== 'lineup' || !manualLineups.has(entry.side));
  const capturedAt = Math.max(Date.parse(manual?.capturedAt) || 0, automatic.collection.checkedAt ?? 0);
  return { id: manual?.id ?? automatic.collection.id, capturedAt: new Date(capturedAt).toISOString(),
    entries: [...existing, ...added].slice(0, 20) };
}

function reportEntryLabel(entry) {
  if (entry.kind !== 'lineup') return fixtureReportLabels.get(entry.kind);
  return ({ confirmed: '确认首发', projected: '预计首发', reported: '首发名单（来源未标确认）' })[entry.status] ?? '预计首发';
}
