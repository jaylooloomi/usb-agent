import { execFile, spawn } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createBrowser } from './browser.mjs';
import { collectHealth } from './health.mjs';
import { createSiteDirectory, resolveWebTarget } from './sites.mjs';
import { createStorageTools } from './storage-tools.mjs';
import { searchWeb } from './web-search.mjs';
import { bounds, excelRead, excelSheets, excelWrite, validScalar } from './xlsx.mjs';

const string = { type: 'string' };
const integer = { type: 'integer' };
const boolean = { type:'boolean' };
const value = { type: ['string', 'number', 'boolean', 'null'] };
const sheetFields = { file: string, sheet: string };
const readFields = { ...sheetFields, range: string };
const writeFields = { ...sheetFields, cell: string, value };
const writeLiteral = 'Write a literal JSON scalar (number, boolean, quoted text or null) to one Excel cell.';
const specifications = [
  ['excel_sheets', 'List sheets in a workspace .xlsx workbook. 列出 Excel 工作表。', { file: string }],
  ['excel_read', 'Read a range of cells in a named sheet of a workspace .xlsx workbook. 讀取 Excel 儲存格。', readFields],
  ['excel_write', writeLiteral + ' 寫入工作區內的 Excel 儲存格。', writeFields],
  ['excel_live_sheets', 'List sheets in a specified workbook already open in the Windows Excel app. 列出已開啟的 Excel 工作表。', { file: string }],
  ['excel_live_read', 'Read a range in a specified workbook already open in the Windows Excel app. 讀取已開啟的 Excel 儲存格。', readFields],
  ['excel_live_write', writeLiteral + ' 修改 Windows Excel 視窗內已開啟的工作簿。', writeFields],
  ['browser_open', 'Open a website. Use the exact HTTP(S) URL or site name the user gave, such as YouTube or 油管. 開啟使用者指定的網站或網址。', { url: string }],
  ['browser_read', 'Read the visible text of the page already open in the dedicated browser. 讀取目前網頁。', {}],
  ['news_headlines', '取得台灣 Yahoo 奇摩即時新聞，讀取內文、逐則摘要並附網址。使用者說 Yahoo 前幾篇新聞、今天的新聞、最新頭條時使用，不需要網址。limit 為筆數（1-10），today 在要求今天時為 true。', {limit:integer,today:boolean}],
  ['web_search', '上網搜尋資料、查最新資訊、找網路來源與連結，不需要先開瀏覽器。只填公開搜尋字詞和結果筆數（1-10）。', {query:string,limit:integer}],
  ['browser_click', 'Click a visible control identified by a CSS selector on the current page. 點擊網頁元素。', { selector: string }],
  ['browser_fill', 'Fill a visible input identified by a CSS selector on the current page. 填寫網頁欄位。', { selector: string, value: string }],
  ['browser_close', 'Close the dedicated browser instance. 關閉此瀏覽器。', {}],
  ['health_check', '使用者要求對這台 Windows 做電腦健檢、看硬體規格、檢查為什麼卡、或出一份本機健康報告時使用。唯讀量測 CPU、記憶體、顯卡、C 與 D 槽的空間。要求健檢並存成 Markdown 時也只呼叫這個工具，終端會處理存檔。只是問怎麼做、要求先別查或詢問上一次結果時不呼叫。', {}],
  ['network_info', 'Show local network interface IP addresses or run read-only ipconfig on Windows. 查看本機 IP 位址、網路介面資訊、執行 ipconfig。', {}]
];
const definitions = specifications.map(([name, description, properties]) => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false } }
}));
const specByName = new Map(specifications.map(item => [item[0], item[2]]));

function fields(text, count) {
  const result = [];
  let remaining = text.trimStart();
  while (result.length < count) {
    const token = /^(?:"([^"]+)"|([^\s"]+))(?=\s|$)/.exec(remaining);
    if (!token) throw new Error('請指定完整參數，名稱含空格時用雙引號。');
    result.push(token[1] ?? token[2]);
    remaining = remaining.slice(token[0].length).trimStart();
  }
  return { items: result, rest: remaining };
}

