// Exercise actual tools selected by Qwen in the portable bundle without approvals.
import {strict as assert} from 'node:assert';
import {spawn} from 'node:child_process';
import path from 'node:path';
import {mkdtemp,rm,writeFile,readdir,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';

const bundle = path.resolve(process.argv[2] || '.');
const workspace = await mkdtemp(path.join(tmpdir(),'usb-agent-qwen-'));
await writeFile(path.join(workspace,'驗收筆記.txt'),'本機工具驗收字樣');
const child = spawn(process.execPath,[path.join(bundle,'agent.mjs'),workspace],{
  env:{...process.env,USBAgentBrowserHeadless:'1'},
  stdio:['pipe','pipe','pipe'],
  signal:AbortSignal.timeout(420000),
});
let out = '';
let errors = '';
child.stdout.setEncoding('utf8').on('data',chunk=>{out += chunk;});
child.stderr.setEncoding('utf8').on('data',chunk=>{errors += chunk;});
child.stdin.on('error',()=>{});
child.stdin.end([
  'hi','幫我打開油管的首頁','/browser close','這台的區網 IP 給我看一下',
  '整理成md檔案 幫我打開','??? 打開沒',
  '把驗收筆記.txt的內容讀給我','/quit','',
].join('\n'));
try {
  const code = await new Promise((resolve,reject)=>{
    child.once('error',reject);
    child.once('close',resolve);
  });
  assert.equal(code,0,errors);
  assert.equal(errors,'');
  assert.doesNotMatch(out,/\[yes \/ no\]/);
  assert.match(out,/地端模型：Qwen3\.5-4B/);
  assert.match(out,/"url": "https:\/\/www\.youtube\.com\/"/);
  assert.match(out,/"status": 200/);
  assert.match(out,/IPv4|IPv6/);
  assert.match(out,/本機工具驗收字樣/);
  assert.doesNotMatch(out,/"ipconfig":/);
  assert.match(out,/已儲存 .*\.md，並送交本機編輯器開啟/);
  const reports = (await readdir(workspace)).filter(file => file.endsWith('.md'));
  assert.equal(reports.length,1);
  assert.match(await readFile(path.join(workspace,reports[0]),'utf8'),/^# 本機網路資訊\n/);
  console.log('PASS: portable Qwen selected browser, network, file and Markdown/open tools; no confirmations');
} finally {
  await rm(workspace,{recursive:true,force:true});
}
