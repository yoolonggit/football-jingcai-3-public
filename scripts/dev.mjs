import './build.mjs';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { openLocalDatabase } from './local-db.mjs';

const DB = await openLocalDatabase();
const publicPreview = process.env.JINGCAI_PUBLIC_PREVIEW === '1';
const previewVariables = ['FOOTBALL_DATA_ORG_TOKEN', 'ODDS_API_KEY', 'HOSTED_MODEL_PROVIDER',
  'OPENAI_API_KEY', 'OPENAI_MODEL', 'DEEPSEEK_API_KEY', 'DEEPSEEK_MODEL',
  'OPENROUTER_API_KEY', 'OPENROUTER_MODEL', 'SILICONFLOW_API_KEY', 'SILICONFLOW_MODEL',
  'JINGCAI_SUPERSCORE_TOKEN'];
const env = publicPreview ? { DB, publicPreview }
  : { DB, ...Object.fromEntries(previewVariables.map(name => [name, process.env[name]])) };

const { default: worker } = await import('../dist/server/index.js');
const portFlag = process.argv.indexOf('--port');
const port = Number(portFlag >= 0 ? process.argv[portFlag + 1] : process.env.PORT || 4173);

createServer(async (incoming, outgoing) => {
  try {
    const { method, headers } = incoming;
    const request = new Request(new URL(incoming.url, 'http://localhost:' + port), {
      method,
      headers,
      ...(method === 'GET' || method === 'HEAD' ? {} : { body: incoming, duplex: 'half' }),
    });
    const response = await worker.fetch(request, env, {
      waitUntil: work => { work.catch(error => console.error('Preview background task failed', error)); },
    });
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) Readable.fromWeb(response.body).pipe(outgoing);
    else outgoing.end();
  } catch {
    outgoing.writeHead(500).end('Preview request failed');
  }
}).listen(port, '0.0.0.0', () => {
  console.info(`Football Jingcai listening on port ${port} (${publicPreview ? 'public preview' : 'local access'}).`);
});
