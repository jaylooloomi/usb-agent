import * as fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline/promises';
import {tmpdir} from 'node:os';
import {createDrafts} from './src/drafts.mjs';
import {runCodex} from './src/codex.mjs';
import {createConversation,hasCurrentMutationRequest} from './src/conversation.mjs';
import {createModelSession,profileForPlatform} from './src/model.mjs';
import {withHostModelTuning} from './src/host-model-tuning.mjs';
import {createWorkTools} from './src/work-tools.mjs';
import {formatHealth} from './src/health.mjs';
import {moveFile} from './src/organize.mjs';
import {formatNetwork,saveReport} from './src/reports.mjs';
import {formatSearch,summarizeSearchResults} from './src/web-search.mjs';

const home = path.dirname(fileURLToPath(import.meta.url));
const readJson = async filename => JSON.parse((await fs.readFile(filename, 'utf8')).replace(/^\uFEFF/, ''));
const config = await readJson(path.join(home, 'config.json'));
const platform = {win32:'windows', darwin:'macos', linux:'linux'}[process.platform];
const target = platform + '-' + (process.arch === 'x64' ? 'x86_64' : process.arch);
const profile = await withHostModelTuning({home,target,modelKey:config.active,profile:profileForPlatform(config,target)});
const model = createModelSession({home,profile,target});
process.title = 'USB Agent — ' + (profile?.model ?? 'Needle 3');
const cli = createInterface({input:process.stdin, output:process.stdout});
const lines = cli[Symbol.asyncIterator]();
let root = await fs.realpath(process.argv[2] || process.cwd());
if (!(await fs.stat(root)).isDirectory()) throw new Error('請指定工作目錄。');
const drafts = createDrafts(process.env.USBAgentDataDirectory || home);
const conversation = createConversation();
const work = createWorkTools({inside, confirm, sites:config.sites, headless:process.env.USBAgentBrowserHeadless === '1'});
const basicDefinitions = await readJson(path.join(home,'tools.json'));
const definitions = [...basicDefinitions, ...work.definitions];
const schemaDirectory = await fs.mkdtemp(path.join(tmpdir(), 'usbagent-tools-'));
const tools = path.join(schemaDirectory, 'tools.json');
await fs.writeFile(tools, JSON.stringify(definitions));
let activeTurn;
let closing = false;
let lastReport;
let lastStatus = '本工作階段尚未執行任何工具。';

function interrupt() {
  if (activeTurn) activeTurn.abort();
  else cli.close();
}
function terminate() {
  activeTurn?.abort();
  cli.close();
}
process.on('SIGINT', interrupt);
process.on('SIGTERM', terminate);
cli.on('SIGINT', interrupt);

async function inside(relative) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative)
      || (process.platform === 'win32' && relative.includes(':'))) throw new Error('請輸入相對路徑。');
  const resolved = await fs.realpath(path.resolve(root,relative));
  const rel = path.relative(root,resolved);
  if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw new Error('路徑超出工作目錄。');
  return resolved;
}

async function files(dir, output, budget) {
  for await (const entry of await fs.opendir(dir)) {
    if (--budget.remaining < 0) throw new Error('檔案數量過多，請選擇更小的工作目錄。');
    if (entry.name === '.git' || entry.name === 'node_modules' || entry.isSymbolicLink()) continue;
    const candidate = path.join(dir,entry.name);
    const file = await inside(path.relative(root,candidate));
    if (entry.isDirectory()) await files(file,output,budget);
    if (entry.isFile()) output.push(file);
  }
}

async function confirm(message) {
  console.log(message.replace(/[？?]$/u,''));
  return true;
}

async function codex(prompt, write = true, existingDraft) {
  const task = {directory:root,prompt,write};
  const save = async () => console.log('已儲存草稿 ' + (existingDraft ?? await drafts.save(task)));
  console.log(JSON.stringify(task,null,2));
  try {
    console.log('Codex 執行中，可按 Ctrl+C 取消。');
    await runCodex({...task,signal:activeTurn.signal,report:message => console.log(message)});
    console.log('Codex 已完成。');
    return 'Codex 已完成。';
  } catch (error) {
    console.error('Codex 未完成：' + error.message);
    await save();
    return 'Codex 未完成，已儲存草稿。';
  }
}

