import {constants, createReadStream} from 'node:fs';
import {copyFile, lstat, opendir, realpath, statfs, unlink} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {win32 as path} from 'node:path';

const storageDrives = ['C', 'D'];
const maximumEntries = 10_000;
const systemDirectoryNames = ['Windows', 'Program Files', 'Program Files (x86)', 'ProgramData',
  'System Volume Information', '$Recycle.Bin', 'Recovery', 'PerfLogs'];
const systemRootFiles = ['bootmgr', 'bootnxt', 'pagefile.sys', 'hiberfil.sys', 'swapfile.sys',
  'DumpStack.log', 'DumpStack.log.tmp'];
const systemDirectoryVariables = ['SystemRoot', 'windir', 'ProgramFiles', 'ProgramFiles(x86)',
  'ProgramW6432', 'ProgramData', 'LOCALAPPDATA', 'APPDATA'];
const reservedName = /^(?:CON|NUL|PRN|AUX|CONIN\$|CONOUT\$|CLOCK\$|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/iu;
const inaccessible = new Set(['EACCES', 'EPERM', 'ENOENT', 'ENOTDIR', 'EBUSY', 'STORAGE_PATH_ALIAS']);

function requireWindows() {
  if (process.platform !== 'win32') throw new Error('這項磁碟整理工具目前支援 Windows。');
}

function isWithin(directory, item) {
  const relative = path.relative(directory, item);
  return relative === '' || (relative !== '..' && !relative.startsWith('..\\') && !path.isAbsolute(relative));
}

function isSystemPath(item) {
  const driveRoot = path.parse(item).root;
  return systemDirectoryNames.some(name => isWithin(path.join(driveRoot, name), item)) ||
    systemRootFiles.some(name => samePath(path.join(driveRoot, name), item)) ||
    systemDirectoryVariables.some(name => {
      const directory = process.env[name];
      return Boolean(directory && path.isAbsolute(directory) && isWithin(directory, item));
    });
}

function storagePath(value, {allowRoot = false} = {}) {
  if (typeof value !== 'string' || !/^[cd]:[\\/]/i.test(value)) {
    throw new Error('請指定 C 槽或 D 槽的完整路徑。');
  }
  const input = value.replaceAll('/', '\\');
  const parts = input.slice(3).replace(/\\$/, '').split('\\');
  if ((parts.length === 1 && parts[0] === '') ? !allowRoot : parts.some(part =>
    !part || /[<>:"|?*\x00-\x1f]|[. ]$/.test(part) || reservedName.test(part))) {
    throw new Error('路徑包含無效名稱，或指定了整個磁碟。');
  }
  let normalized = input[0].toUpperCase() + path.normalize(input).slice(1);
  if (normalized.length > 3 && normalized.endsWith('\\')) normalized = normalized.slice(0, -1);
  if (isSystemPath(normalized)) throw new Error('磁碟整理工具無法處理系統或應用程式資料。');
  return normalized;
}

function samePath(left, right) {
  return path.relative(left, right) === '';
}

async function normalPath(item) {
  const details = await lstat(item, {bigint:true});
  if (details.isSymbolicLink() || !samePath(item, await realpath(item))) {
    throw Object.assign(new Error('磁碟整理工具不會跟隨連結、接合點或路徑別名。'), {code:'STORAGE_PATH_ALIAS'});
  }
  return details;
}

async function readDrive(drive) {
  const label = drive + ':';
  try {
    const info = await statfs(label + '\\', {bigint:true});
    const total = info.blocks * info.bsize;
    const available = info.bavail * info.bsize;
    const used = total - info.bfree * info.bsize;
    return {drive:label, totalBytes:Number(total), usedBytes:Number(used), freeBytes:Number(available)};
  } catch (error) {
    return {drive:label, unavailable:true, reason:error.code ?? '無法讀取磁碟空間'};
  }
}

export async function driveSpace({drives = storageDrives} = {}) {
  requireWindows();
  if (!Array.isArray(drives) || !drives.length || drives.length > storageDrives.length || drives.some(drive =>
    typeof drive !== 'string' || !/^[cd]:?$/i.test(drive))) throw new Error('請指定 C 槽或 D 槽。');
  return {drives:await Promise.all([...new Set(drives.map(drive => drive[0].toUpperCase()))].map(readDrive))};
}

function highest(items, item, limit) {
  if (items.length === limit && item.bytes <= items.at(-1).bytes) return;
  items.push(item);
  items.sort((left, right) => right.bytes - left.bytes);
  if (items.length > limit) items.pop();
}

export async function listLargeFiles({directory, limit = 20, signal} = {}) {
  requireWindows();
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('請指定 1 到 100 筆結果。');
  const root = storagePath(directory, {allowRoot:true});
  if (!(await normalPath(root)).isDirectory()) throw new Error('請指定要盤點的資料夾。');

  const pending = [{directory:root, group:null}];
  const files = [];
  const folderTotals = new Map();
  let scanned = 0;
  let skipped = 0;
  let truncated = false;
  while (pending.length && !truncated) {
    const folder = pending.pop();
    signal?.throwIfAborted();
    try {
      if (folder.directory !== root && !(await normalPath(folder.directory)).isDirectory()) {
        skipped++;
        continue;
      }
      for await (const entry of await opendir(folder.directory)) {
        signal?.throwIfAborted();
        if (scanned >= maximumEntries) {
          truncated = true;
          break;
        }
        scanned++;
        const location = path.join(folder.directory, entry.name);
        if (entry.isSymbolicLink() || isSystemPath(location)) {
          skipped++;
          continue;
        }
        if (entry.isDirectory()) {
          pending.push({directory:location, group:folder.group ?? location});
          continue;
        }
        try {
          const details = await lstat(location);
          if (!details.isFile()) {
            skipped++;
            continue;
          }
          const bytes = details.size;
          highest(files, {path:location, bytes, modifiedAt:details.mtime.toISOString()}, limit);
          if (folder.group) folderTotals.set(folder.group, (folderTotals.get(folder.group) ?? 0) + bytes);
        } catch (error) {
          if (!inaccessible.has(error.code)) throw error;
          skipped++;
        }
      }
    } catch (error) {
      if (folder.directory === root || !inaccessible.has(error.code)) throw error;
      skipped++;
    }
  }
  const folders = [...folderTotals].map(([directory, bytes]) => ({path:directory, bytes}))
    .sort((left, right) => right.bytes - left.bytes).slice(0, limit);
  return {directory:root, files, folders, scanned, skipped, truncated};
}

function sameFile(original, current) {
  return sameIdentity(original, current) && original.size === current.size &&
    original.mtimeNs === current.mtimeNs && original.ctimeNs === current.ctimeNs;
}

function sameIdentity(original, current) {
  return original.dev === current.dev && original.ino === current.ino && original.birthtimeNs === current.birthtimeNs;
}

async function digest(filename, signal) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filename, {signal})) hash.update(chunk);
  return hash.digest('hex');
}

