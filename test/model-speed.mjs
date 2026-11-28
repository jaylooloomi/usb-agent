// node test/model-speed.mjs <runtime directory> <report.json> [batch,batch,...]
// Measures exactly the preloading path used by the terminal.
import fs from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
import path from 'node:path';
import {createModelSession} from '../src/model.mjs';
import {createWorkTools} from '../src/work-tools.mjs';

const [runtime,report,sequence='8,14,28'] = process.argv.slice(2);
const batches = sequence.split(',').map(Number);
if (!batches.every(value => Number.isInteger(value) && value > 0)) throw new Error('Invalid batch thread count');
const read = file => fs.readFile(file,'utf8').then(JSON.parse);
const base = (await read('config.json')).models.qwen35;
const toolset = createWorkTools({});
const definitions = [...await read('tools.json'),...toolset.definitions];
const target = 'windows-x86_64';
const context = '本工作階段尚未執行任何工具。';
const results = [];
try {
  for (const batch of batches) {
    const threads = 8;
    const session = createModelSession({home:process.cwd(),target,profile:{
      ...base,
      weights:path.resolve(runtime,'models/Qwen3.5-4B-Q4_K_M.gguf'),
      engines:{[target]:path.resolve(runtime,'windows-x86_64/llama/llama-server.exe')},
      args:[...base.args,'--threads',String(threads),'--threads-batch',String(batch)],
    }});
    const row = {threads,batch};
    results.push(row);
    try {
      const start = performance.now();
      await session.preload({definitions,context});
      row.readyMs = Math.round(performance.now()-start);
      const sent = performance.now();
      const result = await session.decide({prompt:'你好，請簡短打招呼。',definitions,context,signal:AbortSignal.timeout(120000)});
      if (!/你好/.test(result.reply ?? '')) throw new Error('Unexpected greeting reply');
      row.replyMs = Math.round(performance.now()-sent);
    } catch (error) {
      row.error = error.message;
    } finally {
      session.close();
    }
    console.log(JSON.stringify(row));
    await fs.writeFile(report,JSON.stringify(results,null,2));
  }
} finally {
  await toolset.close();
}
