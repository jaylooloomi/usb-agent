import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {driveSpace, listLargeFiles, moveStorageFile} from '../src/storage-organize.mjs';

const windows = process.platform === 'win32';

async function fixture(context, parent) {
  const workspace = await fs.mkdtemp(path.join(parent, 'usbagent-storage-test-'));
  context.after(async () => {
    const actual = await fs.realpath(workspace);
    assert.equal(path.relative(await fs.realpath(parent), actual), path.basename(workspace));
    await fs.rm(actual, {recursive:true, force:true});
  });
  return workspace;
}

test('Windows drive space shows existing C and reports invalid drive selection', {skip:!windows}, async () => {
  const {drives} = await driveSpace({drives:['C:']});
  assert.equal(drives.length, 1);
  assert.equal(drives[0].drive, 'C:');
  assert.ok(drives[0].totalBytes > 0 && drives[0].freeBytes >= 0);
  await assert.rejects(driveSpace({drives:['\\\\test\\share']}), /請指定 C 槽或 D 槽/);
});

test('lists largest files and top-level folders without following junctions', {skip:!windows}, async context => {
  const workspace = await fixture(context, os.homedir());
  const directory = path.join(workspace, '盤點 範例');
  const folder = path.join(directory, '相片');
  const outside = path.join(workspace, 'outside');
  await fs.mkdir(folder, {recursive:true});
  await fs.mkdir(outside);
  await fs.writeFile(path.join(directory, 'small.txt'), Buffer.alloc(32));
  await fs.writeFile(path.join(folder, 'large.bin'), Buffer.alloc(4096));
  await fs.writeFile(path.join(outside, 'not-included.bin'), Buffer.alloc(8192));
  const link = path.join(directory, 'junction');
  await fs.symlink(outside, link, 'junction');

  const result = await listLargeFiles({directory,limit:1});
  assert.deepEqual(result.files.map(({path,bytes}) => [path,bytes]), [[path.join(folder, 'large.bin'),4096]]);
  assert.deepEqual(result.folders, [{path:folder,bytes:4096}]);
  assert.equal(result.skipped, 1);
  assert.equal(result.truncated, false);
  await assert.rejects(listLargeFiles({directory:link}), /連結、接合點或路徑別名/);
});

test('moves a synthetic file without overwriting and rejects links and alternate streams', {skip:!windows}, async context => {
  const workspace = await fixture(context, os.homedir());
  const targetWorkspace = /^D:\\/i.test(process.cwd()) ? await fixture(context, process.cwd()) : workspace;
  const directory = path.join(targetWorkspace, '收件 資料夾');
  const source = path.join(workspace, '測試 檔案.bin');
  const destination = path.join(directory, path.basename(source));
  const expected = Buffer.alloc(200_000, 37);
  await fs.mkdir(directory);
  await fs.writeFile(source, expected);
  await fs.writeFile(destination, 'do not overwrite');
  await assert.rejects(moveStorageFile({source,destinationDirectory:directory}), /目的地已有同名檔案/);
  assert.equal(await fs.readFile(destination,'utf8'), 'do not overwrite');
  assert.deepEqual(await fs.readFile(source), expected);
  await fs.unlink(destination);

  const junction = path.join(workspace, 'target-alias');
  await fs.symlink(directory, junction, 'junction');
  await assert.rejects(moveStorageFile({source,destinationDirectory:junction}), /連結、接合點或路徑別名/);
  await assert.rejects(moveStorageFile({source:source + ':hidden',destinationDirectory:directory}), /路徑包含無效名稱/);
  const stop = AbortSignal.abort();
  await assert.rejects(moveStorageFile({source,destinationDirectory:directory,signal:stop}), {name:'AbortError'});
  assert.deepEqual(await fs.readFile(source), expected);

  const result = await moveStorageFile({source,destinationDirectory:directory});
  assert.equal(result.moved, true, result.reason);
  assert.equal(result.sameVolume, targetWorkspace === workspace);
  assert.equal(result.bytes, expected.byteLength);
  assert.deepEqual(await fs.readFile(destination), expected);
  await assert.rejects(fs.access(source), {code:'ENOENT'});
});
