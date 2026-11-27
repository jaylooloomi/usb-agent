import assert from 'node:assert/strict';
import path from 'node:path';
import { realpath } from 'node:fs/promises';
import { createWorkTools } from '../src/work-tools.mjs';

const file = process.env.USBAgentExcelFixture;
const name = path.basename(file);
const work = createWorkTools({
  inside: relative => {
    assert.equal(relative, name);
    return realpath(file);
  },
  confirm: async () => true
});
const run = command => work.run(work.parseCommand(command), { input: command });

try {
  if (process.argv[2] === 'disk') {
    assert.deepEqual((await run('/excel read "' + name + '" Input A1:B1')).rows,
      [[41, { formula: 'A1+1', cached: 42 }]]);
    await run('/excel write "' + name + '" Input A1 50');
  } else {
    assert.deepEqual((await run('/excel-live sheets "' + name + '"')).sheets, ['Input']);
    assert.deepEqual((await run('/excel-live read "' + name + '" Input A1:B1')).rows, [[50, 51]]);
    const edited = await run('/excel-live write "' + name + '" Input A1 123');
    assert.equal(edited.previous, 50);
    assert.equal(edited.value, 123);
    assert.equal(edited.saved, false);
    assert.deepEqual((await run('/excel-live read "' + name + '" Input A1:B1')).rows, [[123, 124]]);
    assert.deepEqual((await run('/excel read "' + name + '" Input A1')).rows, [[50]]);
  }
} finally {
  await work.close();
}