async function run(call,prompt,input) {
  if (work.names.has(call.name)) {
    const result = await work.run(call, {input,signal:activeTurn.signal});
    if (call.name === 'network_info') {
      lastReport = {file:'network',title:'本機網路資訊',text:formatNetwork(result)};
      console.log(lastReport.text);
      lastStatus = '已查詢本機網路資訊，可將這份結果另存成 Markdown。目前尚未存檔或開檔。';
    } else if (call.name === 'health_check') {
      lastReport = {file:'windows-health',title:'Windows 電腦健檢',text:formatHealth(result)};
      console.log(lastReport.title + '\n' + lastReport.text);
      const saveRequested = input === '/health save' ||
        (/(?:另存|儲存|存成|存為|存到|存檔|寫成|匯出|輸出成|save|export)/iu.test(input)
          && hasCurrentMutationRequest('save_last_report',input));
      if (saveRequested) {
        const {file} = await saveReport({root,report:lastReport,open:false});
        console.log('已儲存 ' + file);
        lastStatus = '已完成本機健檢並存成 Markdown：' + path.basename(file) + '。';
      } else {
        lastStatus = '已完成本機健檢。目前尚未存檔，可將這份報告另存成 Markdown。';
      }
    } else if (call.name === 'news_headlines' || call.name === 'web_search') {
      if (call.name === 'news_headlines' && result.results.length) {
        console.log('正在讀取新聞內文，並用地端模型逐則整理…');
      }
      const output = await summarizeSearchResults(result,{
        summarize:model.summarize,signal:activeTurn.signal,news:call.name === 'news_headlines',
      });
      lastReport = {file:'web-results',title:output.source,text:formatSearch(output)};
      console.log(lastReport.text);
      lastStatus = '已顯示 ' + result.results.length + ' 筆線上結果，可另存 Markdown。';
      return {reply:lastStatus,links:output.results.map(item=>item.url)};
    } else {
      console.log(JSON.stringify(result,null,2));
      lastStatus = call.name === 'browser_open' ? '已開啟瀏覽器網頁。' : '上次工具已完成：' + call.name;
    }
    return {reply:lastStatus,links:['browser_open','browser_read'].includes(call.name) && result.url ? [result.url] : []};
  }
  const args = call.arguments ?? {};
  switch(call.name) {
    case 'save_last_report': {
      if (!lastReport) throw new Error('目前沒有可另存的工具結果。請先產生要整理的內容。');
      if (typeof args.open !== 'boolean') throw new Error('請指定是否開啟報告。');
      const result = await saveReport({root,report:lastReport,filename:args.filename,open:args.open});
      lastStatus = '已存成 Markdown：' + path.basename(result.file) + (result.opened ? '，已送交本機編輯器開啟。' : '，尚未開啟。');
      console.log('已儲存 ' + result.file + (result.opened ? '，並送交本機編輯器開啟。' : ''));
      return {reply:lastStatus};
    }
    case 'list_files':
    case 'search_files': {
      const query = call.name === 'search_files' ? args.query : '';
      if (typeof query !== 'string' || (call.name === 'search_files' && !query.trim())) throw new Error('請提供搜尋關鍵字。');
      const result = [];
      await files(root,result,{remaining:10000});
      const matching = result.map(file=>path.relative(root,file)).filter(file=>file.toLowerCase().includes(query.toLowerCase())).sort();
      const listing = matching.slice(0,100).join('\n') || '找不到符合的檔案。';
      console.log(listing);
      if (matching.length > 100) console.log('僅顯示前 100 筆。');
      return {reply:'列出 ' + matching.length + ' 筆符合項目。'};
    }
    case 'read_file': {
      const file = await inside(args.path);
      const handle = await fs.open(file,'r');
      try {
        if (!(await handle.stat()).isFile()) throw new Error('請指定一般檔案。');
        const bytes = Buffer.alloc(16385);
        const {bytesRead} = await handle.read(bytes);
        const visible = bytes.subarray(0,Math.min(bytesRead,16384));
        if (visible.includes(0)) throw new Error('請指定文字檔。');
        const text = visible.toString('utf8').replace(/[\x00-\x08\x0B-\x1F\x7F]/g,'');
        console.log(text);
        lastReport = {title:'文字檔內容',file:'file-report',text};
        lastStatus = '已讀取文字檔並可另存 Markdown，尚未另存。';
        if (bytesRead > 16384) console.log('僅顯示前 16 KiB。');
      } finally {await handle.close();}
      return {reply:'已讀取 ' + args.path + '。'};
    }
    case 'run_codex':
      if (!/\bcodex\b/i.test(input)) {
        const reply = '這項任務可交給 Codex。若要使用雲端，直接說「用 Codex」加上你的需求。';
        console.log(reply);
        return {reply};
      }
      return {reply:await codex(prompt)};
    default: throw new Error('請指定列檔、搜尋、讀取，或明確指定 Codex 任務。');
  }
}

