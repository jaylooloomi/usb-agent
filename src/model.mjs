import {execFile, spawn} from 'node:child_process';
import path from 'node:path';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';

const exec = promisify(execFile);
const askAgain = '地端模型沒有選出可用的工具。可輸入 /help 查看支援的操作，或用 /codex 交付開發任務。';

export function profileForPlatform(config,target) {
  const profile = config.models[config.active];
  return profile?.engines && !profile.engines[target] ? config.models.needle3 : profile;
}

async function localOpenAI(profile, prompt, definitions, signal, {history=[], apiKey, context}={}) {
  const endpoint = new URL(profile.endpoint);
  if (endpoint.protocol !== 'http:' || !['127.0.0.1','[::1]'].includes(endpoint.hostname)
      || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error('本機模型端點必須是 127.0.0.1 或 [::1] 的 HTTP 位址。');
  }
  const response = await fetch(endpoint, {
    method:'POST', redirect:'error',
    headers:{'Content-Type':'application/json', ...(apiKey ? {Authorization:'Bearer ' + apiKey} : {})},
    signal:AbortSignal.any([signal,AbortSignal.timeout(120000)]),
    body:JSON.stringify({
      model:profile.model,
      temperature:0,
      max_tokens:384,
      chat_template_kwargs:{enable_thinking:false},
      messages:[
        {role:'system', content:'你是 USB Agent，以自然繁體中文簡短對話。聊天、提問建議直接用文字答覆。使用者要求實際操作時，從提供的工具挑一個並填入參數。缺必要資訊就簡短詢問，禁止編造路徑、儲存格或選擇器。使用者只問如何做、表明不要做、只討論計畫、或問上一步做了沒時，根據已知狀態回答，不要執行。開網站、操作工作區、查本機 IP 或交付 Codex 必須用工具，不能聲稱完成未執行的工作。有上一個工具結果時，「整理成 md」要呼叫 save_last_report，可自動命名。' + (context ? '\n本機工作狀態：' + context : '')},
        ...history,
        {role:'user', content:prompt},
      ],
      tools:definitions,
    }),
  });
  if (!response.ok) throw new Error('本機模型回傳 HTTP ' + response.status);
  const data = await response.json();
  const reply = data.choices?.[0]?.message;
  const calls = reply?.tool_calls ?? [];
  if (!calls.length && typeof reply?.content === 'string' && reply.content.trim()) return {reply:reply.content.trim()};
  if (!Array.isArray(calls) || calls.length !== 1 || !calls[0].function) throw new Error(askAgain);
  const {name, arguments:args} = calls[0].function;
  return {name,arguments:JSON.parse(args)};
}

async function availablePort() {
  const server = createServer();
  await new Promise((resolve,reject) => server.once('error',reject).listen(0,'127.0.0.1',resolve));
  const {port} = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

export function createModelSession({home, profile, target}) {
  let running;
  const history = [];
  async function start(signal) {
    if (running?.ready && !running.error) return running;
    const port = await availablePort();
    const key = randomUUID();
    const address = `http://127.0.0.1:${port}`;
    const exe = process.env.USBAgentEngine || path.resolve(home,profile.engines[target]);
    const model = path.resolve(home,profile.weights);
    const args = ['--model',model,'--alias',profile.model,'--host','127.0.0.1','--port',String(port),
      '--api-key',key,'--jinja','--ctx-size','8192','--parallel','1','--no-webui',...(profile.args ?? [])];
    const child = spawn(exe,args,{cwd:path.dirname(exe),windowsHide:true,stdio:['ignore','ignore','pipe']});
    const current = {child,address,key,ready:false,error:null,log:''};
    running = current;
    child.stderr.setEncoding('utf8').on('data',chunk => {current.log = (current.log + chunk).slice(-3200);});
    child.on('error', error => {current.error = error;});
    child.on('exit', code => {current.error ||= new Error('推論引擎結束：' + code);});
    const deadline = Date.now() + 240000;
    try {
      while (Date.now() < deadline) {
        if (current.error) throw new Error(current.error.message + '\n' + current.log);
        if (signal.aborted) throw signal.reason;
        const health = await fetch(address + '/health', {headers:{Authorization:'Bearer ' + key},signal:AbortSignal.timeout(2000)}).catch(() => null);
        if (health?.ok) {
          current.ready = true;
          return current;
        }
        await delay(400,undefined,{signal});
      }
      throw new Error('地端模型載入逾時。');
    } catch (error) {
      if (running === current) running = undefined;
      child.kill();
      throw error;
    }
  }
  return {
    async decide({prompt, tools, definitions, signal, context}) {
      let result;
      if (profile?.adapter === 'llama-server' && profile.engines?.[target]) {
        const {address,key} = await start(signal);
        result = await localOpenAI({...profile,endpoint:address + '/v1/chat/completions'},prompt,definitions,signal,{history,apiKey:key,context});
      } else if (profile?.adapter === 'local-openai') {
        result = await localOpenAI(profile,prompt,definitions,signal,{history,context});
      } else {
        result = await decide({home,profile,target,prompt,tools,definitions,signal});
      }
      if (result.reply) {
        history.push({role:'user',content:prompt},{role:'assistant',content:result.reply});
        if (history.length > 6) history.splice(0,2);
      }
      return result;
    },
    close() {
      const current = running;
      running = undefined;
      if (current && !current.error) current.child.kill();
    },
  };
}

async function decide({home, profile, target, prompt, tools, signal}) {
  if (profile?.adapter && profile.adapter !== 'cactus') throw new Error('模型轉接器不受支援。');
  if (!profile?.engines?.[target]) throw new Error('此平台沒有設定模型引擎。');
  const executable = process.env.USBAgentEngine || path.resolve(home, profile.engines[target]);
  const args = ['--model',path.resolve(home,profile.weights),'--tools',tools,'--fail-input-overflow','--prompt',prompt];
  const {stdout} = await exec(executable,args,{timeout:30000,maxBuffer:1024*1024,windowsHide:true,signal});
  const answer = JSON.parse(stdout);
  if (!answer.success || !Array.isArray(answer.function_calls) || answer.function_calls.length !== 1) throw new Error(askAgain);
  return answer.function_calls[0];
}
