import * as fs from 'node:fs/promises';
import {watch as watchFiles} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {execFile, spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {makeVolumeMonitor, subscribeWindowsVolumes} from './windows-volumes.mjs';

const exec = promisify(execFile);
const script = fileURLToPath(import.meta.url);
const source = path.resolve(path.dirname(script), '..');
const home = os.homedir();
const label = 'org.usbagent.watcher';
const marker = '.usb-agent-id';
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\n$/;
const platform = process.platform;
const nodeName = platform === 'win32' ? 'node.exe' : 'node';
const state = {
  win32: path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'USBAgent-Watcher'),
  darwin: path.join(home, 'Library', 'Application Support', 'USBAgent-Watcher'),
  linux: path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'USBAgent-Watcher'),
}[platform];
const startup = {
  win32: path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'USB Agent Watcher.lnk'),
  darwin: path.join(home, 'Library', 'LaunchAgents', label + '.plist'),
  linux: path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'autostart', label + '.desktop'),
}[platform];
const launcher = path.join(state ?? home, 'launcher', nodeName);
const installedScript = path.join(state ?? home, 'app', 'watch', 'watch.mjs');
const registration = path.join(state ?? home, 'device.json');
const logFile = path.join(state ?? home, 'watch.log');
const lockFile = path.join(state ?? home, 'watch.pid');

async function log(message) {
  await fs.appendFile(logFile, new Date().toISOString() + ' ' + message + '\n', {mode: 0o600});
}

