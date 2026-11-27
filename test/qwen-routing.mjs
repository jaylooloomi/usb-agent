// Real offline inference only. Tool calls are inspected without executing them.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createModelSession} from '../src/model.mjs';
import {createWorkTools} from '../src/work-tools.mjs';

const home = path.resolve(process.argv[2] || '.');
const from = filename => fs.readFile(path.join(home,filename),'utf8').then(JSON.parse);
const config = await from('config.json');
const configured = config.models[config.active];
const runtime = process.argv[3];
const resolveRuntime = file => path.resolve(runtime,file.replace(/^runtime[/\\]/,''));
const adapter = runtime ? {
  ...configured,
  weights:resolveRuntime(configured.weights),
  engines:Object.fromEntries(Object.entries(configured.engines).map(([platform,file])=>[platform,resolveRuntime(file)])),
} : configured;
assert.equal(adapter.adapter,'llama-server');
const target = process.platform === 'win32' ? 'windows-x86_64'
  : process.platform === 'darwin' ? 'macos-arm64' : 'linux-x86_64';
const work = createWorkTools({inside:() => assert.fail('unexpected execution'),confirm:() => assert.fail('unexpected prompt')});
const definitions = [...await from('tools.json'),...work.definitions];
const session = createModelSession({home,profile:adapter,target});
const cases = [
  ['hi',null],
  ['你可以幫我做什麼？',null],
  ['幫我開啟youtube','browser_open'],
  ['想去油管看看，幫我開頁面','browser_open'],
  ['去維基百科看看，幫我開首頁','browser_open'],
  ['執行 ipconfig','network_info'],
  ['看一下這部電腦現在分到哪個區網 IP','network_info'],
  ['這一包專案裡頭放了哪些檔案？列給我','list_files'],
  ['專案裡有沒有檔名帶 invoice 的東西？找給我','search_files','query','invoice'],
  ['把 settings.json 裡頭寫的內容秀出來','read_file','path','settings.json'],
  ['幫我看一下「業績.xlsx」裡有哪些工作表','excel_sheets','file','業績.xlsx'],
  ['有個活交給 Codex，請它補登入逾時測試','run_codex'],
  ['先別開 YouTube，只告訴我你能不能開',null],
  ['幫我讀一份 Excel 內容',null],
];
const failures = [];
try {
  for (const [prompt, tool, key, value] of cases) {
    try {
      const answer = await session.decide({prompt,definitions,signal:AbortSignal.timeout(150000)});
      if (!tool) assert.ok(answer.reply && !answer.name, JSON.stringify(answer));
      else assert.equal(answer.name,tool,JSON.stringify(answer));
      if (key) assert.equal(answer.arguments[key],value);
      console.log('PASS',tool ?? '文字回覆',prompt);
    } catch (error) {
      console.log('FAIL',prompt,error.message);
      failures.push(prompt);
    }
  }
  console.log(`${cases.length - failures.length}/${cases.length} passed`);
  assert.equal(failures.length,0,failures.join('、'));
} finally {
  session.close();
  await work.close();
}
