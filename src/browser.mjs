import { access } from 'node:fs/promises';
import path from 'node:path';

function candidates() {
  if (process.platform === 'win32') {
    return [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean)
      .flatMap(root => [
        path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(root, 'Chromium', 'Application', 'chrome.exe')
      ]);
  }
  if (process.platform === 'darwin') {
    return ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium'];
  }
  return ['/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/usr/bin/chromium',
    '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge-stable', '/usr/bin/microsoft-edge'];
}

async function installedBrowser() {
  const override = process.env.USBAgentBrowser;
  if (override) {
    if (!path.isAbsolute(override)) throw new Error('USBAgentBrowser 必須是瀏覽器執行檔的絕對路徑。');
    await access(override);
    return override;
  }
  for (const file of candidates()) {
    try { await access(file); return file; } catch {}
  }
  throw new Error('找不到 Chrome、Edge 或 Chromium。請在主機安裝其中一款瀏覽器。');
}

export function createBrowser({ confirm, headless = false, executablePath }) {
  let browser;
  let context;
  let page;
  let origin;

  async function close() {
    try { if (browser) await browser.close(); }
    finally { browser = context = page = origin = undefined; }
  }

  async function current() {
    if (!page || page.isClosed()) throw new Error('請先用 /browser open 開啟網頁。');
    return page;
  }

  async function open(value) {
    let url;
    try { url = new URL(value); } catch { throw new Error('請指定完整網址。'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw new Error('瀏覽器僅接受沒有帳密的 HTTP 或 HTTPS 網址。');
    }
    if (!await confirm('在獨立瀏覽器工作階段開啟 ' + url.href)) return { cancelled: true };
    if (!browser?.isConnected() || !page || page.isClosed()) {
      await close();
      const { chromium } = await import('playwright-core');
      browser = await chromium.launch({
        executablePath: executablePath ?? await installedBrowser(),
        headless,
        chromiumSandbox: true,
        timeout: 15_000
      });
      try {
        context = await browser.newContext({ acceptDownloads: false, serviceWorkers: 'block' });
        await context.route('**/*', route => {
          const request = route.request();
          if (request.isNavigationRequest() && new URL(request.url()).origin !== origin) return route.abort();
          const protocol = new URL(request.url()).protocol;
          return ['http:', 'https:'].includes(protocol) ? route.continue() : route.abort();
        });
        page = await context.newPage();
        page.setDefaultTimeout(5000);
        context.on('page', popup => { if (popup !== page) void popup.close().catch(() => {}); });
        page.on('dialog', dialog => { void dialog.dismiss().catch(() => {}); });
      } catch (error) {
        await close();
        throw error;
      }
    }
    origin = url.origin;
    const response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 15_000 });
    return { url: page.url(), title: await page.title(), status: response?.status() };
  }

  async function read() {
    const tab = await current();
    const text = await tab.locator('body').innerText();
    return { url: tab.url(), title: await tab.title(), text: text.slice(0, 12000), truncated: text.length > 12000 };
  }

  async function act(action, selector, value) {
    if (typeof selector !== 'string' || !selector.trim() || selector.length > 512) throw new Error('請指定有效的 CSS 選擇器。');
    const tab = await current();
    const element = tab.locator('css=' + selector);
    if (await element.count() !== 1 || !await element.isVisible()) throw new Error('選擇器必須只符合一個可見元素。');
    const currentUrl = tab.url();
    const label = action === 'click' ? '點擊' : '填寫';
    if (!await confirm(label + ' ' + JSON.stringify({ url: currentUrl, selector, value }))) return { cancelled: true };
    if (tab.url() !== currentUrl) throw new Error('網頁已跳轉，請重新指定操作。');
    if (action === 'click') await element.click();
    else await element.fill(value);
    return { action, selector, url: tab.url() };
  }
  return { open, read, act, close };
}
