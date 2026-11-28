import assert from 'node:assert/strict';
import test from 'node:test';
import { createStorageTools } from '../src/storage-tools.mjs';
import { createWorkTools } from '../src/work-tools.mjs';

const source = 'C:\\Work\\large file.zip';
const destinationDirectory = 'D:\\Archives';
const moveCall = { name: 'storage_move_file', arguments: { source, destinationDirectory } };
const cleanCall = { name: 'storage_clean_temp', arguments: { drive: 'C:' } };
const spaceCall = { name: 'storage_space', arguments: { drive: '' } };

test('storage only passes requests with a directly specified mutation to the executor', async () => {
  const performed = [];
  const tools = createStorageTools({
    clean: async ({drive}) => performed.push(['clean', drive]),
    move: async ({source, destinationDirectory}) => performed.push(['move', source, destinationDirectory]),
    space: async ({drives}) => performed.push(['space', drives]),
  });
  const rejects = [
    ['清理 C 槽暫存是什麼意思', cleanCall],
    ['能不能清理 C 槽暫存', cleanCall],
    ['先查空間，先別清理 C 槽暫存', cleanCall],
    ['這是舉例：清理 C 槽暫存', cleanCall],
    ['清理 D 槽暫存', cleanCall],
    ['清理 C:\\Work 暫存', cleanCall],
    ['清掉 C 槽的瀏覽器暫存', cleanCall],
    ['只想問怎麼把檔案搬到 D 槽', moveCall],
    [`幫我把 "${source}" 搬到 "${destinationDirectory}-old"`, moveCall],
    [`幫我把 "${source}" 搬到 "${destinationDirectory}\\old"`, moveCall],
    [`先別搬 "${source}" 到 "${destinationDirectory}"`, moveCall],
    ['先別查兩個槽的空間', spaceCall],
  ];
  for (const [input, call] of rejects) {
    await assert.rejects(tools.run(call, {input}), /未執行|未查詢/, input);
  }
  assert.deepEqual(performed, []);

  await tools.run(spaceCall, {input: '先別清，我想看兩槽的空間'});
  await tools.run(cleanCall, {input: '麻煩清理 C 槽的暫存'});
  await tools.run(cleanCall, {input: '幫我清 C 槽暫存'});
  await tools.run(moveCall, {input: `幫我把 "${source}" 搬到 "${destinationDirectory}"`});
  const command = `/storage move "${source}" "${destinationDirectory}"`;
  assert.deepEqual(tools.parseCommand(command), moveCall);
  await tools.run(tools.parseCommand(command), {input: command});
  assert.deepEqual(performed, [
    ['space', ['C', 'D']], ['clean', 'C'], ['clean', 'C'],
    ['move', source, destinationDirectory], ['move', source, destinationDirectory],
  ]);
});

test('Windows CLI exposes storage and runs the normal read-only D drive entry point', async () => {
  const work = createWorkTools({});
  try {
    if (process.platform !== 'win32') {
      assert.equal(work.names.has('storage_space'), false);
      assert.throws(() => work.parseCommand('/storage space'), /Windows/);
      return;
    }
    const command = '/storage space D:';
    assert.ok(work.definitions.some(({function: fn}) => fn.name === 'storage_space'));
    const result = await work.run(work.parseCommand(command), {input: command});
    assert.equal(result.drives[0].drive, 'D:');
    assert.ok(result.drives[0].unavailable || result.drives[0].totalBytes >= result.drives[0].freeBytes);
  } finally {
    await work.close();
  }
});
