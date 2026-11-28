import {readFile} from 'node:fs/promises';
import path from 'node:path';

const release = /^releases[\\/][0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const threadOption = /^(?:--threads(?:-batch)?|-t|-tb)(?:=|$)/u;
const validCount = value => Number.isInteger(value) && value >= 1 && value <= 64;

export async function withHostModelTuning({
  home, profile, modelKey, target, localAppData = process.env.LOCALAPPDATA,
}) {
  if (target !== 'windows-x86_64' || !localAppData || modelKey !== 'qwen35'
      || profile?.adapter !== 'llama-server' || profile.model !== 'Qwen3.5-4B') {
    return profile;
  }
  const state = path.join(localAppData,'USBAgent-Watcher');
  const installed = path.relative(state,home);
  if (installed !== 'app' && !release.test(installed)) return profile;
  try {
    const text = await readFile(path.join(state,'model-tuning.json'),'utf8');
    const {model,threads,threadsBatch} = JSON.parse(text.replace(/^\uFEFF/,''));
    if (model !== modelKey || !validCount(threads) || !validCount(threadsBatch)) return profile;
    const base = profile.args ?? [];
    const args = [];
    for (let i=0; i<base.length; i++) {
      if (!threadOption.test(base[i])) args.push(base[i]);
      else if (!base[i].includes('=')) i++;
    }
    return {...profile,args:[...args,'--threads',String(threads),'--threads-batch',String(threadsBatch)]};
  } catch {
    return profile;
  }
}
