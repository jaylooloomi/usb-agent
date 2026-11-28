import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {findDevice, makeMonitor} from './watch.mjs';
import {makeVolumeMonitor} from './windows-volumes.mjs';
import {createDrafts} from '../src/drafts.mjs';

const watcher = fileURLToPath(new URL('./watch.mjs', import.meta.url));
const windowsVolumes = fileURLToPath(new URL('./windows-volumes.mjs', import.meta.url));

async function until(predicate, timeout = 10000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await delay(50);
  }
  throw new Error('Timed out waiting for test condition');
}

function execute(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {windowsHide: true, timeout: 20000, ...options});
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    child.on('error', reject);
    child.on('close', status => status === 0 ? resolve(output) : reject(new Error(output || 'Exit ' + status)));
  });
}

test('only a unique registered USB launches, once until removal', async t => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'usb-agent-probe-'));
  t.after(() => fs.rm(temporary, {recursive: true, force: true}));
  const first = path.join(temporary, 'registered');
  const second = path.join(temporary, 'other');
  const id = randomUUID() + '\n';
  for (const root of [first, second]) await fs.mkdir(path.join(root, 'USBAgent'), {recursive: true});
  await fs.writeFile(path.join(first, 'USBAgent', '.usb-agent-id'), id);
  await fs.writeFile(path.join(second, 'USBAgent', '.usb-agent-id'), randomUUID() + '\n');
  const scan = () => findDevice([first, second], id);
  const launches = [];
  const monitor = makeMonitor(directory => launches.push(directory));
  assert.equal(await monitor(await scan()), true);
  assert.equal(await monitor(await scan()), false);
  await fs.writeFile(path.join(second, 'USBAgent', '.usb-agent-id'), id);
  assert.equal(await monitor(await scan()), false);
  await fs.unlink(path.join(first, 'USBAgent', '.usb-agent-id'));
  await fs.unlink(path.join(second, 'USBAgent', '.usb-agent-id'));
  assert.equal(await monitor(await scan()), false);
  await fs.writeFile(path.join(first, 'USBAgent', '.usb-agent-id'), id);
  assert.equal(await monitor(await scan()), true);
  assert.deepEqual(launches, Array(2).fill(path.join(first, 'USBAgent')));
});

test('an open terminal will not write drafts to a USB that inherited the drive letter', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'usb-agent-drafts-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const marker = path.join(directory, '.usb-agent-id');
  const registered = randomUUID();
  const drafts = createDrafts(directory, registered);
  const task = {directory, prompt: '修登入測試', write: true};
  await fs.writeFile(marker, registered + '\n');
  const id = await drafts.save(task);
  assert.deepEqual(await drafts.load(id), task);
  await fs.writeFile(marker, randomUUID() + '\n');
  for (const operation of [() => drafts.save(task), () => drafts.list(), () => drafts.load(id)]) {
    await assert.rejects(operation, /找不到原本登記的 USB/);
  }
  assert.deepEqual(await fs.readdir(path.join(directory, 'drafts')), [id + '.json']);
});

test('Windows accepts an arrival during baseline but deduplicates later arrivals', async () => {
  const launches = [];
  let finishBaseline;
  const baseline = new Promise(resolve => { finishBaseline = resolve; });
  const monitor = makeVolumeMonitor({
    find: async roots => roots.length > 1 ? baseline : roots.filter(root => root === 'E:\\').map(root => root + 'USBAgent'),
    launch: directory => launches.push(directory),
    onError: error => { throw error; },
    signal: new AbortController().signal,
    retry:[0],
  });
  // An OS notification arrives while the already-mounted inventory is still being read.
  const initializing = monitor.initialize(['E:', 'F:']);
  monitor.event('arrive', 'e:');
  finishBaseline(['E:\\USBAgent']);
  await initializing;
  await until(() => launches.length === 1);
  monitor.event('arrive', 'E:');
  monitor.event('arrive', 'e:');
  assert.deepEqual(launches, ['E:\\USBAgent']);
  monitor.event('remove', 'E:');
  monitor.event('arrive', 'E:');
  await until(() => launches.length === 2);
  assert.deepEqual(launches, ['E:\\USBAgent', 'E:\\USBAgent']);
});

