import {spawn} from 'node:child_process';
import {constants} from 'node:fs';
import {access, readdir, realpath, stat} from 'node:fs/promises';
import path from 'node:path';
import {createInterface} from 'node:readline';

async function executable(file) {
  try {
    if (!(await stat(file)).isFile()) return null;
    await access(file, constants.X_OK);
    return await realpath(file);
  } catch {
    return null;
  }
}

export async function findCodex() {
  const override = process.env.USBAgentCodex;
  if (override) {
    if (!path.isAbsolute(override) || /\.(cmd|bat|ps1)$/i.test(override)) {
      throw new Error('USBAgentCodex 必須指向原生執行檔的絕對路徑。');
    }
    return executable(override);
  }
  const windows = process.platform === 'win32';
  for (const directory of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!path.isAbsolute(directory)) continue;
    const found = await executable(path.join(directory, windows ? 'codex.exe' : 'codex'));
    if (found) return found;
  }
  if (!windows || !process.env.LOCALAPPDATA) return null;
  // The Windows desktop app stores its CLI under a versioned bin directory.
  const bin = path.join(process.env.LOCALAPPDATA, 'OpenAI', 'Codex', 'bin');
  const dirs = await readdir(bin, {withFileTypes:true}).catch(() => []);
  const candidates = [];
  for (const entry of dirs) {
    if (!entry.isDirectory()) continue;
    const file = await executable(path.join(bin, entry.name, 'codex.exe'));
    if (file) candidates.push({file, modified:(await stat(file)).mtimeMs});
  }
  return candidates.sort((a,b) => b.modified - a.modified)[0]?.file ?? null;
}

export async function runCodex({directory, prompt, signal, write = true, report}) {
  const file = await findCodex();
  if (!file) throw new Error('找不到 Codex CLI。可安裝獨立版，或設定 USBAgentCodex 指向執行檔。');
  const windows = process.platform === 'win32' ? ['-c','windows.sandbox="unelevated"'] : [];
  const child = spawn(file, [
    ...windows, '-a', 'never', 'exec', '--json', '--ephemeral', '--ignore-user-config', '--skip-git-repo-check',
    '--sandbox', write ? 'workspace-write' : 'read-only', '-',
  ], {cwd:directory, stdio:['pipe','pipe','pipe'], shell:false, windowsHide:true, signal});
  let spawnError;
  const exit = new Promise(resolve => {
    child.on('error', error => {spawnError = error;});
    child.on('close', (code, termination) => resolve({code, termination}));
  });
  child.stdin.on('error', () => {});
  child.stdin.end(prompt, 'utf8');
  let diagnostic = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => {diagnostic = (diagnostic + chunk).slice(-4096);});
  let failure;
  let finished = false;
  for await (const line of createInterface({input:child.stdout})) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (event.type === 'turn.completed') finished = true;
    if (event.type === 'turn.failed' || event.type === 'error') failure = event.error?.message ?? event.message ?? failure;
    if (event.type === 'item.completed' && event.item?.type === 'agent_message') report(event.item.text);
  }
  const {code, termination} = await exit;
  if (signal?.aborted) throw new Error('已取消 Codex。請先查看工作目錄再決定是否重送。');
  if (spawnError) throw spawnError;
  if (code !== 0 || !finished) throw new Error(failure || diagnostic.trim() || `Codex 未完成（${termination ?? code}）。`);
}
