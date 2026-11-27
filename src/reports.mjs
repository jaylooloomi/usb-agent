import {spawn} from 'node:child_process';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';

export function formatNetwork(result) {
  if (result.ipconfig) return result.ipconfig;
  return result.interfaces.map(({name,addresses}) =>
    [name,...addresses.map(({family,address,cidr}) => `  ${family}  ${cidr || address}`)].join('\n')
  ).join('\n\n');
}

export async function saveReport({root,report,filename,open}) {
  const name = filename || `${report.file}-${new Date().toISOString().replace(/[:.]/g,'-')}.md`;
  if (typeof name !== 'string' || !/^[^\\/:*?"<>|\x00-\x1f]{1,120}\.md$/iu.test(name)
      || name.startsWith('.') || !name.trim()) throw new Error('請指定工作目錄內的 Markdown 檔名，例如「網路報告.md」。');
  const file = path.join(root,name);
  const text = report.text.replace(/\r\n?/g,'\n').replace(/\x1b/g,'');
  const markdown = '# ' + report.title + '\n\n' + text.split('\n').map(line=>'    '+line).join('\n') + '\n';
  await writeFile(file,markdown,{encoding:'utf8',flag:'wx'});
  if (!open) return {file,opened:false};
  const windows = process.platform === 'win32';
  const mac = process.platform === 'darwin';
  const command = windows ? path.join(process.env.SystemRoot || 'C:\\Windows','System32','notepad.exe') : mac ? '/usr/bin/open' : 'xdg-open';
  const args = mac ? ['-t',file] : [file];
  const child = spawn(command,args,{detached:true,stdio:'ignore'});
  await new Promise((resolve,reject) => {
    child.once('error',reject);
    child.once('spawn',resolve);
  }).catch(error => {throw new Error('已存檔 ' + file + '，但無法啟動編輯器：' + error.message);});
  child.unref();
  return {file,opened:true};
}
