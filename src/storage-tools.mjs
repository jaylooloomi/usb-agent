import { cleanWindowsTemporaryFiles } from './storage-cleanup.mjs';
import { driveSpace, listLargeFiles, moveStorageFile } from './storage-organize.mjs';

const string = { type: 'string' };
const integer = { type: 'integer' };
const driveChoice = { type: 'string', enum: ['C:', 'D:', 'both'] };
const specifications = [
  ['storage_space', '唯讀查看 Windows 磁碟剩餘容量，可在一次呼叫同時查 C: 和 D:。比較兩槽、問 C 跟 D 或沒有指定磁碟時，一次呼叫並將 drive 設成 both。只查一槽時填 C: 或 D:。', { drive: driveChoice }],
  ['storage_largest', '唯讀找大檔。directory 是這句話中明確寫出的完整 Windows 資料夾路徑。limit 是筆數，預設 10。', { directory: string, limit: integer }],
  ['storage_clean_temp', '只在對方直接要求清理指定系統槽的暫存時執行。drive 是使用者指定的磁碟代號。僅清理目前帳號較舊的 Windows 暫存檔。詢問或明示先別清時不呼叫。', { drive: string }],
  ['storage_move_file', '只在對方直接要求搬一個檔案且本句附有完整來源檔及目的資料夾路徑時執行。保留檔名。同名目的檔不覆寫。', { source: string, destinationDirectory: string }],
];

const schemaByName = new Map(specifications.map(([name, , schema]) => [name, schema]));
const definitions = specifications.map(([name, description, properties]) => ({
  type: 'function',
  function: { name, description, parameters: {
    type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
  } },
}));

const help = [
  '/storage space [C:|D:]　查看磁碟容量，省略時顯示 C、D',
  '/storage largest "D:\\資料夾" [筆數]　列出大檔及子資料夾占用',
  '/storage clean C:　清理本帳號七天前的 Windows 暫存檔',
  '/storage move "C:\\資料夾\\檔案" "D:\\現有資料夾"　搬一個明確指定的檔案',
];

function parseCommand(input) {
  const match = /^\/storage(?:\s+([a-z]+))?(?:\s+([\s\S]*))?$/.exec(input);
  if (!match) return null;
  const [, action, given = ''] = match;
  if (action === 'space' && /^(?:[a-z]:?)?$/i.test(given)) {
    return { name: 'storage_space', arguments: { drive: given } };
  }
  if (action === 'clean' && /^[a-z]:?$/i.test(given)) {
    return { name: 'storage_clean_temp', arguments: { drive: given } };
  }
  const parts = /^(?:"([^"]+)"|([^\s"]+))(?:\s+(?:"([^"]+)"|([^\s"]+)))?$/.exec(given);
  if (parts) {
    const first = parts[1] ?? parts[2];
    const second = parts[3] ?? parts[4];
    if (action === 'largest' && (second === undefined || /^\d+$/.test(second))) {
      return { name: 'storage_largest', arguments: { directory: first, limit: Number(second ?? 10) } };
    }
    if (action === 'move' && second) {
      return { name: 'storage_move_file', arguments: { source: first, destinationDirectory: second } };
    }
  }
  throw new Error('請參考 /help 的磁碟整理指令。含空格的路徑用雙引號。');
}

function validate(name, args) {
  const schema = schemaByName.get(name);
  if (!schema || !args || typeof args !== 'object' || Array.isArray(args)
      || Object.keys(args).length !== Object.keys(schema).length
      || Object.entries(schema).some(([key, {type}]) => type === 'integer'
        ? !Number.isInteger(args[key]) : typeof args[key] !== 'string')) {
    throw new Error('磁碟整理參數無效。');
  }
}

function driveLetter(value) {
  if (!/^[a-z]:?$/i.test(value)) throw new Error('請指定磁碟代號，例如 C:。');
  return value[0].toUpperCase();
}

function mentionsPath(input, value) {
  const normalize = text => text.toLowerCase().replaceAll('/', '\\');
  const candidate = normalize(value).replace(/\\+$/, '');
  if (!/^[a-z]:\\[^\\]/.test(candidate)) return false;
  const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(escaped + '(?:\\\\)?(?=$|[\\s"「」『』。，、；！？!,?]|(?:裡|內|到|移到))', 'u').test(normalize(input));
}

const declinesRead = /(?:先別|不要|不用|先不要|暫不)\s*(?:幫我)?\s*(?:查|看|找|掃|列|讀|跑|執行)/u;
const declinesAction = /(?:先別|別|不要|不用|先不|暫不|禁止)\s*(?:幫我)?\s*(?:搬|移|清|刪|做|執行)|(?:只(?:是)?想?(?:問|知道|了解|查|看|列)|先(?:查|看|列)|怎[麼么]|如何|能不能|能否|會不會|可以嗎|有辦法嗎|什麼意思|是什麼|舉例|範例|說明|解釋|教我|假設)/u;
const imperative = '(?:^|[，。！、,])\\s*(?:(?:那|可以|麻煩|請你|請|你|幫我|就|現在|直接|先|順便)\\s*)*';
const cleanRequest = new RegExp(imperative + '(?:(?:把|將)\\s*)?(?:[a-z]\\s*[:：槽碟]\\s*)?清(?:理|掉|除|一下|\\s*[a-z])', 'iu');
const moveRequest = new RegExp(imperative + '(?:把|將|搬|移(?:動|到|去|往|過)|挪)', 'u');
const rejectsMutation = () => new Error('未執行。請在同一句直接指定要清理的暫存和磁碟，或要搬的完整檔案及目的資料夾。');

export function createStorageTools({ space = driveSpace, largest = listLargeFiles,
  clean = cleanWindowsTemporaryFiles, move = moveStorageFile } = {}) {
  return {
    names: new Set(schemaByName.keys()), definitions, parseCommand, help,
    async run({name, arguments: args}, {input = '', signal} = {}) {
      validate(name, args);
      const directCall = parseCommand(input);
      const isDirect = directCall?.name === name && Object.keys(args).every(key => directCall.arguments[key] === args[key]);
      if (!isDirect && declinesRead.test(input)) throw new Error('依照要求，未查詢或整理磁碟。');
      if (name === 'storage_space') {
        const both = /^\s*(?:both|[cd]:?\s*[,、/]\s*[cd]:?)?\s*$/i.test(args.drive);
        return space({drives: both ? ['C', 'D'] : [driveLetter(args.drive)]});
      }
      if (name === 'storage_largest') {
        if (!mentionsPath(input, args.directory) && !isDirect) throw new Error('請在這句話指定完整的資料夾路徑。');
        return largest({...args, signal});
      }
      if (!isDirect && declinesAction.test(input)) throw rejectsMutation();
      if (name === 'storage_clean_temp') {
        const drive = driveLetter(args.drive);
        const namedDrive = new RegExp('(?:^|[^a-z])' + drive + '(?:\\s*[:：槽碟]|\\b)', 'iu').test(input);
        if (!isDirect && (!namedDrive || !/暫存|临时(?:檔|文件)/u.test(input) || !cleanRequest.test(input)
          || /[a-z]:[\\/]|瀏覽器|更新|回收筒|下載|傳遞最佳化/iu.test(input))) {
          throw rejectsMutation();
        }
        return clean({drive, signal});
      }
      if (!isDirect && (!moveRequest.test(input) || !/搬|移(?:動|到|去|往|過)|挪/u.test(input)
          || !mentionsPath(input, args.source) || !mentionsPath(input, args.destinationDirectory))) {
        throw rejectsMutation();
      }
      return move({...args, signal});
    },
  };
}
