import assert from 'node:assert/strict';
import test from 'node:test';
import {collectHealth, formatHealth} from '../src/health.mjs';

const gib = 2 ** 30;
const fixtures = {
  checkedAt: '2026-11-28T12:00:00.000Z',
  cpu: {models: ['測試 CPU'], logicalProcessors: 8, usagePercent: 92.5, sampleSeconds: 2},
  memory: {totalBytes: 20 * gib, availableBytes: gib},
  drives: [
    {drive: 'C:', totalBytes: 100 * gib, freeBytes: 5 * gib},
    {drive: 'D:', unavailable: true, reason: 'ENOENT'},
  ],
  graphics: ['測試顯示卡'],
};

test('health report ties each advisory to measurements and reports unavailable volumes', () => {
  const report = formatHealth(fixtures);
  assert.match(report, /測試 CPU（8 個邏輯處理器）/u);
  assert.match(report, /CPU 約 2 秒平均使用率 92\.5%/u);
  assert.match(report, /C: 可用 5\.0 GiB \/ 100\.0 GiB（5\.0%）/u);
  assert.match(report, /D: 目前無法取得容量/u);
  assert.match(report, /CPU 取樣平均達 85% 以上/u);
  assert.match(report, /可用記憶體剩 10% 以下/u);
  assert.match(report, /C: 可用空間低於 10 GiB 或容量的 10%/u);
  assert.doesNotMatch(report, /D: 可用空間低於/u);
});

test('unavailable observations never become zero use or a warning', () => {
  const report = formatHealth({
    ...fixtures,
    cpu: {...fixtures.cpu, usagePercent: null},
    memory: {totalBytes: 0, availableBytes: 0},
    drives: [{drive: 'C:', totalBytes: 200 * gib, freeBytes: 50 * gib}],
    graphics: [],
  });
  assert.match(report, /平均使用率 未取得/u);
  assert.match(report, /記憶體 未取得/u);
  assert.match(report, /顯示卡 目前未取得/u);
  assert.match(report, /已取得的數值未觸發資源使用或空間提醒/u);
  assert.doesNotMatch(report, /CPU 取樣平均達|可用記憶體剩/u);
});

test('Windows health collector stops before sampling an already-cancelled request', {skip: process.platform !== 'win32'}, async () => {
  const cancellation = new Error('測試取消');
  await assert.rejects(collectHealth({signal: AbortSignal.abort(cancellation)}), error => error === cancellation);
});
