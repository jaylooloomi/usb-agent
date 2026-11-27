import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import JSZip from 'jszip';

const maximumBytes = 32 * 1024 * 1024;
const xmlSerializer = new XMLSerializer();

const children = (element, name) =>
  Array.from(element.childNodes).filter(node => node.nodeType === 1 && node.localName === name);
const first = (element, name) => children(element, name)[0];

function coordinates(address) {
  const match = /^([A-Z]{1,3})([1-9][0-9]{0,6})$/i.exec(address);
  if (match) {
    const [, letters, number] = match;
    const column = [...letters.toUpperCase()].reduce((sum, char) => sum * 26 + char.charCodeAt(0) - 64, 0);
    const row = Number(number);
    if (row <= 1_048_576 && column <= 16_384) return { row, column };
  }
  throw new Error('請指定工作表內的 A1 位址。');
}

function address(row, column) {
  let letters = '';
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + (n - 1) % 26) + letters;
  }
  return letters + row;
}

export function bounds(range, limit) {
  const parts = range.split(':');
  if (parts.length > 2) throw new Error('請指定單格或矩形範圍，例如 A1:B5。');
  const from = coordinates(parts[0]);
  const to = coordinates(parts[1] ?? parts[0]);
  if (to.row < from.row || to.column < from.column ||
      (to.row - from.row + 1) * (to.column - from.column + 1) > limit) {
    throw new Error('範圍無效或儲存格數量超過 ' + limit + ' 格。');
  }
  return { from, to };
}

async function xml(zip, filename) {
  const entry = zip.file(filename);
  if (!entry) throw new Error('找不到工作簿結構 ' + filename);
  const chunks = [];
  let size = 0;
  for await (const chunk of new Readable().wrap(entry.nodeStream('nodebuffer'))) {
    size += chunk.length;
    if (size > maximumBytes) throw new Error('工作表內容太大。');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks, size);
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' :
    bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  const source = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  if (/<!DOCTYPE/i.test(source)) throw new Error('工作簿 XML 含有不支援的 DOCTYPE。');
  return new DOMParser().parseFromString(source, 'application/xml');
}

