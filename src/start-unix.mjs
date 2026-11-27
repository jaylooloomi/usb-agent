import { chmod, copyFile, cp, readFile, rm, rmdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { profileForPlatform } from './model.mjs';

const [stage, platform, workspace] = process.argv.slice(2);
if (!path.isAbsolute(stage ?? '') || !/^usbagent\.[a-z0-9]+$/i.test(path.basename(stage))) {
  throw new Error('Invalid temporary launcher directory');
}
const base = fileURLToPath(new URL('../', import.meta.url));
const llamaStage = path.join(stage,'llama');
try {
  const config = JSON.parse((await readFile(path.join(base, 'config.json'), 'utf8')).replace(/^\uFEFF/, ''));
  const model = profileForPlatform(config,platform);
  const engine = model?.adapter === 'local-openai' ? undefined : model?.engines?.[platform];
  const env = { ...process.env };
  if (engine) {
    const source = path.resolve(base,engine);
    const copy = model.adapter === 'llama-server' ? path.join(llamaStage,path.basename(source)) : path.join(stage,'engine');
    if (model.adapter === 'llama-server') await cp(path.dirname(source),llamaStage,{recursive:true,dereference:true});
    else await copyFile(source,copy);
    await chmod(copy, 0o700);
    env.USBAgentEngine = copy;
  }

  // The foreground agent receives terminal SIGINT directly; targeted SIGTERM is forwarded.
  process.on('SIGINT', () => {});
  const agent = spawn(process.execPath, [path.join(base, 'agent.mjs'), workspace], {
    env,
    stdio: 'inherit',
  });
  const forward = () => agent.kill('SIGTERM');
  process.on('SIGTERM',forward);
  process.exitCode = await new Promise(resolve => {
    agent.once('error', error => {console.error(error.message);resolve(1);});
    agent.once('exit', code => resolve(code ?? 1));
  });
  process.off('SIGTERM',forward);
} finally {
  await rm(llamaStage,{recursive:true,force:true});
  await rm(path.join(stage,'node'),{force:true});
  await rm(path.join(stage,'engine'),{force:true});
  await rmdir(stage);
}
