import {spawn} from 'node:child_process';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';

const subscription = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$source = 'USBAgent-VolumeChange'
Register-CimIndicationEvent -Namespace root/cimv2 -Query 'SELECT * FROM Win32_VolumeChangeEvent WHERE EventType = 2 OR EventType = 3' -SourceIdentifier $source | Out-Null
try {
  $drives = [System.IO.DriveInfo]::GetDrives() |
    Where-Object { $_.DriveType -ne [System.IO.DriveType]::Network } |
    ForEach-Object { $_.Name.TrimEnd('\') }
  [Console]::WriteLine('ready ' + ($drives -join ' '))
  while ($true) {
    $notification = Wait-Event -SourceIdentifier $source
    $volume = $notification.SourceEventArgs.NewEvent
    if ($volume.DriveName -match '^[A-Za-z]:$') {
      [Console]::WriteLine(('event {0} {1}' -f $volume.EventType, $volume.DriveName))
    }
    Remove-Event -EventIdentifier $notification.EventIdentifier
  }
} finally {
  Unregister-Event -SourceIdentifier $source
}
`;

function driveRoot(name) {
  return /^[A-Z]:[\\/]?$/i.test(name) ? name.slice(0, 2).toUpperCase() + '\\' : null;
}

export function makeVolumeMonitor({find, launch, signal, onError, retry = [0, 150, 400, 1000]}) {
  const mounts = new Set();
  const present = new Set();
  const pending = new Map();
  let initialEvents = [];

  function event(kind, name) {
    if (signal.aborted) return;
    const root = driveRoot(name);
    if (!root) return;
    if (initialEvents) {
      initialEvents.push([kind, root]);
      return;
    }
    if (kind === 'remove') {
      mounts.delete(root);
      present.delete(root);
      pending.delete(root);
      return;
    }
    if (kind !== 'arrive') return;
    mounts.add(root);
    if (present.has(root) || pending.has(root)) return;
    const token = {};
    pending.set(root, token);
    const current = () => !signal.aborted && pending.get(root) === token;

    void (async () => {
      try {
        for (const milliseconds of retry) {
          if (milliseconds) await delay(milliseconds, undefined, {signal});
          if (!current()) return;
          const [directory] = await find([root]);
          if (!current()) return;
          if (!directory) continue;
          const siblings = [...mounts].filter(mounted => mounted !== root);
          const duplicates = await find(siblings);
          if (!current()) return;
          present.add(root);
          if (duplicates.length === 0) await launch(directory);
          return;
        }
      } catch (error) {
        if (current()) await onError(error);
      } finally {
        if (pending.get(root) === token) pending.delete(root);
      }
    })();
  }

  return {
    async initialize(drives) {
      for (const drive of drives) {
        const root = driveRoot(drive);
        if (root) mounts.add(root);
      }
      const baseline = await find([...mounts]);
      // A notification queued before this scan finished takes precedence over the baseline.
      // An already-mounted volume with no such notification only establishes presence.
      const observed = new Set(initialEvents.map(([, root]) => root));
      for (const directory of baseline) {
        const root = path.win32.parse(directory).root;
        if (!observed.has(root)) present.add(root);
      }
      const queued = initialEvents;
      initialEvents = null;
      for (const [kind, root] of queued) event(kind, root);
    },
    event,
  };
}

export async function subscribeWindowsVolumes({powershell, args, signal, monitor, onReady}) {
  if (signal.aborted) return;
  const child = spawn(powershell, args(subscription), {windowsHide:true, stdio:['ignore', 'pipe', 'pipe']});
  const lines = createInterface({input:child.stdout});
  let ready = false;
  let diagnostic = '';
  const stop = () => child.kill();
  signal.addEventListener('abort', stop, {once:true});
  child.stderr.setEncoding('utf8').on('data', chunk => { diagnostic = (diagnostic + chunk).slice(-2048); });
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Windows 掛載通知訂閱逾時。')), 15000);
      child.once('error', reject);
      child.once('close', code => {
        if (signal.aborted) resolve();
        else reject(new Error(diagnostic.trim() || `Windows 掛載通知停止（${code}）。`));
      });
      lines.on('line', line => {
        if (!ready && line.startsWith('ready ')) {
          ready = true;
          monitor.initialize(line.slice(6).trim().split(/\s+/)).then(() => {
            clearTimeout(timeout);
            if (!signal.aborted) return onReady();
          }).catch(reject);
        } else {
          const match = /^event ([23]) ([a-z]:)$/i.exec(line);
          if (match) monitor.event(match[1] === '2' ? 'arrive' : 'remove', match[2]);
        }
      });
      lines.once('close', () => clearTimeout(timeout));
      child.once('error', () => clearTimeout(timeout));
    });
  } finally {
    signal.removeEventListener('abort', stop);
    lines.close();
    if (child.exitCode === null) child.kill();
  }
}
