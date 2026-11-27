import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const exec = promisify(execFile);
const script = fileURLToPath(new URL('./refresh.mjs', import.meta.url));
const windows = process.platform === 'win32';
const platform = windows ? 'windows' : 'linux';
const target = platform + '-x86_64';

test('host refresh stages assets then switches only future launches and can roll back', {
  skip: !['win32', 'linux'].includes(process.platform) || process.arch !== 'x64',
}, async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'usb-agent-refresh-'));
  t.after(() => fs.rm(temp, {recursive:true, force:true, maxRetries:3}));
  const dir = path.join(temp, 'data home');
  const env = {...process.env, LOCALAPPDATA:dir, XDG_DATA_HOME:dir};
  const state = path.join(dir, 'USBAgent-Watcher');
  const entry = path.join(state, 'app', 'agent.mjs');
  const registered = path.join(state, 'device.json');
  const bundle = path.join(temp, 'usb');
  const runtime = path.join(temp, 'runtime override');
  const engineDir = path.join(runtime, target, 'llama');

  for (const directory of [path.dirname(entry), path.join(bundle, 'src'),
    path.join(bundle, 'node_modules'), path.join(runtime, 'models'), engineDir]) {
    await fs.mkdir(directory, {recursive:true});
  }
  await fs.writeFile(entry, 'console.log("original");\n');
  await fs.writeFile(registered, '{"id":"old registration"}\n');
  await fs.writeFile(path.join(bundle, 'agent.mjs'), 'console.log("new " + process.argv[2]);\n');
  await fs.writeFile(path.join(bundle, 'tools.json'), '[]');
  await fs.writeFile(path.join(bundle, 'package.json'), '{"type":"module"}');
  const engine = windows ? 'llama-server.exe' : 'llama-server';
  await fs.writeFile(path.join(bundle, 'config.json'), JSON.stringify({
    active:'qwen', models:{qwen:{adapter:'llama-server', weights:'runtime/models/model.gguf',
      engines:{[target]:`runtime/${target}/llama/${engine}`}}},
  }));
  await fs.writeFile(path.join(runtime, 'models', 'model.gguf'), 'weights');
  await fs.writeFile(path.join(engineDir, engine), 'engine');
  await fs.writeFile(path.join(engineDir, 'library'), 'engine dependency');
  const refresh = async (...args) => JSON.parse((await exec(process.execPath, [script, ...args], {env})).stdout);
  const launch = async (file = entry) => (await exec(process.execPath, [file, 'args'])).stdout.trim();

  const staged = await refresh('stage', bundle, runtime);
  assert.equal(await launch(), 'original');
  assert.equal(await launch(staged.test), 'new args');
  assert.equal(await fs.readFile(path.join(staged.directory, 'runtime', 'models', 'model.gguf'), 'utf8'), 'weights');
  assert.equal(await fs.readFile(path.join(staged.directory, 'runtime', target, 'llama', 'library'), 'utf8'), 'engine dependency');
  assert.equal((await refresh('status')).active, 'original');
  assert.equal((await refresh('activate', staged.id)).active, staged.id);
  assert.equal((await refresh('status')).active, staged.id);
  assert.equal(await launch(), 'new args');
  await refresh('activate', staged.id);
  await refresh('rollback');
  assert.equal(await launch(), 'original');
  assert.equal(await fs.readFile(registered, 'utf8'), '{"id":"old registration"}\n');
});