test('Windows CIM volume notifications open one console after each actual remount', {skip: process.platform !== 'win32'}, async t => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "usb-agent-install-test O'Brien-"));
  const volume = path.join(temporary, 'volume');
  const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const ps = (code, env = process.env) => execute(powershell, [
    '-NoProfile', '-NonInteractive', '-EncodedCommand',
    Buffer.from("$ErrorActionPreference = 'Stop'\n$ProgressPreference = 'SilentlyContinue'\n" + code, 'utf16le').toString('base64'),
  ], {env});
  await fs.mkdir(volume);
  const directory = path.join(volume, 'USBAgent');
  const diskTree = path.join(temporary,'disk');
  const diskDirectory = path.join(diskTree, 'USBAgent');
  const iso = path.join(temporary,'event-fixture.iso');
  const environment = {
    ...process.env,
    APPDATA: path.join(temporary, 'roaming'),
    LOCALAPPDATA: path.join(temporary, 'local'),
    USBAgentFixtureTree: diskTree,
    USBAgentFixtureIso: iso,
  };
  const local = path.join(environment.LOCALAPPDATA, 'USBAgent-Watcher');
  const installer = path.join(directory, 'watch', 'watch.mjs');
  let mounted = false;
  let installed = false;
  const mount = async () => {
    const result = await ps(`
$started = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$disk = Mount-DiskImage -ImagePath $env:USBAgentFixtureIso -StorageType ISO -PassThru
$volume = $disk | Get-Volume
('{0} {1}' -f $volume.DriveLetter, $started)
`, environment);
    mounted = true;
    const parsed = /^([A-Z]) (\d+)$/.exec(result.trim());
    assert.ok(parsed, result);
    return {directory:parsed[1] + ':\\USBAgent', started:Number(parsed[2])};
  };
  const unmount = async () => {
    await ps('Dismount-DiskImage -ImagePath $env:USBAgentFixtureIso | Out-Null', environment);
    mounted = false;
  };
  t.after(async () => {
    try {
      if (installed) {
        await execute(process.execPath, [installer, 'disable'], {env: environment});
        await until(async () => !await fs.stat(path.join(local,'watch.pid')).then(() => true, () => false));
      }
    } finally {
      if (mounted) await unmount();
      await fs.rm(temporary, {recursive: true, force: true, maxRetries: 2});
    }
  });
  await fs.mkdir(path.join(directory, 'watch'), {recursive: true});
  await fs.mkdir(path.join(directory, 'runtime'));
  await fs.mkdir(diskDirectory, {recursive: true});
  await fs.copyFile(watcher, path.join(directory, 'watch', 'watch.mjs'));
  await fs.copyFile(windowsVolumes, path.join(directory, 'watch', 'windows-volumes.mjs'));
  await fs.writeFile(path.join(directory, 'config.json'), '{}');
  await fs.writeFile(path.join(directory, 'tools.json'), '[]');
  const id = randomUUID();
  await fs.writeFile(path.join(directory, '.usb-agent-id'), id + '\n');
  await fs.writeFile(path.join(diskDirectory, '.usb-agent-id'), id + '\n');
  await fs.writeFile(path.join(diskDirectory, 'agent.mjs'), 'throw new Error("Never execute the USB payload");\n');
  const proof = path.join(temporary, 'terminal-proof.jsonl');
  await fs.writeFile(path.join(directory, 'agent.mjs'),
    'import {appendFileSync} from "node:fs";\nappendFileSync(' + JSON.stringify(proof) +
    ', JSON.stringify([process.env.USBAgentDataDirectory, process.env.USBAgentDataId, !!process.stdin.isTTY, !!process.stdout.isTTY, Date.now()]) + "\\n");\n');
  await ps(String.raw`
Add-Type -TypeDefinition @'
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
public static class USBAgentFixtureImage {
  public static void Save(object stream, string destination) {
    IStream source = (IStream)stream;
    byte[] buffer = new byte[65536];
    System.IntPtr count = Marshal.AllocHGlobal(4);
    try {
      using (FileStream file = File.Create(destination)) {
        for (;;) {
          source.Read(buffer, buffer.Length, count);
          int size = Marshal.ReadInt32(count);
          if (size == 0) break;
          file.Write(buffer, 0, size);
        }
      }
    } finally { Marshal.FreeHGlobal(count); }
  }
}
'@
$image = New-Object -ComObject IMAPI2FS.MsftFileSystemImage
$image.FileSystemsToCreate = 3
$image.Root.AddTree($env:USBAgentFixtureTree, $false)
$result = $image.CreateResultImage()
[USBAgentFixtureImage]::Save($result.ImageStream, $env:USBAgentFixtureIso)
`, environment);
  const initialDrive = await mount();
  assert.equal(await fs.readFile(path.join(initialDrive.directory,'.usb-agent-id'),'utf8'), id + '\n');
  await execute(process.execPath, [installer, 'enable', directory], {env: environment});
  installed = true;
  const startup = path.join(environment.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'USB Agent Watcher.lnk');
  assert.ok((await fs.stat(startup)).size > 0);
  const logs = () => fs.readFile(path.join(local,'watch.log'),'utf8').catch(() => '');
  const terminals = async () => (await fs.readFile(proof,'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(JSON.parse);
  await until(async () => (await logs()).includes('Windows 掛載監聽已就緒'));
  assert.deepEqual(await terminals(), [], 'Baseline of a connected volume did not start a terminal');
  await unmount();
  const first = await mount();
  await until(async () => (await terminals()).length === 1);
  await delay(750);
  assert.deepEqual((await terminals()).map(row => row.slice(0,4)), [[first.directory, id, true, true]]);
  await unmount();
  const second = await mount();
  await until(async () => (await terminals()).length === 2);
  await delay(750);
  const opened = await terminals();
  assert.deepEqual(opened.map(row => row.slice(0,4)), [[first.directory, id, true, true], [second.directory, id, true, true]]);
  assert.equal((await logs()).match(/已啟動/g)?.length, 2);
  t.diagnostic('Mount-DiskImage invocation to interactive Node startup, ms: ' +
    [opened[0][4] - first.started, opened[1][4] - second.started].join(', '));
  const node = path.join(local, 'launcher', 'node.exe');
  const script = path.join(local, 'app', 'watch', 'watch.mjs');
  await execute(node, [script, 'disable'], {env: environment});
  await assert.rejects(fs.stat(startup), {code: 'ENOENT'});
  await assert.rejects(fs.stat(path.join(local, 'device.json')), {code: 'ENOENT'});
});
