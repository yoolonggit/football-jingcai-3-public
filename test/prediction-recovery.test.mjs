import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

const html = await readFile(new URL('../web/index.html',import.meta.url),'utf8');
const script = html.slice(html.indexOf('function rememberPrediction('),html.indexOf("dateInput.addEventListener('change'"));
const id = 'abcde123-abcd-abcd-abcd-abcdef123456';
const path = '/prediction-runs/' + id;
const key = 'jingcai.prediction-task';

function harness(api, previous) {
  const saved = new Map(previous ? [[key,JSON.stringify(previous)]] : []);
  const events = {};
  const cancelTask = { addEventListener: (_,cb) => { events.cancel = cb; } };
  const resumeTask = { addEventListener: (_,cb) => { events.resume = cb; } };
  const findings = [];
  const context = createContext({
    AbortController, api, savedPrediction:undefined, runningTask:null, predictionTaskStorageKey:key,
    sessionStorage:{getItem:k=>saved.get(k) ?? null,setItem:(k,v)=>saved.set(k,v),removeItem:k=>saved.delete(k)},
    taskPanel:{},taskMatches:{},taskStatus:{focus() {}},taskProgress:{},cancelTask,resumeTask,
    predictSelected:{addEventListener() {}},predictAll:{addEventListener() {}},
    document:{activeElement:null},location:{hash:'#prediction'},performance:{now:()=>0},
    pageApiPostOptions: body => ({method:'POST',body:JSON.stringify(body)}),
    clearResults() {},updateSelection() {},showResults: results => findings.push(results),
    setTimeout,
  });
  runInContext(script,context);
  return {context,saved,events,findings};
}

test('restoring a completed prediction reads the original result without resubmitting credentials',async () => {
  const requests=[];
  const result={matches:[{status:'predicted'}]};
  const {context,saved,findings}=harness(async (url,options)=>{
    requests.push([url,options.method]);
    return url.endsWith('/result') ? result : {state:'succeeded',progress:100};
  },{id,label:'原任务'});
  context.restorePrediction();
  await new Promise(setImmediate);
  assert.deepEqual(requests,[[path,undefined],[path+'/result',undefined]]);
  assert.deepEqual(findings,[result]);
  assert.equal(context.runningTask,null);
  assert.equal(context.taskMatches.textContent,'原任务');
  assert.deepEqual(JSON.parse(saved.get(key)),{id,label:'原任务'});
});

test('an old cancel response cannot disturb the next task after a current result has arrived',async () => {
  const progress=Promise.withResolvers();
  const polled=Promise.withResolvers();
  const cancelled=Promise.withResolvers();
  const active=Promise.withResolvers();
  const result={matches:[{status:'predicted'}]};
  const later='11111111-2222-3333-4444-555555555555';
  const {context,saved,events,findings}=harness(async (url,options)=>{
    if (options.method==='DELETE') return cancelled.promise;
    if (url.endsWith('/result')) return result;
    if (url===path) { polled.resolve(); return progress.promise; }
    if (url.endsWith(later)) return active.promise;
    return {};
  });
  const first=context.runTaskRequest({id,credentials:{key:'qa-key'}},'早一笔');
  await polled.promise;
  context.cancelTask.disabled=false;
  const olderCancel=events.cancel();
  progress.resolve({state:'succeeded',progress:100});
  await first;
  assert.deepEqual(findings,[result]);
  const next=context.runTaskRequest({id:later},'新一笔',true);
  cancelled.resolve({state:'cancelled'});
  await olderCancel;
  assert.equal(context.runningTask.path,'/prediction-runs/'+later);
  assert.deepEqual(JSON.parse(saved.get(key)),{id:later,label:'新一笔'});
  active.resolve({state:'cancelled'});
  await next;
});

test('a lost submit response falls back to the original ID and can be queried again',async () => {
  let num=0;
  const calls=[];
  const {context,saved,events}=harness(async (url,options)=>{
    calls.push([url,options.method]);
    if (options.method==='POST') throw Error('连接中断');
    if (++num===1) throw Error('暂不可达');
    return {state:'cancelled',progress:100};
  });
  await context.runTaskRequest({id,credentials:{key:'qa-key'}},'原任务');
  assert.equal(context.resumeTask.hidden,false);
  assert.equal(saved.get(key).includes('qa-key'),false);
  events.resume();
  await new Promise(setImmediate);
  assert.deepEqual(calls,[['/prediction-runs','POST'],[path,undefined],[path,undefined]]);
  assert.match(context.taskStatus.textContent,/已取消/);
});
