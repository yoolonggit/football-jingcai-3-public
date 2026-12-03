const backtestReplayDate = '2025-01-12';
const demoScoreSource = 'demo-backtest-v1';
const demoScores = [[2, 1], [1, 0], [0, 2]];
const replayEngineMetrics = [
  ['主胜', '让胜（主队 −1 球）', '3–1', '偏多（3 球或以上）'],
  ['主胜', '让平（主队 −1 球）', '1–0', '偏少（0–2 球）'],
  ['客胜', '让平（主队 +1 球）', '0–1', '偏少（0–2 球）'],
];

function scorePrediction(sample, home, away) {
  const handicap = /主队 ([+−-]\d+) 球/.exec(sample?.metrics?.[1] ?? '');
  const goals = /偏多（(\d+) 球或以上）|偏少（0–(\d+) 球）/.exec(sample?.metrics?.[3] ?? '');
  if (!handicap || !goals || sample.metrics.length !== 4) return null;
  const line = Number(handicap[1].replace('−', '-'));
  const threshold = goals[1] ? Number(goals[1]) : Number(goals[2]) + 1;
  const margin = home - away;
  const actual = [
    ['客胜', '平局', '主胜'][Math.sign(margin) + 1],
    ['让负', '让平', '让胜'][Math.sign(margin + line) + 1] + '（主队 ' + handicap[1] + ' 球）',
    home + '–' + away,
    home + away >= threshold ? '偏多（' + threshold + ' 球或以上）' : '偏少（0–' + (threshold - 1) + ' 球）',
  ];
  const labels = ['胜平负', '让球胜平负', '比分', '总进球'];
  return actual.map((value, index) => {
    const predicted = sample.metrics[index];
    const hit = value === predicted;
    return { value, hit, deviation: hit ? null : labels[index] + '预测为「' + predicted + '」，按赛果判定为「' + value + '」。' };
  });
}

async function seedBacktestReplay(db) {
  const games = await fixtures(db, backtestReplayDate, 0);
  const versions = [legacyStrategyId, 'demo-engine-v1.0'];
  const statements = [];
  for (const [index, version] of versions.entries()) {
    statements.push(db.prepare('INSERT INTO strategy_versions (id,label) VALUES (?,?) ON CONFLICT(id) DO NOTHING')
      .bind(version, index ? '演示引擎 v1.0' : '演示 v1.0'));
    const id = 'backtest-replay-' + index;
    const cutoff = Date.parse(backtestReplayDate + 'T12:00:00+08:00');
    statements.push(db.prepare(`
      INSERT INTO prediction_tasks (id, fixture_date, strategy_id, scenario, created_at,
        started_at, ready_at, completed_at, state, provider_id, model_id)
      VALUES (?, ?, ?, 'success', ?, ?, ?, ?, 'succeeded', ?, ?) ON CONFLICT(id) DO NOTHING
    `).bind(id, backtestReplayDate, version, cutoff, cutoff, cutoff + 3200, cutoff + 3200,
      index ? 'replay' : null, index ? 'replay-engine-v1' : null));
    for (const [position, match] of games.entries()) {
      const sample = demoResults[position];
      const result = index ? { ...sample, metrics: replayEngineMetrics[position], strategy: version, provider: 'replay',
        model: 'replay-engine-v1', basis: '预置演示预测，用于验证版本对照。' } : sample;
      statements.push(db.prepare(`
        INSERT INTO prediction_results (task_id,match_id,position,sample_json)
        VALUES (?,?,?,?) ON CONFLICT(task_id,match_id) DO NOTHING
      `).bind(id, match.storageId, position, JSON.stringify(result)));
    }
  }
  await db.batch(statements);
}