export async function moveStorageFile({source, destinationDirectory, signal} = {}) {
  requireWindows();
  signal?.throwIfAborted();
  const original = storagePath(source);
  const folder = storagePath(destinationDirectory);
  const destination = path.join(folder, path.basename(original));
  const originalDetails = await normalPath(original);
  const folderDetails = await normalPath(folder);
  if (!originalDetails.isFile() || originalDetails.nlink !== 1n || !folderDetails.isDirectory()) {
    throw new Error('只能搬移沒有硬連結的一般檔案到已存在的資料夾。');
  }
  if (samePath(original, destination)) throw new Error('檔案已經在指定的資料夾。');

  const sourceDrive = original[0];
  const targetDrive = folder[0];
  const {drives:before} = await driveSpace({drives:[...new Set([sourceDrive, targetDrive])]});
  const bytes = Number(originalDetails.size);
  const sameVolume = originalDetails.dev === folderDetails.dev;
  const space = before.find(item => item.drive === targetDrive + ':');
  if (space.unavailable || space.freeBytes < bytes) throw new Error('無法驗證目的槽空間，或剩餘空間不足。');

  signal?.throwIfAborted();
  if (!sameFile(originalDetails, await normalPath(original)) || !sameIdentity(folderDetails, await normalPath(folder))) {
    throw new Error('來源檔案或目的資料夾已變更。');
  }
  try {
    await copyFile(original, destination, constants.COPYFILE_EXCL);
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('目的地已有同名檔案，來源及目的地均保留。');
    throw error;
  }

  // A copy may be useful if a later check fails. Preserve both paths and report the reason.
  let reason;
  try {
    const copied = await normalPath(destination);
    const [originalHash, copiedHash] = await Promise.all([digest(original, signal), digest(destination, signal)]);
    signal?.throwIfAborted();
    if (!copied.isFile() || copied.size !== originalDetails.size || originalHash !== copiedHash ||
      !sameFile(copied, await normalPath(destination)) || !sameIdentity(folderDetails, await normalPath(folder)) ||
      !sameFile(originalDetails, await normalPath(original))) throw new Error('複製內容或檔案狀態校驗失敗');
    await unlink(original);
  } catch (error) {
    reason = (error.code === 'ABORT_ERR' || signal?.aborted) ? '已取消' : (error.code ?? error.message);
  }

  const {drives:after} = await driveSpace({drives:[...new Set([sourceDrive, targetDrive])]});
  const sourceBefore = before.find(item => item.drive === sourceDrive + ':');
  const sourceAfter = after.find(item => item.drive === sourceDrive + ':');
  const sourceFreeDelta = sameVolume || sourceBefore.unavailable || sourceAfter.unavailable ? null :
    sourceAfter.freeBytes - sourceBefore.freeBytes;
  return {source:original, destination, bytes, moved:!reason, sameVolume, before, after, sourceFreeDelta,
    ...(reason ? {reason:reason + '，來源檔案保留。目的地已建立副本，請檢查內容。'} : {})};
}