function saveXml(zip, filename, doc) {
  const text = xmlSerializer.serializeToString(doc).replace(/^(<\?xml[^?]*?)encoding\s*=\s*(['"])[^'"]+\2/i, '$1encoding="UTF-8"');
  zip.file(filename, text);
}

async function workbookAt(file) {
  if (path.extname(file).toLowerCase() !== '.xlsx') throw new Error('請指定 .xlsx 工作簿。');
  const info = await stat(file);
  if (!info.isFile() || info.size > maximumBytes) throw new Error('請使用 32 MiB 以下的 .xlsx 檔案。');
  const zip = await JSZip.loadAsync(await readFile(file));
  const book = await xml(zip, 'xl/workbook.xml');
  const relationships = await xml(zip, 'xl/_rels/workbook.xml.rels');
  const relation = row => {
    if (!row || row.getAttribute('TargetMode') === 'External') throw new Error('工作表在工作簿之外。');
    const target = row.getAttribute('Target');
    const filename = path.posix.resolve('/xl', target).slice(1);
    if (!filename.startsWith('xl/') || !filename.endsWith('.xml')) throw new Error('無效的工作表位置。');
    return filename;
  };
  const entries = children(relationships.documentElement, 'Relationship');
  const sheets = children(first(book.documentElement, 'sheets'), 'sheet').map(sheet => ({
    name: sheet.getAttribute('name'),
    id: Array.from(sheet.attributes).find(attribute => attribute.localName === 'id')?.value
  }));
  return { zip, book, info, names: sheets.map(sheet => sheet.name), async select(name) {
    const sheet = sheets.find(sheet => sheet.name === name);
    if (!sheet) throw new Error('找不到工作表：' + name);
    const filename = relation(entries.find(row => row.getAttribute('Id') === sheet.id &&
      row.getAttribute('Type').endsWith('/worksheet')));
    const document = await xml(zip, filename);
    const data = first(document.documentElement, 'sheetData');
    if (!data) throw new Error('工作表缺少儲存格資料。');
    return { document, filename, data };
  }, async strings() {
    const shared = entries.find(row => row.getAttribute('Type').endsWith('/sharedStrings'));
    if (!shared) return [];
    const document = await xml(zip, relation(shared));
    return children(document.documentElement, 'si').map(richText);
  } };
}

function richText(element) {
  if (!element) return '';
  return children(element, 't').concat(children(element, 'r').flatMap(run => children(run, 't')))
    .map(node => node.textContent).join('');
}

function getValue(cell, strings) {
  if (!cell) return null;
  const type = cell.getAttribute('t');
  const value = first(cell, 'v')?.textContent ?? null;
  let result = value;
  if (type === 'inlineStr') result = richText(first(cell, 'is'));
  else if (value !== null) {
    if (type === 's') result = strings[Number(value)] ?? null;
    else if (type === 'b') result = value === '1';
    else if (!type || type === 'n') result = Number(value);
  }
  const formula = first(cell, 'f');
  return formula ? { formula: formula.textContent, cached: result } : result;
}

export async function excelSheets(file) {
  return { sheets: (await workbookAt(file)).names };
}

export async function excelRead(file, sheet, range) {
  const book = await workbookAt(file);
  const { data } = await book.select(sheet);
  const strings = await book.strings();
  const { from, to } = bounds(range, 500);
  const cells = new Map();
  for (const row of children(data, 'row')) {
    const rowNumber = Number(row.getAttribute('r'));
    if (rowNumber >= from.row && rowNumber <= to.row) {
      for (const cell of children(row, 'c')) cells.set(cell.getAttribute('r'), cell);
    }
  }
  const rows = [];
  for (let row = from.row; row <= to.row; row++) {
    const values = [];
    for (let col = from.column; col <= to.column; col++) values.push(getValue(cells.get(address(row, col)), strings));
    rows.push(values);
  }
  return { sheet, range: range.toUpperCase(), rows };
}

export function validScalar(value) {
  return value === null || typeof value === 'boolean' || Number.isFinite(value) ||
    (typeof value === 'string' && value.length <= 32767 && /^[\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]*$/u.test(value));
}

export async function excelWrite(file, sheet, inputAddress, value, confirm, resolveCurrent) {
  if (!validScalar(value)) throw new Error('值必須是有限數字、文字、布林值或 null。');
  const cellAddress = inputAddress.toUpperCase();
  const { row, column } = coordinates(cellAddress);
  const book = await workbookAt(file);
  const { filename, document, data } = await book.select(sheet);

  const mergedCells = first(document.documentElement, 'mergeCells');
  for (const merge of mergedCells ? children(mergedCells, 'mergeCell') : []) {
    const { from, to } = bounds(merge.getAttribute('ref'), 16_384 * 1_048_576);
    const inside = row >= from.row && row <= to.row && column >= from.column && column <= to.column;
    if (inside && (row !== from.row || column !== from.column)) throw new Error('請選擇合併範圍左上方的儲存格。');
  }

  const rows = children(data, 'row');
  let rowNode = rows.find(node => Number(node.getAttribute('r')) === row);
  const cells = rowNode ? children(rowNode, 'c') : [];
  let cell = cells.find(node => node.getAttribute('r') === cellAddress);
  const formula = cell && first(cell, 'f');
  if (formula?.hasAttribute('ref') || formula?.getAttribute('t') === 'shared') {
    throw new Error('此格屬於共用或陣列公式，請在 Excel 內修改。');
  }
  const previous = getValue(cell, await book.strings());
  if (!await confirm('寫入工作簿 ' + file + '\n' + JSON.stringify({ sheet, cell: cellAddress, previous, value }))) {
    return { cancelled: true };
  }

  const prefix = data.prefix ? data.prefix + ':' : '';
  const make = name => document.createElementNS(data.namespaceURI, prefix + name);
  if (!rowNode) {
    rowNode = make('row');
    rowNode.setAttribute('r', String(row));
    data.insertBefore(rowNode, rows.find(node => Number(node.getAttribute('r')) > row) ?? null);
  }
  if (!cell) {
    cell = make('c');
    cell.setAttribute('r', cellAddress);
    rowNode.insertBefore(cell, cells.find(node => coordinates(node.getAttribute('r')).column > column) ??
      first(rowNode, 'extLst') ?? null);
  }
  for (const name of ['f', 'v', 'is']) for (const child of children(cell, name)) cell.removeChild(child);
  cell.removeAttribute('t');
  const extension = first(cell, 'extLst') ?? null;
  if (typeof value === 'string') {
    const inline = make('is');
    const string = make('t');
    string.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
    string.textContent = value;
    inline.appendChild(string);
    cell.insertBefore(inline, extension);
    cell.setAttribute('t', 'inlineStr');
  } else if (value !== null) {
    const scalar = make('v');
    scalar.textContent = typeof value === 'boolean' ? (value ? '1' : '0') : String(value);
    cell.insertBefore(scalar, extension);
    if (typeof value === 'boolean') cell.setAttribute('t', 'b');
  }
  const dimension = first(document.documentElement, 'dimension');
  if (dimension) {
    const { from, to } = bounds(dimension.getAttribute('ref'), 16_384 * 1_048_576);
    const start = address(Math.min(from.row, row), Math.min(from.column, column));
    const end = address(Math.max(to.row, row), Math.max(to.column, column));
    dimension.setAttribute('ref', start === end ? start : start + ':' + end);
  }
  saveXml(book.zip, filename, document);
  const workbook = book.book.documentElement;
  let calc = first(workbook, 'calcPr');
  if (!calc) {
    calc = book.book.createElementNS(workbook.namespaceURI, (workbook.prefix ? workbook.prefix + ':' : '') + 'calcPr');
    const later = ['oleSize', 'customWorkbookViews', 'pivotCaches', 'smartTagPr', 'smartTagTypes', 'webPublishing', 'fileRecoveryPr', 'webPublishObjects', 'extLst'];
    const next = Array.from(workbook.childNodes).find(node => node.nodeType === 1 && later.includes(node.localName));
    workbook.insertBefore(calc, next ?? null);
  }
  calc.setAttribute('fullCalcOnLoad', '1');
  saveXml(book.zip, 'xl/workbook.xml', book.book);

  const temporary = path.join(path.dirname(file), '.usb-agent-' + randomUUID() + '.tmp');
  try {
    await writeFile(temporary, await book.zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }), {
      flag: 'wx', mode: book.info.mode & 0o777
    });
    if (await resolveCurrent() !== file) throw new Error('工作簿位置已變更，請重試。');
    const current = await stat(file);
    if (['dev', 'ino', 'mtimeMs', 'ctimeMs', 'size'].some(key => current[key] !== book.info[key])) {
      throw new Error('工作簿已由其他程式變更，請重試。');
    }
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
  return { sheet, cell: cellAddress, previous, value };
}