async function evaluatePendingBacktest(db, now) {
  // Only known fictional teams from the demo schedule may receive synthesized scores.
  const demoFixtures = demoDays.flatMap((matches, day) => matches.map((match, index) =>
    [day, index + 1, match.league, match.home, match.away]));
  const demoMatchFilter = demoFixtures.map(() => '(m.demo_day = ? AND m.slot = ? AND c.name = ? AND h.name = ? AND a.name = ?)').join(' OR ');
  const { results } = await db.prepare(`
    SELECT r.task_id, r.match_id, r.sample_json, m.slot, s.home_goals, s.away_goals, s.source
    FROM prediction_results r JOIN prediction_tasks t ON t.id = r.task_id
    JOIN matches m ON m.id = r.match_id
    JOIN competitions c ON c.id = m.competition_id
    JOIN teams h ON h.id = m.home_team_id JOIN teams a ON a.id = m.away_team_id
    LEFT JOIN actual_scores s ON s.match_id = m.id
    LEFT JOIN backtest_records b ON b.task_id = r.task_id AND b.match_id = r.match_id
    WHERE b.task_id IS NULL AND t.cancelled_at IS NULL AND t.scenario = 'success'
      AND (t.state IS NULL OR t.state = 'succeeded')
      AND t.ready_at < unixepoch(m.kickoff) * 1000
      AND unixepoch(m.kickoff) * 1000 + 7200000 <= ?
      AND (s.match_id IS NULL OR s.source = ?)
      AND (${demoMatchFilter})
    ORDER BY m.kickoff DESC, t.ready_at, r.task_id LIMIT 15
  `).bind(now, demoScoreSource, ...demoFixtures.flat()).all();
  const statements = [];
  for (const row of results) {
    const score = row.source ? [row.home_goals, row.away_goals] : demoScores[row.slot - 1];
    if (!score) continue;
    const comparison = scorePrediction(JSON.parse(row.sample_json), ...score);
    statements.push(db.prepare(`
      INSERT INTO actual_scores (match_id,home_goals,away_goals,source,recorded_at)
      VALUES (?,?,?,?,?) ON CONFLICT(match_id) DO NOTHING
    `).bind(row.match_id, ...score, demoScoreSource, now));
    statements.push(db.prepare(`
      INSERT INTO backtest_records (task_id,match_id,evaluated_at,metrics_json)
      SELECT ?,?,?,? FROM actual_scores WHERE match_id=? AND source=? AND home_goals=? AND away_goals=?
      ON CONFLICT(task_id,match_id) DO NOTHING
    `).bind(row.task_id, row.match_id, now, JSON.stringify(comparison), row.match_id, demoScoreSource, ...score));
  }
  if (statements.length) await db.batch(statements);
}

function summarizeBacktest(records, key) {
  const groups = new Map();
  for (const record of records) {
    const label = record[key];
    if (!groups.has(label)) groups.set(label, { label, total: 0, hits: [0, 0, 0, 0] });
    const group = groups.get(label);
    group.total++;
    record.comparison.forEach((metric, index) => { if (metric.hit) group.hits[index]++; });
  }
  return [...groups.values()];
}

async function readBacktest(db, now) {
  await evaluatePendingBacktest(db, now);
  const { results } = await db.prepare(`
    WITH ranked AS (
      SELECT r.task_id, r.match_id, r.sample_json, b.metrics_json, m.fixture_date, m.number, m.kickoff,
        t.strategy_id AS strategy, t.model_id AS model, COALESCE(t.started_at,t.ready_at) AS cutoff,
        t.ready_at AS generated, c.name AS league, h.name AS home, a.name AS away, s.source, s.recorded_at,
        s.home_goals, s.away_goals,
        ROW_NUMBER() OVER (PARTITION BY r.match_id,t.strategy_id ORDER BY t.ready_at,r.task_id) AS rank
      FROM backtest_records b JOIN prediction_results r USING (task_id,match_id)
      JOIN prediction_tasks t ON t.id=r.task_id JOIN matches m ON m.id=r.match_id
      JOIN competitions c ON c.id=m.competition_id JOIN teams h ON h.id=m.home_team_id
      JOIN teams a ON a.id=m.away_team_id JOIN actual_scores s ON s.match_id=m.id
      WHERE b.metrics_json <> 'null' AND s.source=?
    )
    SELECT * FROM ranked WHERE rank=1 ORDER BY kickoff DESC, match_id, strategy LIMIT 251
  `).bind(demoScoreSource).all();
  const records = results.slice(0, 250).map(row => ({
    date: row.fixture_date, kickoff: row.kickoff, number: row.number, league: row.league,
    teams: row.home + '（主） 对 ' + row.away + '（客）',
    strategy: row.strategy, model: row.model, cutoff: row.cutoff, generatedAt: row.generated,
    sample: JSON.parse(row.sample_json), comparison: JSON.parse(row.metrics_json),
    score: [row.home_goals, row.away_goals], recordedAt: row.recorded_at, source: row.source,
  }));
  return {
    demo: true, records, truncated: results.length > 250,
    byLeague: summarizeBacktest(records, 'league'),
    byStrategy: summarizeBacktest(records, 'strategy'),
  };
}
