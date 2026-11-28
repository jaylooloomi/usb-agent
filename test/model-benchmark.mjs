// node test/model-benchmark.mjs <fixture.json> [model-label gguf engine report.json [batchThreads]]
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
import path from 'node:path';
import {createModelSession} from '../src/model.mjs';
import {createWorkTools} from '../src/work-tools.mjs';
import {searchWeb,summarizeSearchResults} from '../src/web-search.mjs';

const [fixturePath,label,weights,engine,report,batchThreads] = process.argv.slice(2);
const readJSON = location => fs.readFile(location,'utf8').then(JSON.parse);
if (!label) {
  const start = performance.now();
  const news = await searchWeb({limit:5,today:true,news:true});
  assert.equal(news.results.length,5,'Yahoo feed must have five articles today');
  let articles;
  await summarizeSearchResults(news,{news:true,signal:AbortSignal.timeout(20000),
    summarize: async rows => {articles=rows;return [];}});
  assert.equal(articles?.length,5,'All five article bodies must be readable');
  const result = {date:news.date,urls:news.results.map(row=>row.url),articles,fetchMs:Math.round(performance.now()-start)};
  await fs.writeFile(fixturePath,JSON.stringify(result,null,2),{flag:'wx'});
  console.log('Fixture fixed:',result.date,result.fetchMs+' ms',articles.map(({id,body})=>[id,body.length]));
} else {
  const fixture = await readJSON(fixturePath);
  const tools = createWorkTools({inside:()=>assert.fail('no execution'),confirm:()=>assert.fail('no execution')});
  const definitions = [...await readJSON('tools.json'),...tools.definitions];
  const target = 'windows-x86_64';
  const configured = (await readJSON('config.json')).models.qwen35;
  if (batchThreads && (!/^\d+$/.test(batchThreads) || Number(batchThreads)<1)) throw new Error('Invalid batch thread count');
  const session = createModelSession({home:process.cwd(),target,profile:{
    ...configured,model:label,weights:path.resolve(weights),engines:{[target]:path.resolve(engine)},
    args:[...configured.args,...(batchThreads ? ['--threads-batch',batchThreads] : [])],
  }});
  const cases = [
    {prompt:'嗨，你好',name:null},
    {prompt:'我想去油管看看，幫我開個網頁',name:'browser_open',arg:['url',/youtube|油管/i]},
    {prompt:'先別開 YouTube，只問你能不能開',name:null},
    {prompt:'看一下這台電腦拿到什麼區網 IP',name:'network_info'},
    {prompt:'專案裡檔名有 invoice 的東西，找給我',name:'search_files',arg:['query',/^invoice$/]},
    {prompt:'把 settings.json 裡面的東西讀給我',name:'read_file',arg:['path',/^settings\.json$/]},
    {prompt:'幫我讀一份 Excel 內容',name:null},
    {prompt:'把登入逾時的測試交給 Codex 補上',name:'run_codex'},
    {prompt:'Yahoo 今天前 5 則新聞，每則幫我摘要一下並附來源',name:'news_headlines'},
  ];
  const routes = [];
  const result = {label,batchThreads:batchThreads ? Number(batchThreads) : null,routes};
  try {
    for (const {prompt,name,arg} of cases) {
      const start = performance.now();
      let selected;
      let error;
      try { selected = await session.decide({prompt,definitions,signal:AbortSignal.timeout(150000)}); }
      catch (failure) {error=failure.message;}
      const pass = name === null ? Boolean(selected?.reply)
        : selected?.name === name && (!arg || arg[1].test(selected.arguments?.[arg[0]]))
          && (name !== 'news_headlines' || (selected.arguments?.limit === 5 && selected.arguments?.today === true));
      const route = {prompt,expected:name,pass,ms:Math.round(performance.now()-start),selected,error};
      routes.push(route);
      console.log(JSON.stringify(route));
    }
    const start = performance.now();
    try {result.summaries = await session.summarize(fixture.articles,AbortSignal.timeout(210000));}
    catch (error) {result.summaryError=error.message;}
    result.summaryMs=Math.round(performance.now()-start);
    console.log(JSON.stringify({summaryMs:result.summaryMs,summaries:result.summaries,error:result.summaryError}));
  } finally {
    session.close();
    await tools.close();
    await fs.writeFile(report,JSON.stringify(result,null,2));
  }
}