function psQuote(value) { return "'" + value.replaceAll("'", "''") + "'"; }
function shQuote(value) { return "'" + value.replaceAll("'", "'\\''") + "'"; }
function xml(value) {
  return value.replace(/[&<>]/g, character => ({'&': '&amp;', '<': '&lt;', '>': '&gt;'})[character]);
}
function desktopQuote(value) {
  if (/[\x00-\x1f]/.test(value)) throw new Error('桌面啟動路徑不可含控制字元。');
  return '"' + value.replaceAll('\\', '\\\\\\\\').replace(/["`$]/g, '\\\\$&').replaceAll('%', '%%') + '"';
}

const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
function psArguments(code) {
  return ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', Buffer.from(code, 'utf16le').toString('base64')];
}

async function listDirectories(parent) {
  try {
    const entries = await fs.readdir(parent, {withFileTypes: true});
    return entries.filter(entry => entry.isDirectory() && !entry.isSymbolicLink()).map(entry => path.join(parent, entry.name));
  } catch { return []; }
}

async function mountRoots() {
  if (platform === 'darwin') return listDirectories('/Volumes');
  const user = os.userInfo().username;
  const locations = ['/media', '/mnt', path.join('/media', user), path.join('/run/media', user)];
  return (await Promise.all(locations.map(listDirectories))).flat();
}

async function readMarker(directory) {
  const stat = await fs.lstat(path.join(directory, marker));
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== 37) return null;
  const id = await fs.readFile(path.join(directory, marker), 'utf8');
  return idPattern.test(id) ? id : null;
}

export async function findDevice(roots, id) {
  const matches = await Promise.all([...new Set(roots)].map(async root => {
    const directory = path.join(root, 'USBAgent');
    try {
      // USB content only establishes presence. Runtime, config and scripts stay on the host.
      if (path.relative(await fs.realpath(root), await fs.realpath(directory)) !== 'USBAgent') return null;
      return await readMarker(directory) === id ? directory : null;
    } catch { return null; }
  }));
  return matches.filter(Boolean);
}

export function makeMonitor(launch) {
  let present = false;
  return async matches => {
    if (matches.length === 0) present = false;
    if (matches.length !== 1 || present) return false;
    await launch(matches[0]);
    present = true;
    return true;
  };
}

async function terminalCommand(node, agent, directory, usbId) {
  if (platform === 'win32') {
    const code = '$ErrorActionPreference = "Stop"; Start-Process -FilePath ' + psQuote(node) +
      ' -WorkingDirectory ' + psQuote(home) + ' -ArgumentList ' + psQuote('"' + agent + '"') + ' | Out-Null';
    return exec(powershell, psArguments(code), {
      cwd: state, windowsHide: true, timeout: 15000,
      env: {...process.env, USBAgentDataDirectory: directory, USBAgentDataId: usbId},
    });
  }
  if (platform === 'darwin') {
    const file = path.join(state, 'terminal-' + randomUUID() + '.command');
    const body = '#!/bin/sh\n/bin/rm -f -- ' + shQuote(file) + '\ncd ' + shQuote(home) +
      '\nexport USBAgentDataDirectory=' + shQuote(directory) +
      '\nexport USBAgentDataId=' + shQuote(usbId) +
      '\nexec ' + shQuote(node) + ' ' + shQuote(agent) + '\n';
    await fs.writeFile(file, body, {mode: 0o700, flag: 'wx'});
    try {
      return await exec('/usr/bin/open', ['-a', 'Terminal', file], {cwd: state, timeout: 15000});
    } catch (error) {
      await fs.unlink(file);
      throw error;
    }
  }

  const terminals = [
    ['x-terminal-emulator', '-e'], ['gnome-terminal', '--'], ['konsole', '-e'],
    ['xfce4-terminal', '-x'], ['kitty'], ['xterm', '-e'],
  ];
  for (const [command, ...options] of terminals) {
    try {
      await launchDetached(command, [
        ...options, '/usr/bin/env', 'USBAgentDataDirectory=' + directory, 'USBAgentDataId=' + usbId, node, agent,
      ], home);
      return;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  throw new Error('找不到可用的 Linux 桌面終端。');
}

function launchDetached(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {cwd, detached: true, stdio: 'ignore', windowsHide: true});
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

async function localCopy(from, to) {
  const info = await fs.lstat(from);
  if (info.isSymbolicLink()) throw new Error('安裝來源含符號連結：' + from);
  if (info.isDirectory()) {
    await fs.mkdir(to, {recursive: true, mode: 0o700});
    for (const name of await fs.readdir(from)) {
      if (name === '.bin' && path.basename(from) === 'node_modules') continue;
      await localCopy(path.join(from, name), path.join(to, name));
    }
  } else if (info.isFile()) {
    await fs.copyFile(from, to);
  } else {
    throw new Error('安裝來源含非一般檔案：' + from);
  }
}

async function configureStartup() {
  await fs.mkdir(path.dirname(startup), {recursive: true});
  if (platform === 'win32') {
    const args = psArguments('& ' + psQuote(launcher) + ' ' + psQuote(installedScript) + ' run').join(' ');
    const code = '$ErrorActionPreference = "Stop"; $lnk = (New-Object -ComObject WScript.Shell).CreateShortcut(' +
      psQuote(startup) + '); $lnk.TargetPath = ' + psQuote(powershell) + '; $lnk.Arguments = ' +
      psQuote(args) + '; $lnk.WorkingDirectory = ' + psQuote(state) + '; $lnk.WindowStyle = 7; $lnk.Save()';
    await exec(powershell, psArguments(code), {windowsHide: true, timeout: 15000});
  } else if (platform === 'darwin') {
    const plist = '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" ' +
      '"http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>' +
      '<key>Label</key><string>' + label + '</string><key>RunAtLoad</key><true/>' +
      '<key>ProgramArguments</key><array>' +
      [launcher, installedScript, 'run'].map(value => '<string>' + xml(value) + '</string>').join('') +
      '</array></dict></plist>\n';
    await fs.writeFile(startup, plist, {mode: 0o600});
  } else {
    const command = [launcher, installedScript, 'run'].map(desktopQuote).join(' ');
    await fs.writeFile(startup,
      '[Desktop Entry]\nType=Application\nName=USB Agent Watcher\nExec=' + command + '\nTerminal=false\n',
      {mode: 0o600});
  }
}

async function enable(directory, startNow) {
  if (path.basename(directory) !== 'USBAgent' || !(await fs.stat(directory)).isDirectory()) {
    throw new Error('請指定 USB 底下的 USBAgent 目錄。');
  }
  if (path.resolve(source) === path.join(state, 'app')) throw new Error('請從 USB 套件執行 enable。');
  let id;
  try {
    id = await readMarker(directory);
    if (!id) throw new Error('USB 已有格式不符的識別檔。');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    id = randomUUID() + '\n';
    await fs.writeFile(path.join(directory, marker), id, {flag: 'wx', mode: 0o600});
  }
  await fs.mkdir(state, {recursive: true, mode: 0o700});
  const reg = await fs.open(registration, 'wx', 0o600).catch(error => {
    if (error.code === 'EEXIST') throw new Error('已啟用。要重新登記請先執行 disable。');
    throw error;
  });
  try {
    const snapshot = path.join(state, 'app-' + randomUUID());
    await fs.mkdir(snapshot, {mode: 0o700});
    await fs.mkdir(path.dirname(launcher), {recursive: true, mode: 0o700});
    await fs.copyFile(process.execPath, launcher);
    await fs.chmod(launcher, 0o700);
    for (const name of ['agent.mjs', 'config.json', 'tools.json', 'runtime', 'watch']) {
      await localCopy(path.join(source, name), path.join(snapshot, name));
    }
    for (const name of ['package.json', 'node_modules', 'src']) {
      const from = path.join(source, name);
      if (await fs.stat(from).then(() => true, () => false)) await localCopy(from, path.join(snapshot, name));
    }
    // On exFAT, copying to the host must restore execute permissions for Unix model engines.
    if (platform !== 'win32') {
      for (const file of [path.join(snapshot, 'runtime', 'macos-arm64', 'cactus'),
        path.join(snapshot, 'runtime', 'linux-x86_64', 'cactus')]) {
        await fs.chmod(file, 0o700).catch(error => { if (error.code !== 'ENOENT') throw error; });
      }
    }
    const app = path.join(state, 'app');
    if (await fs.stat(app).then(() => true, () => false)) {
      await fs.rename(app, path.join(state, 'app-previous-' + randomUUID()));
    }
    await fs.rename(snapshot, app);
    await configureStartup();
    await reg.writeFile(JSON.stringify({id}, null, 2));
  } catch (error) {
    await reg.close();
    await fs.unlink(registration);
    throw error;
  }
  await reg.close();
  if (startNow) {
    if (platform === 'win32') {
      const code = '$ErrorActionPreference = "Stop"; Start-Process -FilePath ' +
        psQuote(startup) + ' -WindowStyle Hidden';
      await exec(powershell, psArguments(code), {cwd: state, windowsHide: true, timeout: 15000});
    } else if (platform === 'darwin') {
      await exec('/bin/launchctl', ['bootstrap', 'gui/' + process.getuid(), startup]);
    } else {
      await launchDetached(launcher, [installedScript, 'run'], state);
    }
  }
  console.log('USB 自動啟動已登記：' + directory);
  console.log('登入啟動設定：' + startup);
  console.log('執行紀錄：' + logFile);
}

async function disable() {
  await fs.unlink(startup).catch(error => { if (error.code !== 'ENOENT') throw error; });
  await fs.unlink(registration).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (platform === 'darwin') {
    await exec('/bin/launchctl', ['bootout', 'gui/' + process.getuid() + '/' + label]).catch(() => {});
  }
  console.log('已取消登入啟動，監聽程式將結束。');
}

async function runWindows(id, launch, once) {
  const controller = new AbortController();
  const {signal} = controller;
  async function stillRegistered() {
    const contents = await fs.readFile(registration, 'utf8').catch(() => '');
    if (!contents || JSON.parse(contents).id !== id) controller.abort();
    return !signal.aborted;
  }
  const control = watchFiles(state, {signal}, (_, filename) => {
    if (filename === null || filename === path.basename(registration)) {
      void stillRegistered().catch(() => controller.abort());
    }
  });
  const stop = () => controller.abort();
  try {
    if (!await stillRegistered()) return;
    const monitor = makeVolumeMonitor({
      find: roots => findDevice(roots, id),
      launch: async directory => {
        if (!once && await stillRegistered()) await launch(directory);
      },
      signal,
      onError: error => log('啟動失敗：' + error.message),
    });
    control.once('error', stop);
    await subscribeWindowsVolumes({
      powershell, args:psArguments, signal, monitor,
      onReady:async () => {
        if (once) {
          console.log('Windows 掛載通知可用。');
          controller.abort();
        } else {
          await log('Windows 掛載監聽已就緒');
        }
      },
    });
  } finally {
    controller.abort();
    control.close();
  }
}

async function run(once) {
  const {id} = JSON.parse(await fs.readFile(registration, 'utf8'));
  if (typeof id !== 'string' || !idPattern.test(id)) throw new Error('USB 登記設定無效。');
  if (script !== installedScript || path.resolve(process.execPath) !== launcher) {
    throw new Error('只能從已安裝的主機副本啟動監聽程式。');
  }
  // Logon and a manual startup can overlap. A PID keeps a single watcher per user.
  let lock;
  try {
    lock = await fs.open(lockFile, 'wx', 0o600);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const pid = Number.parseInt(await fs.readFile(lockFile, 'utf8'), 10);
    if (!Number.isSafeInteger(pid) || pid < 1) return;
    try { process.kill(pid, 0); return; } catch (signalError) { if (signalError.code !== 'ESRCH') return; }
    await fs.unlink(lockFile);
    lock = await fs.open(lockFile, 'wx', 0o600);
  }
  try {
    await lock.writeFile(String(process.pid));
    const launch = async directory => {
      await terminalCommand(launcher, path.join(state, 'app', 'agent.mjs'), directory, id.trimEnd());
      await log('已啟動 ' + directory);
    };
    if (platform === 'win32') {
      try {
        await runWindows(id, launch, once);
      } catch (error) {
        await log('Windows 掛載監聽失敗：' + error.message);
        throw error;
      }
      return;
    }
    const monitor = makeMonitor(launch);
    do {
      try {
        if (JSON.parse(await fs.readFile(registration, 'utf8')).id !== id) return;
        const launched = await monitor(await findDevice(await mountRoots(), id));
        if (once) console.log(launched ? '已啟動終端。' : '找不到唯一符合登記的 USB。');
      } catch (error) {
        if (error.code === 'ENOENT' && !(await fs.stat(registration).then(() => true, () => false))) return;
        await log('啟動失敗：' + error.message);
        if (once) throw error;
      }
      if (!once) await delay(2000);
    } while (!once);
  } finally {
    await lock.close();
    await fs.unlink(lockFile);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === script) {
  try {
    if (!state || !startup) throw new Error('不支援此平台。');
    const command = process.argv[2];
    if (command === 'enable') await enable(path.resolve(process.argv[3] || source), !process.argv.includes('--next-login'));
    else if (command === 'disable') await disable();
    else if (command === 'run') await run(process.argv.includes('--once'));
    else if (command === 'status') {
      const enabled = await fs.stat(registration).then(() => true, () => false);
      console.log(enabled ? '已登記自動啟動。' : '尚未登記自動啟動。');
      console.log(logFile);
    } else {
      throw new Error('可用命令：enable [USB 的 USBAgent 目錄]、status、disable');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
