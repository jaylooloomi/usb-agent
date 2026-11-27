import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { createWorkTools } from '../src/work-tools.mjs';
import { createSiteDirectory, resolveWebTarget } from '../src/sites.mjs';

let directory, file, tools, server;
let allow = true;
const sheet = '測試 Sheet';
const filename = '年度 報表.xlsx';
const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const otherPart = '<fixture>Leave untouched</fixture>';

async function run(command) {
  return tools.run(tools.parseCommand(command), { input: command });
}

before(async () => {
  directory = await realpath(await mkdtemp(path.join(tmpdir(), 'usb-agent-tools-')));
  file = path.join(directory, filename);
  tools = createWorkTools({
    inside: async relative => {
      if (relative !== filename) throw new Error('File outside fixture');
      return realpath(file);
    },
    confirm: async () => allow,
    headless: true,
    browserExecutable: process.env.USBAgentTestBrowser
  });
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook xmlns="' + ns + '" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="' + sheet + '" sheetId="1" r:id="rId7"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet7.xml"/><Relationship Id="s" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>');
  zip.file('xl/sharedStrings.xml', '<sst xmlns="' + ns + '"><si><r><t>繁中</t></r><r><t>資料</t></r></si></sst>');
  zip.file('xl/worksheets/sheet7.xml', '<worksheet xmlns="' + ns + '"><dimension ref="A1:B2"/><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" s="5"><v>10</v></c></row><row r="2"><c r="A2"><f>B1+1</f><v>11</v></c></row></sheetData><mergeCells count="1"><mergeCell ref="A3:B3"/></mergeCells></worksheet>');
  zip.file('xl/extra.xml', otherPart);
  await writeFile(file, await zip.generateAsync({ type: 'nodebuffer' }));
});

after(async () => {
  await tools?.close();
  server?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
});

test('Excel lists sheets and edits a single typed cell, preserving styles and formulas', async () => {
  assert.deepEqual(await run('/excel sheets "' + filename + '"'), { sheets: [sheet] });
  const args = '"' + filename + '" "' + sheet + '" ';
  assert.deepEqual((await run('/excel read ' + args + 'A1:B2')).rows,
    [['繁中資料', 10], [{ formula: 'B1+1', cached: 11 }, null]]);

  allow = false;
  assert.deepEqual(await run('/excel write ' + args + 'B1 42'), { cancelled: true });
  assert.deepEqual((await run('/excel read ' + args + 'B1')).rows, [[10]]);
  allow = true;
  await run('/excel write ' + args + 'B1 42');
  await run('/excel write ' + args + 'B4 " =中文 "');
  await assert.rejects(run('/excel write ' + args + 'B3 false'), /合併/);
  assert.deepEqual((await run('/excel read ' + args + 'A1:B4')).rows, [
    ['繁中資料', 42], [{ formula: 'B1+1', cached: 11 }, null], [null, null], [null, ' =中文 ']
  ]);
  const zip = await JSZip.loadAsync(await readFile(file));
  assert.equal(await zip.file('xl/extra.xml').async('string'), otherPart);
  assert.match(await zip.file('xl/worksheets/sheet7.xml').async('string'), /r="B1" s="5"/);
  assert.match(await zip.file('xl/workbook.xml').async('string'), /fullCalcOnLoad="1"/);
});

test('Chrome opens the requested site, reads text, fills input, clicks, and closes', async () => {
  server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end('<!doctype html><title>離線瀏覽器測試</title><input id="name"><button id="submit" onclick="document.getElementById(\'result\').textContent=document.getElementById(\'name\').value">送出</button><div id="result">等待</div>');
  });
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  await assert.rejects(tools.run({ name: 'browser_open', arguments: { url } }, { input: '開瀏覽器' }), /完整網址/);
  assert.equal((await tools.run({ name: 'browser_open', arguments: { url } }, { input: '開啟網址' + url })).title, '離線瀏覽器測試');
  assert.match((await run('/browser read')).text, /等待/);
  await run('/browser fill #name "端到端測試"');
  await run('/browser click #submit');
  assert.match((await run('/browser read')).text, /端到端測試/);
  await run('/browser close');
  await assert.rejects(run('/browser read'), /先用/);
});

test('website names and explicit addresses resolve without letting the model invent a destination', () => {
  const directory = createSiteDirectory({ '專案首頁': 'https://www.example.com/help' });
  const resolve = (url, input) => resolveWebTarget(url, input, directory);
  assert.equal(resolve('YouTube', '幫我開啟youtube'), 'https://www.youtube.com/');
  assert.equal(resolve('https://www.youtube.com', '想去油管看看'), 'https://www.youtube.com/');
  assert.equal(resolve('https://youtube.com', '想去油管看看'), 'https://www.youtube.com/');
  assert.equal(resolve('YouTube', '幫我開 youtube.com'), 'https://www.youtube.com/');
  assert.equal(resolve('專案首頁', '開啟專案首頁'), 'https://www.example.com/help');
  assert.equal(resolve('example.net', '請打開example.net。'), 'https://example.net/');
  assert.equal(resolve('https://example.net', '請打開example.net。'), 'https://example.net/');
  assert.equal(resolve('https://test.example/x', '打開「https://test.example/x」'), 'https://test.example/x');
  assert.throws(() => resolve('https://www.youtube.com/watch?v=guessed', '幫我開啟youtube'), /完整網址/);
  assert.throws(() => resolve('https://guess.example', '幫我開啟youtube'), /完整網址/);
  assert.throws(() => resolve('youtube', '幫我開啟myyoutube.example'), /完整網址/);
  assert.throws(() => resolve('youtube', '幫我開啟 https://example.net/youtube'), /完整網址/);
  assert.throws(() => resolve('file:///C:/Windows', '請開啟 file:///C:/Windows'), /完整網址/);
});

test('network_info is a parameter-free local read and Windows returns the real ipconfig report', async () => {
  const result = await run('/network');
  assert.ok(result.interfaces.some(item => item.addresses.some(address => address.family === 'IPv4')));
  if (process.platform === 'win32') assert.match(result.ipconfig, /\bWindows\b/);
  await assert.rejects(tools.run({ name: 'network_info', arguments: { command: 'ipconfig /release' } }), /工具參數無效/);
});
