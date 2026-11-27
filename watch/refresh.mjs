import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath, pathToFileURL} from 'node:url';

const platform = process.platform;
const home = os.homedir();
const state = {
  win32: path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'USBAgent-Watcher'),
  darwin: path.join(home, 'Library', 'Application Support', 'USBAgent-Watcher'),
  linux: path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'USBAgent-Watcher'),
}[platform];
const target = {win32: 'windows', darwin: 'macos', linux: 'linux'}[platform] +
  '-' + (process.arch === 'x64' ? 'x86_64' : process.arch);
const supported = ['windows-x86_64', 'macos-arm64', 'linux-x86_64'];
const releasePattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const releases = path.join(state ?? home, 'releases');
const entrypoint = path.join(state ?? home, 'app', 'agent.mjs');
const backup = path.join(state ?? home, 'app', 'agent.previous.mjs');
const currentPattern = /^await import\((".*")\);\n$/;

async function checkInstalled() {
  try {
    await fs.access(path.join(state, 'device.json'));
    if (!(await fs.lstat(entrypoint)).isFile()) throw new Error('missing app');
  } catch {
    throw new Error('此主機尚未登記 USB 自動啟動。');
  }
}

function within(base, relative) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative) || relative.includes(':')) {
    throw new Error('套件路徑必須是相對路徑。');
  }
  const file = path.resolve(base, relative);
  const inside = path.relative(base, file);
  if (!inside || inside === '..' || inside.startsWith('..' + path.sep) || path.isAbsolute(inside)) {
    throw new Error('套件路徑不能超出指定目錄。');
  }
  return file;
}

async function copy(from, to, base) {
  within(base, path.relative(base, from));
  const info = await fs.lstat(from);
  if (info.isSymbolicLink() || await fs.realpath(from) !== from) {
    throw new Error('套件不可透過符號連結讀取：' + from);
  }
  if (info.isDirectory()) {
    await fs.mkdir(to, {recursive:true, mode:0o700});
    for (const name of await fs.readdir(from)) {
      if (name === '.bin' && path.basename(from) === 'node_modules') continue;
      await copy(path.join(from, name), path.join(to, name), base);
    }
  } else if (info.isFile()) {
    await fs.mkdir(path.dirname(to), {recursive:true, mode:0o700});
    await fs.copyFile(from, to);
  } else {
    throw new Error('套件含非一般檔案：' + from);
  }
}

function runtimeRelative(relative) {
  if (typeof relative !== 'string') throw new Error('缺少模型執行檔或權重設定。');
  const components = relative.split(/[\\/]/);
  if (components.shift() !== 'runtime' || components.length === 0 ||
      components.some(part => !part || part === '.' || part === '..' || part.includes(':'))) {
    throw new Error('主機模型資產必須放在 runtime 目錄內。');
  }
  return path.join(...components);
}

async function loadConfig(file) {
  const config = JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  if (!config.models?.[config.active]) throw new Error('找不到預設模型設定。');
  return config;
}

async function stage(bundle, runtimeOverride) {
  await checkInstalled();
  bundle = await fs.realpath(bundle);
  const runtime = await fs.realpath(runtimeOverride || path.join(bundle, 'runtime'));
  const config = await loadConfig(path.join(bundle, 'config.json'));
  const copied = new Set();
  const id = randomUUID();
  await fs.mkdir(releases, {recursive:true, mode:0o700});
  const directory = within(releases, id);
  await fs.mkdir(directory, {mode:0o700});
  try {
    for (const name of ['agent.mjs','config.json','tools.json','package.json','src','node_modules']) {
      await copy(path.join(bundle, name), path.join(directory, name), bundle);
    }
    for (const profile of Object.values(config.models)) {
      const engineSetting = profile.engines?.[target];
      if (!engineSetting || profile.adapter === 'local-openai') continue;
      const weights = runtimeRelative(profile.weights);
      const engine = runtimeRelative(engineSetting);
      // llama-server needs the DLLs or shared libraries beside its executable.
      const items = [weights, profile.adapter === 'llama-server' ? path.dirname(engine) : engine];
      for (const item of items) {
        if (copied.has(item)) continue;
        await copy(within(runtime, item), path.join(directory, 'runtime', item), runtime);
        copied.add(item);
      }
      if (platform !== 'win32') await fs.chmod(path.join(directory, 'runtime', engine), 0o700);
    }
    const done = {id, target};
    await fs.writeFile(path.join(directory, '.staged.json'), JSON.stringify(done), {flag:'wx', mode:0o600});
  } catch (error) {
    await fs.rm(within(releases, id), {recursive:true, force:true});
    throw error;
  }
  return {id, directory, test: path.join(directory, 'agent.mjs')};
}

async function atomicWrite(file, content) {
  const tmp = path.join(path.dirname(file), '.refresh-' + randomUUID() + '.tmp');
  await fs.writeFile(tmp, content, {flag:'wx', mode:0o600});
  try {
    await fs.rename(tmp, file);
  } finally {
    await fs.rm(tmp, {force:true});
  }
}

async function withLock(operation) {
  const file = path.join(state, 'refresh.lock');
  const lock = await fs.open(file, 'wx', 0o600).catch(error => {
    if (error.code === 'EEXIST') throw new Error('另一個主機更新正在切換。');
    throw error;
  });
  try {
    return await operation();
  } finally {
    await lock.close();
    await fs.unlink(file);
  }
}

async function activate(id) {
  if (!releasePattern.test(id)) throw new Error('請指定 stage 回傳的版本 ID。');
  return withLock(async () => {
    await checkInstalled();
    const next = within(releases, id);
    const done = JSON.parse(await fs.readFile(path.join(next, '.staged.json'), 'utf8'));
    if (done.id !== id || done.target !== target || await fs.realpath(next) !== path.join(await fs.realpath(releases), id)) {
      throw new Error('找不到適用此主機的完成版本。');
    }
    const nextAgent = path.join(next, 'agent.mjs');
    if (!(await fs.lstat(nextAgent)).isFile()) throw new Error('找不到候選程式。');
    const wrapper = 'await import(' + JSON.stringify(pathToFileURL(nextAgent).href) + ');\n';
    const previous = await fs.readFile(entrypoint);
    if (previous.toString('utf8') !== wrapper) {
      await atomicWrite(backup, previous);
      await atomicWrite(entrypoint, wrapper);
    }
    return {active: id, entrypoint};
  });
}

async function rollback() {
  return withLock(async () => {
    await checkInstalled();
    const previous = await fs.readFile(backup);
    await atomicWrite(entrypoint, previous);
    return {entrypoint, returnedToPrevious: true};
  });
}

async function status() {
  await checkInstalled();
  const content = await fs.readFile(entrypoint, 'utf8');
  const wrapper = content.match(currentPattern);
  const active = wrapper ? path.basename(path.dirname(fileURLToPath(JSON.parse(wrapper[1])))) : 'original';
  return {active, entrypoint, canRollback:await fs.stat(backup).then(() => true, () => false)};
}

try {
  if (!state || !supported.includes(target)) throw new Error('此主機不支援 USB Agent 更新。');
  const [command, argument, runtime] = process.argv.slice(2);
  let result;
  if (command === 'stage' && argument) result = await stage(path.resolve(argument), runtime && path.resolve(runtime));
  else if (command === 'activate' && argument) result = await activate(argument);
  else if (command === 'rollback') result = await rollback();
  else if (command === 'status') result = await status();
  else throw new Error('用法：refresh.mjs stage <套件目錄> [runtime 目錄] | activate <版本 ID> | status | rollback');
  console.log(JSON.stringify(result));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
