import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {withHostModelTuning} from '../src/host-model-tuning.mjs';

test('a stable host setting only affects the installed Qwen Windows profile',async () => {
  const localAppData=await mkdtemp(path.join(tmpdir(),'usb-host-tuning-'));
  const state=path.join(localAppData,'USBAgent-Watcher');
  const setting=path.join(state,'model-tuning.json');
  const options={
    home:path.join(state,'releases','d25108d8-a39b-4047-84f1-d2d11b0edc55'),
    localAppData,target:'windows-x86_64',modelKey:'qwen35',
    profile:{adapter:'llama-server',model:'Qwen3.5-4B',args:['--n-gpu-layers','0','-t','8','--threads-batch=8','--offline']},
  };
  try {
    await mkdir(state);
    const save = value => writeFile(setting,JSON.stringify(value),'utf8');
    await save({model:'qwen35',threads:8,threadsBatch:28});
    assert.deepEqual((await withHostModelTuning(options)).args,
      ['--n-gpu-layers','0','--offline','--threads','8','--threads-batch','28']);
    assert.equal(await withHostModelTuning({...options,home:path.join(localAppData,'portable')}),options.profile);
    assert.equal(await withHostModelTuning({...options,target:'linux-x86_64'}),options.profile);
    assert.equal(await withHostModelTuning({...options,modelKey:'smol'}),options.profile);
    await save({model:'qwen35',threads:8,threadsBatch:240});
    assert.equal(await withHostModelTuning(options),options.profile);
    await writeFile(setting,'{');
    assert.equal(await withHostModelTuning(options),options.profile);
  } finally {await rm(localAppData,{recursive:true,force:true});}
});
