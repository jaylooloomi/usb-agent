import {lstat, mkdir, readdir, readFile, realpath, writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';

export function createDrafts(home, deviceId = process.env.USBAgentDataId) {
  const draftName = id => {
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) throw new Error('請提供草稿 ID。');
    return id + '.json';
  };
  async function getDraftDirectory(create = false) {
    if (deviceId) {
      const marker = path.join(home, '.usb-agent-id');
      const valid = await (async () => {
        const stat = await lstat(marker);
        return stat.isFile() && stat.size === 37 && await readFile(marker, 'utf8') === deviceId + '\n';
      })().catch(() => false);
      if (!valid) throw new Error('找不到原本登記的 USB。請重新插入後開啟 USB Agent。');
    }

    const base = await realpath(home);
    const dir = path.join(base, 'drafts');
    if (create) await mkdir(dir, {recursive:true});
    const info = await lstat(dir).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (info && (!info.isDirectory() || await realpath(dir) !== dir)) throw new Error('草稿目錄必須位於套件內。');
    return dir;
  }
  return {
    async save({directory, prompt, write}) {
      const id = randomUUID();
      const dir = await getDraftDirectory(true);
      await writeFile(path.join(dir, draftName(id)), JSON.stringify({directory,prompt,write,created:new Date().toISOString()},null,2), {flag:'wx'});
      return id;
    },
    async list() {
      const dir = await getDraftDirectory();
      const names = await readdir(dir).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      return names.filter(name => /^[\da-f-]{36}\.json$/i.test(name)).map(name => name.slice(0,-5)).sort();
    },
    async load(id) {
      const file = path.join(await getDraftDirectory(), draftName(id));
      if (!(await lstat(file)).isFile()) throw new Error('草稿必須是一般檔案。');
      const {directory,prompt,write} = JSON.parse(await readFile(file,'utf8'));
      if (typeof directory !== 'string' || !path.isAbsolute(directory) || typeof prompt !== 'string' || !prompt.trim()) {
        throw new Error('草稿內容無效。');
      }
      return {directory,prompt,write:write !== false};
    },
  };
}
