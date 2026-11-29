// Run with Node 22+: node test/usb.e2e.mjs <bundle> [--live-codex]
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:http';
import JSZip from 'jszip';

const bundle = path.resolve(process.argv[2] || '.');
const fixture = await fs.mkdtemp(path.join(tmpdir(),'usb-agent-e2e-'));
const workspace = path.join(fixture,'繁中 專案');
const data = path.join(fixture,'data');
await fs.mkdir(workspace);
await fs.mkdir(data);
await fs.mkdir(path.join(workspace,'notes'));
await fs.writeFile(path.join(workspace,'技術筆記.txt'),'本機文字驗收\n');
await fs.writeFile(path.join(fixture,'outside.txt'),'不可讀內容\n');

async function launch(lines, {home = bundle, env = {}} = {}) {
  const child = spawn(process.execPath, [path.join(home,'agent.mjs'),workspace], {
    env:{...process.env,USBAgentDataDirectory:data,...env},
    stdio:['pipe','pipe','pipe'],
    signal:AbortSignal.timeout(150000),
  });
  let out = '', err = '';
  child.stdout.setEncoding('utf8').on('data', chunk => {out += chunk;});
  child.stderr.setEncoding('utf8').on('data', chunk => {err += chunk;});
  child.stdin.on('error', () => {});
  child.stdin.end([...lines,'/quit',''].join('\n'));
  const code = await new Promise((resolve,reject) => {
    child.once('error',reject);
    child.once('close',resolve);
  });
  assert.equal(code,0,err);
  return {out,err};
}

