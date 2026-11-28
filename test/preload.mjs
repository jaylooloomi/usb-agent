// node test/preload.mjs <bundle directory>
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {performance} from 'node:perf_hooks';
import path from 'node:path';
import {createInterface} from 'node:readline';

const bundle = path.resolve(process.argv[2] || '.');

async function measure(mode) {
  const launch = performance.now();
  const child = spawn(process.execPath,[path.join(bundle,'agent.mjs'),process.cwd()],{
    stdio:['pipe','pipe','pipe'],signal:AbortSignal.timeout(260000),
  });
  child.stdin.on('error',()=>{});
  const exited = new Promise((resolve,reject) => {
    child.once('error',reject);
    child.once('close',resolve);
  });
  let error = '', sent, ready, reply;
  const send = () => {
    if (sent !== undefined) return;
    sent = performance.now();
    child.stdin.write('你好，請簡短打招呼。\n');
  };
  if (mode === 'quit') child.stdin.end('/quit\n');
  child.stderr.setEncoding('utf8').on('data',data => {error += data;});
  for await (const line of createInterface({input:child.stdout})) {
    if (mode === 'immediate' && line.includes('正在預載')) send();
    if (line === '地端模型已就緒。') {
      assert.equal(ready,undefined,'only one ready notification');
      ready=performance.now();
      if (mode === 'ready') send();
    }
    if (sent !== undefined && reply === undefined && /你好[！!，,。]?/.test(line)) {
      reply=performance.now();
      child.stdin.end('/quit\n');
    }
  }
  assert.equal(await exited,0,error);
  assert.equal(error,'');
  if (mode === 'quit') {
    console.log(JSON.stringify({mode,exitMs:Math.round(performance.now()-launch)}));
    return;
  }
  assert.ok(ready && reply && sent);
  assert.ok(reply >= ready);
  console.log(JSON.stringify({mode,readyMs:Math.round(ready-launch),replyMs:Math.round(reply-sent)}));
}

for (const mode of ['quit','immediate','ready']) await measure(mode);
