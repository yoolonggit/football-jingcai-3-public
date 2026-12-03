import { mkdir, readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const [html, worker, sources, odds, engine, backtest, archive, fixtures, teamForm, weeklyOdds,
  jingcaiSchedule, fixtureReports, jingcaiPrediction, jingcaiHandicaps, jingcaiMarketData, jingcaiSettlement,
  leagueSourceFallback, prematchReportSources, prematchReports, predictionDataAssessment, manifest] = await Promise.all([
  readFile('web/index.html', 'utf8'),
  readFile('worker/index.js', 'utf8'),
  readFile('worker/sources.js', 'utf8'),
  readFile('worker/odds.js', 'utf8'),
  readFile('worker/engine.js', 'utf8'),
  readFile('worker/backtest.js', 'utf8'),
  readFile('worker/real-odds-archive.js', 'utf8'),
  readFile('worker/openfootball.js', 'utf8'),
  readFile('worker/team-form.js', 'utf8'),
  readFile('worker/weekly-odds.js', 'utf8'),
  readFile('worker/jingcai-schedule.js', 'utf8'),
  readFile('worker/fixture-reports.js', 'utf8'),
  readFile('worker/jingcai-prediction.js', 'utf8'),
  readFile('worker/jingcai-handicaps.js', 'utf8'),
  readFile('worker/jingcai-markets.js', 'utf8'),
  readFile('worker/jingcai-settlement.js', 'utf8'),
  readFile('worker/league-source-fallback.js', 'utf8'),
  readFile('worker/prematch-report-sources.js', 'utf8'),
  readFile('worker/prematch-reports.js', 'utf8'),
  readFile('worker/prediction-data-assessment.js', 'utf8'),
  readFile('package.json', 'utf8'),
]);
const { version } = JSON.parse(manifest);
assert.match(version, /^\d+\.\d+\.\d+$/);
const output = 'const appVersion = ' + JSON.stringify(version) + ';\n' +
  'const html = ' + JSON.stringify(html.replace('__APP_VERSION__', version)) + ';\n' +
  [sources, odds, engine, backtest, archive, fixtures, teamForm, weeklyOdds, jingcaiSchedule,
    fixtureReports, jingcaiPrediction, jingcaiHandicaps, jingcaiMarketData, jingcaiSettlement, leagueSourceFallback,
    prematchReportSources, prematchReports, predictionDataAssessment, worker].join('\n');
const bundle = await import('data:text/javascript;base64,' + Buffer.from(output).toString('base64'));
assert.equal(typeof bundle.default.fetch, 'function');
await mkdir('dist/server', { recursive: true });
await writeFile('dist/server/index.js', output);
