import {constants} from 'node:fs';
import {copyFile, lstat, realpath, unlink} from 'node:fs/promises';
import path from 'node:path';

export async function moveFile({from, destination, root, inside, confirm}) {
  const source = await inside(from);
  if (typeof destination !== 'string' || !destination || path.isAbsolute(destination)) {
    throw new Error('目的地必須是工作目錄內的相對路徑。');
  }
  if (await realpath(path.resolve(root, from)) !== source || (await lstat(path.resolve(root,from))).isSymbolicLink()) {
    throw new Error('請指定一般檔案。');
  }
  const directory = await inside(path.dirname(destination));
  const name = path.basename(destination);
  if (!name || name === '.' || name === '..' || (process.platform === 'win32' && /[:*?"<>|]/.test(name))) {
    throw new Error('目的檔名無效。');
  }
  const target = path.join(directory,name);
  const status = await lstat(source);
  if (!status.isFile()) throw new Error('只能搬移一般檔案。');
  if (!await confirm(`搬移 ${path.relative(root,source)} 到 ${path.relative(root,target)}？`)) return '已取消。';
  if (await inside(from) !== source || await inside(path.dirname(destination)) !== directory) {
    throw new Error('路徑已變更，請重試。');
  }
  await copyFile(source,target,constants.COPYFILE_EXCL);
  const current = await lstat(source);
  if (current.ino !== status.ino || current.size !== status.size || current.mtimeMs !== status.mtimeMs) {
    throw new Error('來源檔案在搬移時變更。來源保留，請檢查目的地副本。');
  }
  try { await unlink(source); }
  catch { throw new Error('已建立目的地副本，但來源檔案無法移除。'); }
  return '已搬移。';
}
