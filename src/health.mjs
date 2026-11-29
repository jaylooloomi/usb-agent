import {execFile} from 'node:child_process';
import {cpus, freemem, totalmem} from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {promisify} from 'node:util';
import {driveSpace} from './storage-organize.mjs';

const execute = promisify(execFile);
const sampleMilliseconds = 2000;
const graphicsCommand = [
  "$ErrorActionPreference = 'Stop'",
  '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
  'Import-Module (Join-Path $PSHOME \'Modules\\CimCmdlets\\CimCmdlets.psd1\')',
  '$names = @(Get-CimInstance -ClassName Win32_VideoController -Property Name | ForEach-Object { $_.Name })',
  'ConvertTo-Json -InputObject $names -Compress',
].join('\n');

function displayName(value) {
  return value.replace(/[\x00-\x1f\x7f]/gu, ' ').trim();
}

function cpuTotals(processors) {
  let total = 0;
  let idle = 0;
  for (const {times} of processors) {
    total += times.user + times.nice + times.sys + times.idle + times.irq;
    idle += times.idle;
  }
  return {total, idle};
}

async function sampleCpu(signal) {
  const starting = cpus();
  const before = cpuTotals(starting);
  await delay(sampleMilliseconds, undefined, {signal});
  const ending = cpus();
  const after = cpuTotals(ending);
  const time = after.total - before.total;
  const idle = after.idle - before.idle;
  const usagePercent = starting.length === ending.length && time > 0 && idle >= 0 && idle <= time
    ? (1 - idle / time) * 100 : null;
  return {
    models: [...new Set(ending.map(({model}) => displayName(model)).filter(Boolean))],
    logicalProcessors: ending.length,
    usagePercent,
    sampleSeconds: sampleMilliseconds / 1000,
  };
}

async function readGraphics(signal) {
  const executable = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try {
    const {stdout} = await execute(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', graphicsCommand], {
      encoding: 'utf8', timeout: 3000, maxBuffer: 16_384, windowsHide: true, signal,
    });
    const names = JSON.parse(stdout.replace(/^\uFEFF/u, ''));
    if (!Array.isArray(names)) return [];
    return [...new Set(names.filter(name => typeof name === 'string').map(displayName).filter(Boolean))];
  } catch {
    signal?.throwIfAborted();
    return [];
  }
}

export async function collectHealth({signal} = {}) {
  if (process.platform !== 'win32') throw new Error('電腦健檢目前支援 Windows。');
  signal?.throwIfAborted();
  const [cpu, {drives}, graphics] = await Promise.all([sampleCpu(signal), driveSpace(), readGraphics(signal)]);
  signal?.throwIfAborted();
  return {
    checkedAt: new Date().toISOString(), cpu, memory: {totalBytes: totalmem(), availableBytes: freemem()}, drives, graphics,
  };
}

const gib = 2 ** 30;
const capacity = bytes => `${(bytes / gib).toFixed(1)} GiB`;
const percent = ratio => `${(ratio * 100).toFixed(1)}%`;

export function formatHealth({checkedAt, cpu, memory, drives, graphics}) {
  const date = new Intl.DateTimeFormat('zh-TW', {dateStyle: 'short', timeStyle: 'medium'}).format(new Date(checkedAt));
  const memoryRatio = memory.totalBytes > 0 ? memory.availableBytes / memory.totalBytes : null;
  const diskRows = drives.map(drive => !drive.unavailable && drive.totalBytes > 0
    ? `${drive.drive} 可用 ${capacity(drive.freeBytes)} / ${capacity(drive.totalBytes)}（${percent(drive.freeBytes / drive.totalBytes)}）`
    : `${drive.drive} 目前無法取得容量`);
  const findings = [];
  if (cpu.usagePercent >= 85) findings.push('CPU 取樣平均達 85% 以上。若持續卡頓，可開工作管理員按 CPU 用量排序。');
  if (memoryRatio !== null && memoryRatio <= 0.1) findings.push('可用記憶體剩 10% 以下。可在工作管理員查看占用最多記憶體的程式。');
  for (const drive of drives) {
    if (!drive.unavailable && drive.totalBytes > 0 && (drive.freeBytes < 10 * gib || drive.freeBytes / drive.totalBytes < 0.1)) {
      findings.push(`${drive.drive} 可用空間低於 10 GiB 或容量的 10%。可先指定資料夾盤點大檔。`);
    }
  }
  return [
    `量測時間 ${date}`,
    `CPU ${cpu.models.join('、') || '型號未取得'}${cpu.logicalProcessors ? `（${cpu.logicalProcessors} 個邏輯處理器）` : ''}`,
    `CPU 約 ${cpu.sampleSeconds} 秒平均使用率 ${cpu.usagePercent === null ? '未取得' : percent(cpu.usagePercent / 100)}`,
    `記憶體 ${memoryRatio === null ? '未取得' : `可用 ${capacity(memory.availableBytes)} / ${capacity(memory.totalBytes)}（${percent(memoryRatio)}）`}`,
    `顯示卡 ${graphics.join('、') || '目前未取得'}`,
    ...diskRows,
    '',
    '觀察與建議',
    ...(findings.length ? findings.map(item => `- ${item}`) : ['- 已取得的數值未觸發資源使用或空間提醒。']),
    '- 這是當下的取樣，持續卡頓時可在問題發生期間再測一次。',
  ].join('\n');
}