function parseCommand(input) {
  if (input === '/network') return { name: 'network_info', arguments: {} };
  if (input === '/news') return {name:'news_headlines',arguments:{limit:5,today:true}};
  if (input.startsWith('/search ')) return {name:'web_search',arguments:{query:input.slice(8).trim(),limit:5}};
  const command = /^\/(excel-live|excel|browser)(?:\s+([a-z]+))?(?:\s+([\s\S]*))?$/.exec(input);
  if (!command) return null;
  const [, group, action, given = ''] = command;
  const name = (group === 'excel-live' ? 'excel_live' : group) + '_' + action;
  if (!specByName.has(name)) throw new Error('請參考 /help 的 Excel 和瀏覽器指令。');
  const keys = Object.keys(specByName.get(name));
  if (group === 'browser') {
    if (action === 'fill') {
      const { items, rest } = fields(given, 1);
      return { name, arguments: { selector: items[0], value: JSON.parse(rest) } };
    }
    if (keys.length === 0 && given) throw new Error('此指令沒有參數。');
    return { name, arguments: keys.length ? { [keys[0]]: given } : {} };
  }
  const { items, rest } = fields(given, action === 'write' ? keys.length - 1 : keys.length);
  const args = Object.fromEntries(items.map((value, index) => [keys[index], value]));
  if (action === 'write') args.value = JSON.parse(rest);
  else if (rest) throw new Error('請檢查多餘的參數。');
  return { name, arguments: args };
}

const help = [
  '/excel sheets <檔名>　/excel read <檔名> <工作表> <A1:B5>',
  '/excel write <檔名> <工作表> <A1> <JSON 值>　含空格的名稱用雙引號',
  '/excel-live sheets/read/write <同上參數>　Windows 已開啟的 Excel',
  '/browser open <網址或網站名稱>　/browser read　/browser close',
  '/browser click <CSS 選擇器>　/browser fill <CSS 選擇器> <JSON 字串>',
  '/network　查看本機網路介面及 IP 位址',
  '/news　Yahoo 今日新聞　/search <字詞>　搜尋網路'
];

function validate(name, args) {
  const schema = specByName.get(name);
  if (!schema || !args || typeof args !== 'object' || Array.isArray(args) ||
      Object.keys(args).some(key => !Object.hasOwn(schema, key))) {
    throw new Error('工具參數無效。');
  }
  for (const [key, field] of Object.entries(schema)) {
    const valid = field.type === 'string' ? typeof args[key] === 'string'
      : field.type === 'integer' ? Number.isInteger(args[key])
      : field.type === 'boolean' ? typeof args[key] === 'boolean'
      : validScalar(args[key]);
    if (!valid) {
      throw new Error('參數無效：' + key);
    }
  }
}

function excelLive(operation, input) {
  if (process.platform !== 'win32') throw new Error('已開啟的 Excel 操作目前支援 Windows。');
  const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = fileURLToPath(new URL('./excel-live.ps1', import.meta.url));
  return new Promise((resolve, reject) => {
    const child = spawn(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', script], { windowsHide: true });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('Excel 連線逾時。')); }, 20_000);
    child.stdout.setEncoding('utf8').on('data', data => { stdout += data; });
    child.stderr.setEncoding('utf8').on('data', data => { stderr += data; });
    child.stdin.on('error', () => {});
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(stderr.trim().slice(0, 1000) || 'Excel 操作失敗。'));
      try { resolve(JSON.parse(stdout)); } catch { reject(new Error('Excel 回應格式無效。')); }
    });
    child.stdin.end(JSON.stringify({ operation, ...input }), 'utf8');
  });
}

const runFile = promisify(execFile);
const windowsSystem = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');

