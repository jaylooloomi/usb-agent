import assert from 'node:assert/strict';
import {access, link, mkdir, mkdtemp, rm, symlink, utimes, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {cleanTemporaryDirectory, cleanWindowsTemporaryFiles} from '../src/storage-cleanup.mjs';

test('cleanup removes eligible old temp files and preserves everything outside its scope', async t => {
  const fixture = await mkdtemp(path.join(os.tmpdir(), 'USBAgent-CleanupTest-'));
  t.after(() => rm(fixture, {recursive:true,force:true}));
  const temp = path.join(fixture, 'Temp');
  const elsewhere = path.join(fixture, 'elsewhere');
  const nested = path.join(temp, 'subfolder');
  await mkdir(temp);
  await mkdir(elsewhere);
  await mkdir(nested);

  const now = Date.now();
  const oldTime = new Date(now - 8 * 24 * 60 * 60 * 1000);
  const contents = 'fixture content';
  const create = async (directory, name, age) => {
    const file = path.join(directory, name);
    await writeFile(file, contents);
    if (age) await utimes(file, age, age);
    return file;
  };
  const oldFile = await create(temp, 'eligible.TMP', oldTime);
  const recentFile = await create(temp, 'recent.temp');
  const otherType = await create(temp, 'important.txt', oldTime);
  const outsideFile = await create(elsewhere, 'outside.tmp', oldTime);
  const nestedFile = await create(nested, 'nested.tmp', oldTime);
  const alias = path.join(temp, 'outside-folder.tmp');
  const hardLink = path.join(temp, 'outside-link.tmp');
  await symlink(elsewhere, alias, process.platform === 'win32' ? 'junction' : 'dir');
  await link(outsideFile, hardLink);

  const result = await cleanTemporaryDirectory(temp, {now});
  assert.equal(result.removedFiles, 1);
  assert.equal(result.removedFileBytes, Buffer.byteLength(contents));
  assert.equal(result.scannedFiles, 6);
  assert.equal(result.skippedFiles, 5);
  assert.deepEqual(result.skipped, {outOfScope:4,recent:1,changed:0,unavailable:0});
  assert.equal(result.freedBytes, result.afterBytes - result.beforeBytes);
  await assert.rejects(access(oldFile), {code:'ENOENT'});
  for (const file of [recentFile,otherType,outsideFile,nestedFile,alias,hardLink]) await access(file);

  await assert.rejects(cleanTemporaryDirectory(alias, {now}), /暫存資料夾的實際位置/);
  await assert.rejects(cleanTemporaryDirectory(temp, {signal:AbortSignal.abort()}), {name:'AbortError'});
  assert.equal((await cleanTemporaryDirectory(temp, {now})).removedFiles, 0);
});

test('the Windows entry point refuses an invalid or non-system drive before cleaning', {skip:process.platform !== 'win32'}, async () => {
  await assert.rejects(cleanWindowsTemporaryFiles({drive:'C:\\Temp'}), /磁碟代號/);
  const systemDrive = (process.env.SystemRoot ?? '').slice(0,1).toUpperCase();
  await assert.rejects(cleanWindowsTemporaryFiles({drive:systemDrive === 'D' ? 'C:' : 'D:'}), /Windows 系統槽/);
});