let server;
try {
  const core = await launch([
    '/list',
    '/find 技術筆記',
    '/read 技術筆記.txt',
    '/read ../outside.txt',
    '/move ["技術筆記.txt","notes/技術筆記.txt"]',
    '/read notes/技術筆記.txt',
    '/codex 修復登入測試',
  ],{env:{USBAgentCodex:path.join(fixture,'missing-codex.exe')}});
  assert.equal((core.out.match(/^技術筆記\.txt$/gm) ?? []).length,2,core.out);
  assert.equal((core.out.match(/^本機文字驗收$/gm) ?? []).length,2,core.out);
  assert.match(core.err,/路徑超出工作目錄/);
  assert.doesNotMatch(core.out,/不可讀內容/);
  await assert.rejects(fs.access(path.join(workspace,'技術筆記.txt')));
  const draftID = core.out.match(/已儲存草稿 ([\da-f-]+)/i)?.[1];
  assert.ok(draftID,core.out);
  const failed = await launch(['/drafts','/retry ' + draftID],{
    env:{USBAgentCodex:path.join(fixture,'missing-codex.exe')},
  });
  assert.match(failed.err,/找不到 Codex CLI/);
  assert.match(failed.out,new RegExp(draftID));
  const directory = path.join(data,'drafts');
  assert.equal((await fs.readdir(directory)).length,1);
  assert.equal(JSON.parse(await fs.readFile(path.join(directory,draftID + '.json'),'utf8')).prompt,'修復登入測試');
  assert.doesNotMatch(core.out,/\[yes \/ no\]/);
  console.log('PASS: local file boundary, move, draft and retry without confirmation');

  const xlsx = new JSZip();
  xlsx.file('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>');
  xlsx.file('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  xlsx.file('xl/workbook.xml','<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="測試 明細" sheetId="1" r:id="rId1"/></sheets></workbook>');
  xlsx.file('xl/_rels/workbook.xml.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>');
  xlsx.file('xl/worksheets/sheet1.xml','<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><v>17</v></c></row></sheetData></worksheet>');
  const workbook = path.join(workspace,'試算 表.xlsx');
  await fs.writeFile(workbook, await xlsx.generateAsync({type:'nodebuffer'}));
  const excel = await launch([
    '/excel sheets "試算 表.xlsx"',
    '/excel read "試算 表.xlsx" "測試 明細" A1',
    '/excel write "試算 表.xlsx" "測試 明細" A1 42',
    '/excel read "試算 表.xlsx" "測試 明細" A1',
  ]);
  assert.equal(excel.err,'');
  assert.match(excel.out,/17/);
  assert.match(excel.out,/"測試 明細"/);
  assert.doesNotMatch(excel.out,/\[yes \/ no\]/);
  const updated = await JSZip.loadAsync(await fs.readFile(workbook));
  assert.match(await updated.file('xl/worksheets/sheet1.xml').async('string'),/<v>42<\/v>/);
  console.log('PASS: XLSX sheet, range and direct write');

  if (process.platform === 'win32') {
    const health = await launch(['/health','/health save']);
    assert.doesNotMatch(health.err,/無法完成/);
    assert.equal((health.out.match(/^Windows 電腦健檢$/gm) ?? []).length,2,health.out);
    assert.match(health.out,/CPU 約 .*平均使用率/);
    assert.match(health.out,/C: 可用/);
    const reports = (await fs.readdir(workspace)).filter(name=>/^windows-health-.+\.md$/.test(name));
    assert.equal(reports.length,1);
    const markdown = await fs.readFile(path.join(workspace,reports[0]),'utf8');
    assert.match(markdown,/^# Windows 電腦健檢\n/);
    assert.match(markdown,/觀察與建議/);
    console.log('PASS: Windows health report with Markdown saved on request');
  }

  const replacement = path.join(fixture,'replacement');
  await fs.mkdir(replacement);
  for (const item of ['agent.mjs','tools.json','src','node_modules']) {
    await fs.cp(path.join(bundle,item),path.join(replacement,item),{recursive:true,verbatimSymlinks:true});
  }
  const seen = [];
  server = createServer(async (request,response) => {
    if (request.method === 'GET') {
      response.writeHead(200,{'content-type':'text/html; charset=utf-8'});
      return response.end('<!doctype html><title>USB Agent Browser Fixture</title><input id="name"><button id="go" onclick="document.querySelector(\'#out\').textContent=document.querySelector(\'#name\').value">顯示</button><p id="out"></p>');
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks));
    seen.push(payload);
    response.writeHead(200,{'content-type':'application/json'});
    const current = payload.messages.at(-1).content;
    if (current === '給我測試頁的連結') {
      const url = `http://127.0.0.1:${request.socket.localPort}/`;
      return response.end(JSON.stringify({choices:[{message:{content:`測試頁在這裡：[測試頁](${url})`}}]}));
    }
    if (current.startsWith('對話驗證第')) {
      return response.end(JSON.stringify({choices:[{message:{content:`已回答${current}`}}]}));
    }
    response.end(JSON.stringify({choices:[{message:{tool_calls:[{
      function:{name:'read_file',arguments:'{"path":"notes/技術筆記.txt"}'},
    }]}}]}));
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const port = server.address().port;
  await fs.writeFile(path.join(replacement,'config.json'), JSON.stringify({
    active:'test',models:{test:{adapter:'local-openai',endpoint:`http://127.0.0.1:${port}/v1/chat/completions`,model:'fixture'}},
  }));
  const alternative = await launch(['Please examine my lab notes.'],{home:replacement});
  assert.equal(alternative.err,'');
  assert.match(alternative.out,/本機文字驗收/);
  assert.equal(seen.length,1);
  assert.equal(seen[0].messages[1].content,'Please examine my lab notes.');
  assert.ok(seen[0].tools.some(tool => tool.function.name === 'read_file'));
  console.log('PASS: replace engine using localhost model adapter');

  const prompts = Array.from({length:7}, (_,index)=>`對話驗證第 ${index+1} 輪`);
  const history = await launch(prompts, {home:replacement});
  assert.equal(history.err,'');
  const messages = seen.at(-1).messages.slice(1);
  assert.deepEqual(messages.filter(item=>item.role === 'user').map(item=>item.content),prompts.slice(1));
  assert.deepEqual(messages.filter(item=>item.role === 'assistant').map(item=>item.content),
    prompts.slice(1,-1).map(prompt=>`已回答${prompt}`));
  console.log('PASS: local model receives the prior five completed conversation turns');

  if (process.argv.includes('--browser')) {
    const browser = await launch([
      `/browser open http://127.0.0.1:${port}/`,
      '/browser fill #name "瀏覽器實測成功"',
      '/browser click #go',
      '/browser read','/browser close',
    ],{home:replacement,env:{USBAgentBrowserHeadless:'1'}});
    assert.equal(browser.err,'');
    assert.match(browser.out,/"text":[^\n]+瀏覽器實測成功/);
    assert.doesNotMatch(browser.out,/\[yes \/ no\]/);
    console.log('PASS: Chromium navigation, input, click, visible result and shutdown');

    const requestsBefore = seen.length;
    const reference = await launch(['給我測試頁的連結','打開它','/browser read','/browser close'],{
      home:replacement,env:{USBAgentBrowserHeadless:'1'},
    });
    assert.equal(reference.err,'');
    assert.match(reference.out,/在獨立瀏覽器工作階段開啟 http:\/\/127\.0\.0\.1:/);
    assert.match(reference.out,/"title": "USB Agent Browser Fixture"/);
    assert.equal(seen.length-requestsBefore,1);
    console.log('PASS: explicit follow-up opens the assistant-provided localhost URL');
  }

  if (process.argv.includes('--live-codex')) {
    const live = await launch([
      '/codex Use the apply_patch tool to create usb-agent-check.txt containing USB_AGENT_LIVE_OK in the current workspace. This is a disposable test workspace. Do not change other files.',
    ]);
    assert.equal(live.err,'');
    assert.match(live.out,/Codex 已完成/);
    assert.equal((await fs.readFile(path.join(workspace,'usb-agent-check.txt'),'utf8')).trim(),'USB_AGENT_LIVE_OK');
    console.log('PASS: authenticated Codex wrote via USB Agent in selected disposable workspace');
  }
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
  await fs.rm(fixture,{recursive:true,force:true});
}
