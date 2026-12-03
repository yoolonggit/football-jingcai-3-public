const predictionWeightRules = [
  { id: 'teamForm', label: '球队近期战绩', base: 40 },
  { id: 'teamStrength', label: '球队赛季实力', base: 25 },
  { id: 'lineups', label: '首发', base: 15 },
  { id: 'absences', label: '伤停与停赛', base: 12 },
  { id: 'news', label: '赛前新闻', base: 8 },
];
const predictionDataSides = [['home', '主队'], ['away', '客队']];
const marketReferenceMaxWeight = 10;

function distributePredictionWeights(coverage, marketCoverage) {
  const points = predictionWeightRules.map((rule, i) => rule.base * coverage[i]);
  const total = points.reduce((sum, value) => sum + value, 0);
  const marketWeight = total && marketCoverage ? Math.max(1, Math.round(marketReferenceMaxWeight * marketCoverage / 100)) : 0;
  const budget = 100 - marketWeight;
  const weights = predictionWeightRules.map((rule, i) => ({
    ...rule, base: marketCoverage == null ? rule.base : rule.base * (100 - marketReferenceMaxWeight) / 100,
    coverage: coverage[i] * 5, percent: total ? Math.floor(points[i] * budget / total) : 0,
  }));
  if (total) {
    const remaining = budget - weights.reduce((sum, item) => sum + item.percent, 0);
    const byRemainder = weights.map((item, i) => ({ item, remainder: points[i] * budget % total }))
      .sort((left, right) => right.remainder - left.remainder);
    for (const { item } of byRemainder.slice(0, remaining)) item.percent++;
  }
  if (marketCoverage != null) weights.push({
    id: 'marketReference', label: '赛前玩法赔率参考', base: marketReferenceMaxWeight,
    coverage: marketCoverage, percent: marketWeight,
  });
  return weights;
}

function forecastReportGap(kind, collection, trial) {
  if (trial) return '本场试跑快照没有该项已核对资料。';
  if (!collection) return '本联赛尚未启用这类资料的自动采集，本场也无已核对记录。';
  const { state } = collection.categories.find(item => item.kind === kind) ?? {};
  const reasons = {
    available: '当前采集快照仅覆盖其他队伍或同场资料，本队暂无已核对记录。',
    unpublished: '所查来源尚无可核对的首发。',
    unverified: '已核对同场来源，未找到符合时点和场次要求的资料。',
    unmatched: '资料源未能唯一匹配本场比赛。',
    collecting: '本场资料仍在采集，截止时未取得可用快照。',
    budget: '已到本轮资料采集时限。',
    closed: collection.state === 'closed' ? '已到赛前数据截止时间。' : '资料源将本场标记为非赛前状态。',
  };
  if (state === 'unavailable') {
    const feeds = kind === 'news' ? collection.feeds.filter(feed => feed.name === 'ESPN') : collection.feeds;
    const failures = feeds.flatMap(feed => !feed.checked?.[kind]
      ? (feed.issues ?? []).map(issue => feed.name + ' ' + issue) : []);
    return ['资料源请求失败。', ...failures].join(' ');
  }
  return reasons[state] ?? '截止时暂无该项已核对资料。';
}

function assessPredictionData(facts, { collection, fixtureGap, trial = false, marketReferenceEnabled = false, marketReadFailed = false } = {}) {
  const missing = [];
  const gap = (item, reason) => missing.push({ scope: 'facts', item, reason });
  if (fixtureGap) gap('赛前赛程匹配', fixtureGap);
  const recent = predictionDataSides.reduce((count, [side, label]) => {
    const available = Math.min(facts?.[side]?.recent?.length ?? 0, 5);
    if (available < 5) gap(label + '近五场联赛战绩', fixtureGap ??
      (available ? '赛前快照收录 ' + available + ' 场，可供参考。' : '赛前快照还没有该队已核实的同赛季联赛赛果。'));
    if (!available) gap(label + '联赛休息间隔', fixtureGap ?? '暂无最近一场已核实的联赛赛果，无法计算间隔。');
    return count + available;
  }, 0);
  const strength = facts?.strength;
  const standings = facts?.standings;
  const strengthCoverage = strength ? Math.min(strength.home.played, strength.away.played, 5) * 4
    : Math.min(standings?.home?.played ?? standings?.away?.played ?? 0, 5) * 2;
  if (!strength) {
    gap('球队赛季实力', fixtureGap ?? '已核实的同赛季联赛赛果不足以同时计算两队场均积分和净胜球。');
  } else {
    for (const [side, label] of predictionDataSides) {
      if (strength[side].played < 5) gap(label + '赛季实力样本',
        '本场已核对 ' + strength[side].played + ' 场赛季赛果，低于五场的完整覆盖基准。');
    }
  }
  for (const [side, label] of predictionDataSides) {
    if (!standings?.[side]) gap(label + '积分与参考排名', fixtureGap ?? '赛前快照还没有该队可用于排名的已核实联赛赛果。');
  }
  if (standings && standings.rankedTeams < standings.teamsInSource) gap('联赛参考排名覆盖',
    '赛前快照中 ' + standings.rankedTeams + ' 支球队有已核实赛果，来源涵盖 ' + standings.teamsInSource + ' 支球队。');
  gap('球员个人表现', '尚未接入球员个人出场和技术统计。首发与伤停中已有的球员资料按各自类别计入。');

  const reports = facts?.reports?.entries ?? [];
  const lineup = predictionDataSides.reduce((points, [side, label]) => {
    const entries = reports.filter(entry => entry.kind === 'lineup' && entry.side === side);
    if (entries.some(entry => entry.status === 'confirmed')) return points + 10;
    if (entries.length) {
      const reason = entries.some(entry => entry.status === 'reported')
        ? '名单来源未标记确认，按该队确认首发覆盖的一半计入。'
        : '当前仅有预计首发，按该队确认首发覆盖的一半计入。';
      gap(label + '确认首发', reason);
      return points + 5;
    }
    gap(label + '首发', fixtureGap ?? forecastReportGap('lineup', collection, trial));
    return points;
  }, 0);
  const absences = predictionDataSides.reduce((points, [side, label]) => {
    if (reports.some(entry => entry.kind === 'injury' && entry.side === side)) return points + 10;
    gap(label + '伤停与停赛', fixtureGap ?? forecastReportGap('injury', collection, trial));
    return points;
  }, 0);
  const news = reports.some(entry => entry.kind === 'news' && entry.side === 'match') ? 20
    : predictionDataSides.reduce((points, [side, label]) => {
      if (reports.some(entry => entry.kind === 'news' && entry.side === side)) return points + 10;
      gap(label + '赛前新闻', fixtureGap ?? forecastReportGap('news', collection, trial));
      return points;
    }, 0);

  const reference = facts?.marketReference;
  const marketCoverage = marketReferenceEnabled ? marketReferenceCoverage(reference) : null;
  const weights = distributePredictionWeights([recent * 2, strengthCoverage, lineup, absences, news], marketCoverage);
  if (marketReferenceEnabled && facts) {
    const reason = marketReadFailed ? '模型报价读取或校验失败。' : '模型资料截止时未取得该项已核对的同场赛前报价。';
    missing.push(...marketDataGaps({
      plays: reference?.plays ?? {}, marketQuotes: reference?.international ?? [], weeklyQuotes: reference?.weekly ?? [],
      jingcaiReason: reason, liveReason: reason, weeklyReason: reason,
    }, 'model-odds'));
  }
  if (marketCoverage === 0 && fixtureGap) gap('模型赛前赔率参考', fixtureGap);
  if (marketCoverage && weights.at(-1).percent === 0) gap('模型赛前赔率参考', '已取得同场报价，本场的球队和比赛资料不足以启动预测。');
  return { rule: 'prematch-weights-v2', weights, missing };
}

