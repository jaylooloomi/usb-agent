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
import {createDrafts} from '../src/drafts.mjs';

const watcher = fileURLToPath(new URL('./watch.mjs', import.meta.url));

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

test('Windows registration and terminal start use the host snapshot', {skip: process.platform !== 'win32'}, async t => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "usb-agent-install-test O'Brien-"));
  const volume = path.join(temporary, 'volume');
  const subst = path.join(process.env.SystemRoot, 'System32', 'subst.exe');
  const existing = await execute(subst, []);
  const drive = ['Z:', 'Y:', 'X:', 'W:'].find(letter => !existing.includes(letter) && !process.env[letter]);
  await fs.mkdir(volume);
  const directory = path.join(volume, 'USBAgent');
  const mountedDirectory = path.join(drive, '\\', 'USBAgent');
  const environment = {
    ...process.env,
    APPDATA: path.join(temporary, 'roaming'),
    LOCALAPPDATA: path.join(temporary, 'local'),
  };
  const local = path.join(environment.LOCALAPPDATA, 'USBAgent-Watcher');
  const installer = path.join(directory, 'watch', 'watch.mjs');
  let mounted = false;
  t.after(async () => {
    await execute(process.execPath, [installer, 'disable'], {env: environment});
    if (mounted) await execute(subst, [drive, '/D']);
    for (let attempt = 0; attempt < 25; attempt++) {
      if (!await fs.stat(path.join(local, 'watch.pid')).then(() => true, () => false)) break;
      await delay(200);
    }
    await fs.rm(temporary, {recursive: true, force: true, maxRetries: 2});
  });
  await fs.mkdir(path.join(directory, 'watch'), {recursive: true});
  await fs.mkdir(path.join(directory, 'runtime'));
  await fs.copyFile(watcher, path.join(directory, 'watch', 'watch.mjs'));
  await fs.writeFile(path.join(directory, 'config.json'), '{}');
  await fs.writeFile(path.join(directory, 'tools.json'), '[]');
  const proof = path.join(temporary, 'terminal-proof.txt');
  await fs.writeFile(path.join(directory, 'agent.mjs'),
    'import {writeFileSync} from "node:fs";\nwriteFileSync(' + JSON.stringify(proof) +
    ', JSON.stringify([process.env.USBAgentDataDirectory, process.env.USBAgentDataId]));\n');
  await execute(process.execPath, [installer, 'enable', directory], {env: environment});
  const startup = path.join(environment.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'USB Agent Watcher.lnk');
  assert.ok((await fs.stat(startup)).size > 0);

  await fs.writeFile(path.join(directory, 'agent.mjs'), 'throw new Error("Changed USB code must never run");\n');
  await execute(subst, [drive, volume]);
  mounted = true;
  const node = path.join(local, 'launcher', 'node.exe');
  const script = path.join(local, 'app', 'watch', 'watch.mjs');
  for (let attempt = 0; attempt < 30; attempt++) {
    if (await fs.stat(proof).then(() => true, () => false)) break;
    await delay(200);
  }
  const id = (await fs.readFile(path.join(directory, '.usb-agent-id'), 'utf8')).trimEnd();
  assert.deepEqual(JSON.parse(await fs.readFile(proof, 'utf8')), [mountedDirectory, id]);
  await execute(node, [script, 'disable'], {env: environment});
  await assert.rejects(fs.stat(startup), {code: 'ENOENT'});
  await assert.rejects(fs.stat(path.join(local, 'device.json')), {code: 'ENOENT'});
});