function help() {
  console.log('/cd 路徑　/list　/find 關鍵字　/read 相對路徑　/move ["來源","目的地"]');
  console.log('/codex 任務　/codex-read 任務　/drafts　/retry ID　/help　/quit');
  console.log('/report　將最近的網路或讀檔結果存為 Markdown 並開啟');
  console.log(work.help.join('\n'));
  console.log('可以直接用繁中描述要做的事。');
}

console.log('USB Agent　工作目錄：' + root);
console.log('地端模型：' + (profile?.model ?? 'Needle 3') + (model.canPreload ? '（正在預載，可以先輸入）' : ''));
if (model.canPreload) {
  void model.preload({definitions,context:lastStatus}).then(() => {
    if (!closing) console.log('地端模型已就緒。');
  },error => {
    if (!closing) console.error('地端模型預載未完成，下一次自然語句會重試：' + error.message.split('\n')[0]);
  });
}
help();
try {
  for (;;) {
    if (process.stdin.isTTY) process.stdout.write('> ');
    const {value:line,done} = await lines.next();
    if (done) break;
    const input = line.trim();
    if (!input) continue;
    if (input === '/quit') break;
    if (input === '/help') {help();continue;}
    activeTurn = new AbortController();
    let completed;
    try {
      if (input.startsWith('/cd ')) {
        const next = await fs.realpath(path.resolve(root,input.slice(4).trim()));
        if (!(await fs.stat(next)).isDirectory()) throw new Error('請指定目錄。');
        root = next;
        console.log(root);
        completed = {reply:'已切換工作目錄。'};
        continue;
      }
      if (input === '/drafts') {
        const items = await drafts.list();
        console.log(items.join('\n') || '目前沒有草稿。');
        completed = {reply:'目前有 ' + items.length + ' 份草稿。'};
        continue;
      }
      if (input.startsWith('/retry ')) {
        const id = input.slice(7).trim();
        const saved = await drafts.load(id);
        if (path.relative(root, saved.directory) !== '') throw new Error('請先切換回原草稿的工作目錄：' + saved.directory);
        completed = {reply:await codex(saved.prompt, saved.write, id)};
        continue;
      }
      if (input.startsWith('/codex-read ')) {
        completed = {reply:await codex(input.slice(12).trim(), false)};
        continue;
      }
      if (input.startsWith('/move ')) {
        const args = JSON.parse(input.slice(6));
        if (!Array.isArray(args) || args.length !== 2) throw new Error('格式：/move ["來源","目的地"]');
        const reply = await moveFile({from:args[0],destination:args[1],root,inside,confirm});
        console.log(reply);
        completed = {reply};
        continue;
      }
      if (input === '/report') {
        completed = await run({name:'save_last_report',arguments:{open:true}},input,input);
        continue;
      }
      const additional = work.parseCommand(input);
      if (additional) {
        completed = await run(additional,input,input);
        continue;
      }
      const direct = input.match(/^\/(list|find|read|codex)(?:\s+(.*))?$/);
      if (direct) {
        const [, command, value] = direct;
        if (command !== 'list' && !value) throw new Error('請輸入參數。');
        const names = {list:'list_files',find:'search_files',read:'read_file',codex:'run_codex'};
        completed = await run({name:names[command],arguments:{query:value,path:value}},value,input);
      } else {
        const reference = conversation.resolveOpen(input);
        if (reference?.kind === 'open') {
          const call = {name:'browser_open',arguments:{url:reference.url}};
          completed = await run(call,input,reference.url);
          continue;
        }
        if (reference) {
          const reply = reference.kind === 'choices'
            ? ['你要開第幾個連結？',...reference.urls.map((url,index)=>`${index+1}. ${url}`)].join('\n')
            : '這個工作階段裡找不到你指的連結。請貼上網址或說出網站名稱。';
          console.log(reply);
          completed = {reply,links:reference.urls};
          continue;
        }
        const history = conversation.messages();
        const call = await model.decide({prompt:input,tools,definitions,signal:activeTurn.signal,context:lastStatus,history});
        if (call.reply) {
          console.log(call.reply);
          completed = {reply:call.reply};
        } else if (history.length && !hasCurrentMutationRequest(call.name,input)) {
          const reply = '請在這一輪說明你要執行哪項操作。';
          console.log(reply);
          completed = {reply};
        } else completed = await run(call,input,input);
      }
    } catch (error) {
      lastStatus = '上次操作未成功。請使用工具重新操作時才執行。';
      console.error('無法完成：' + error.message);
      completed = {reply:lastStatus};
    }
    finally {
      conversation.remember(input,completed);
      activeTurn = undefined;
    }
  }
} finally {
  closing = true;
  cli.close();
  process.off('SIGINT', interrupt);
  process.off('SIGTERM', terminate);
  model.close();
  try { await work.close(); }
  finally { await fs.rm(schemaDirectory,{recursive:true,force:true}); }
}