async function networkInfo() {
  const interfaces = Object.entries(networkInterfaces()).map(([name, entries]) => ({
    name,
    addresses: entries.map(({ family, address, netmask, cidr, internal }) => ({ family, address, netmask, cidr, internal }))
  }));
  if (process.platform !== 'win32') return { interfaces };

  const executable = path.join(windowsSystem(), 'ipconfig.exe');
  const { stdout } = await runFile(executable, [], { timeout: 5000, maxBuffer: 128 * 1024, windowsHide: true, encoding: 'buffer' });
  let report;
  try {
    report = new TextDecoder('utf-8', { fatal: true }).decode(stdout);
  } catch {
    const locale = new Intl.Locale(Intl.DateTimeFormat().resolvedOptions().locale).maximize();
    const label = locale.script === 'Hant' ? 'big5' : ({
      zh: 'gbk', ja: 'shift_jis', ko: 'euc-kr', ru: 'ibm866',
    })[locale.language] ?? 'windows-1252';
    report = new TextDecoder(label).decode(stdout);
  }
  return { interfaces, ipconfig: report.trim() };
}

export function createWorkTools({ inside, confirm, headless = false, browserExecutable, sites }) {
  const browser = createBrowser({ confirm, headless, executablePath: browserExecutable });
  const directory = createSiteDirectory(sites);
  const storage = createStorageTools();
  const windows = process.platform === 'win32';
  const platformDefinitions = windows ? [...definitions, ...storage.definitions]
    : definitions.filter(item => item.function.name !== 'health_check');
  return {
    names: new Set(platformDefinitions.map(item => item.function.name)),
    definitions: platformDefinitions,
    parseCommand(input) {
      if (/^\/health(?:\s|$)/u.test(input)) {
        if (!windows) throw new Error('電腦健檢目前支援 Windows。');
        if (input !== '/health' && input !== '/health save') throw new Error('用法為 /health 或 /health save。');
        return { name: 'health_check', arguments: {} };
      }
      const command = storage.parseCommand(input);
      if (command && !windows) throw new Error('磁碟整理目前支援 Windows。');
      return command ?? parseCommand(input);
    },
    help: windows ? [...help, '/health　Windows 電腦健檢　/health save　健檢並另存 Markdown', ...storage.help] : help,
    close: browser.close,
    async run(call, { input = '', signal } = {}) {
      const { name, arguments: args = {} } = call;
      if (windows && storage.names.has(name)) return storage.run(call, { input, signal });
      validate(name, args);
      if (name === 'health_check') {
        if (!windows) throw new Error('電腦健檢目前支援 Windows。');
        if (/(?:先別|不要|不用|先不|暫不|別|勿)\s*(?:幫我|替我)?\s*(?:查|看|掃|量|健檢|檢查|做|跑|執行)|^(?:請問|我(?:只是|只想)問|想知道怎麼|如何|怎麼|能不能只)/u.test(input)) {
          throw new Error('依照這一輪的要求，未執行健檢。');
        }
        return collectHealth({ signal });
      }
      if (name === 'news_headlines' || name === 'web_search') return searchWeb({...args,news:name === 'news_headlines',signal});
      if (name === 'network_info') return networkInfo();
      if (name === 'browser_open') return browser.open(resolveWebTarget(args.url, input, directory));
      if (name === 'browser_read') return browser.read();
      if (name === 'browser_click') return browser.act('click', args.selector);
      if (name === 'browser_fill') return browser.act('fill', args.selector, args.value);
      if (name === 'browser_close') { await browser.close(); return '已關閉瀏覽器。'; }
      const locate = () => inside(args.file);
      const file = await locate();
      if (name === 'excel_sheets') return excelSheets(file);
      if (name === 'excel_read') return excelRead(file, args.sheet, args.range);
      if (name === 'excel_write') return excelWrite(file, args.sheet, args.cell, args.value, confirm, locate);
      if (name === 'excel_live_sheets') return excelLive('sheets', { file });
      if (name === 'excel_live_read') {
        bounds(args.range, 500);
        return excelLive('read', { file, sheet: args.sheet, range: args.range });
      }
      bounds(args.cell, 1);
      const preview = { file, sheet: args.sheet, range: args.cell, value: args.value };
      if (!await confirm('修改在 Excel 中開啟的工作簿 ' + JSON.stringify(preview))) return { cancelled: true };
      if (await locate() !== file) throw new Error('工作簿位置已變更，請重試。');
      return excelLive('write', preview);
    }
  };
}