function modelAnalysisWeights(assessment) {
  return Object.fromEntries(assessment.weights.filter(item => item.percent > 0).map(item => [item.id, item.percent]));
}

const comparisonMarkets = [
  ['竞彩胜平负赔率', 'result', 3],
  ['竞彩让球胜平负赔率', 'handicap', 3],
  ['竞彩比分赔率', 'score', 31],
  ['竞彩总进球赔率', 'goals', 8],
  ['竞彩半全场赔率', 'halfFull', 9],
];
const liveOddsTypes = [['实时国际胜平负赔率', 'international_1x2'], ['实时亚洲让球赔率', 'international_asian_handicap']];
const weeklyComparisonTypes = [
  ['周度国际胜平负赔率', '1x2'], ['周度亚洲让球赔率', 'asian'], ['周度大小球赔率', 'totals'],
];

function marketReferenceCoverage(reference) {
  if (!reference) return 0;
  const fixed = comparisonMarkets.reduce((sum, [, key, expected]) =>
    sum + Math.min(1, Object.keys(reference.plays[key]?.prices ?? {}).length / expected), 0);
  const live = liveOddsTypes.filter(([, key]) => reference.international.some(quote => quote.market === key)).length;
  const weekly = weeklyComparisonTypes.filter(([, key]) => reference.weekly.some(quote => quote.market === key)).length;
  const total = comparisonMarkets.length + liveOddsTypes.length + weeklyComparisonTypes.length;
  return Math.max(1, Math.round((fixed + live + weekly) * 100 / total));
}

function marketDataGaps({ plays, handicap, marketQuotes, weeklyQuotes, laterPlays = {},
  jingcaiReason, handicapReason, liveReason, weeklyReason }, scope = 'market') {
  const missing = [];
  const gap = (item, reason) => missing.push({ scope, item, reason });
  if (scope === 'market' && !handicap) gap('竞彩三项让球数', handicapReason);
  for (const [label, key, expected] of comparisonMarkets) {
    const prices = plays[key]?.prices;
    const available = Object.keys(prices ?? {}).length;
    if (!available) {
      const reason = laterPlays[key]?.prices ? '同场报价在本次对照截止后入库。'
        : key === 'handicap' && handicap ? '同场已取得整数让球数，截止时无该玩法的有效三项报价。' : jingcaiReason;
      gap(label, reason);
    } else if (available < expected) {
      const sides = expected === 3 ? [['home', '主胜'], ['draw', '平局'], ['away', '客胜']]
        .filter(([side]) => !Object.hasOwn(prices, side)).map(([, side]) => side) : [];
      gap(label, '同场只收录 ' + available + '/' + expected + ' 项报价' +
        (sides.length ? '，缺' + sides.join('、') : '') + '。');
    }
  }
  for (const [label, key] of liveOddsTypes) {
    if (!marketQuotes.some(quote => quote.market === key)) gap(label, marketQuotes.length ? '已匹配同场实时源，未收录该玩法。' : liveReason);
  }
  for (const [label, key] of weeklyComparisonTypes) {
    if (!weeklyQuotes.some(quote => quote.market === key)) gap(label, weeklyQuotes.length ? '已匹配本期同场周度文件，未列该玩法。' : weeklyReason);
  }
  return missing;
}
