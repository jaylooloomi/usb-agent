import {lstat, opendir, realpath, statfs, unlink} from 'node:fs/promises';
import path from 'node:path';

const minimumAgeDays = 7;
const dayMs = 24 * 60 * 60 * 1000;
const scanLimit = 5000;
const temporaryExtension = /\.(?:tmp|temp)$/i;

const samePath = (left, right) => process.platform === 'win32'
  ? left.toLowerCase() === right.toLowerCase()
  : left === right;

async function availableBytes(volumeRoot) {
  const stats = await statfs(volumeRoot, {bigint:true});
  return Number(stats.bsize * stats.bavail);
}

function sameFile(left, right) {
  return left.dev === right.dev && left.ino === right.ino && left.size === right.size
    && left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs;
}

export async function cleanTemporaryDirectory(directory, {signal, now=Date.now(), volumeRoot=path.parse(directory).root} = {}) {
  signal?.throwIfAborted();
  const root = path.resolve(directory);
  const initial = await lstat(root);
  if (!initial.isDirectory() || !samePath(root, await realpath(root)) || !samePath(volumeRoot, path.parse(root).root)) {
    throw new Error('暫存資料夾的實際位置不符合指定磁碟。');
  }

  const beforeBytes = await availableBytes(volumeRoot);
  const cutoff = now - minimumAgeDays * dayMs;
  const skipped = {outOfScope:0, recent:0, changed:0, unavailable:0};
  let scannedFiles = 0;
  let removedFiles = 0;
  let removedFileBytes = 0;
  let scanLimitReached = false;
  for await (const entry of await opendir(root)) {
    if (signal?.aborted) break;
    if (scannedFiles === scanLimit) {
      scanLimitReached = true;
      break;
    }
    scannedFiles++;
    if (!entry.isFile() || !temporaryExtension.test(entry.name)) {
      skipped.outOfScope++;
      continue;
    }

    const file = path.join(root, entry.name);
    try {
      const observed = await lstat(file);
      if (!observed.isFile() || observed.nlink !== 1 || !samePath(file, await realpath(file))) {
        skipped.outOfScope++;
        continue;
      }
      if (observed.mtimeMs > cutoff) {
        skipped.recent++;
        continue;
      }
      const parent = await lstat(root);
      const current = await lstat(file);
      if (!parent.isDirectory() || initial.dev !== parent.dev || initial.ino !== parent.ino
          || !current.isFile() || current.nlink !== 1 || !sameFile(observed, current)) {
        skipped.changed++;
        continue;
      }
      if (signal?.aborted) break;
      await unlink(file);
      removedFiles++;
      removedFileBytes += current.size;
    } catch {
      skipped.unavailable++;
    }
  }

  const afterBytes = await availableBytes(volumeRoot).catch(() => null);
  const skippedFiles = Object.values(skipped).reduce((total, count) => total + count, 0);
  return {beforeBytes,afterBytes,freedBytes:afterBytes === null ? null : afterBytes - beforeBytes,
    removedFiles,removedFileBytes,skippedFiles,skipped,scannedFiles,scanLimitReached,
    cutoffDays:minimumAgeDays,cancelled:signal?.aborted ?? false};
}

export async function cleanWindowsTemporaryFiles({drive, signal}) {
  if (process.platform !== 'win32') throw new Error('暫存清理目前支援 Windows。');
  if (typeof drive !== 'string' || !/^[a-z]:?$/i.test(drive)) throw new Error('請指定磁碟代號，例如 C 槽。');
  const systemRoot = process.env.SystemRoot ?? '';
  const profile = process.env.USERPROFILE ?? '';
  const localAppData = process.env.LOCALAPPDATA ?? '';
  const volumeRoot = path.parse(systemRoot).root;
  if (!/^[a-z]:\\$/i.test(volumeRoot) || drive[0].toUpperCase() !== volumeRoot[0].toUpperCase()) {
    throw new Error('這項清理只支援 Windows 系統槽的使用者暫存資料夾。');
  }
  if (!path.isAbsolute(profile) || !path.isAbsolute(localAppData)
      || !samePath(path.resolve(localAppData), path.join(profile, 'AppData', 'Local'))) {
    throw new Error('無法核對目前使用者的 Windows 暫存資料夾。');
  }
  const result = await cleanTemporaryDirectory(path.join(localAppData, 'Temp'), {signal,volumeRoot});
  return {drive:volumeRoot.slice(0,2), ...result};
}
