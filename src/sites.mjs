const defaults = {
  youtube: 'https://www.youtube.com/',
  '油管': 'https://www.youtube.com/',
  google: 'https://www.google.com/',
  gmail: 'https://mail.google.com/',
  github: 'https://github.com/',
  chatgpt: 'https://chatgpt.com/',
  wikipedia: 'https://www.wikipedia.org/',
  '維基百科': 'https://zh.wikipedia.org/',
  facebook: 'https://www.facebook.com/',
  instagram: 'https://www.instagram.com/',
  bing: 'https://www.bing.com/'
};

const nameKey = text => text.normalize('NFKC').trim().toLowerCase();
const addressPattern = /https?:\/\/[^\s"'<>「」『』【】“”。，；！]+/giu;

function webUrl(text) {
  try {
    const url = new URL(text);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {}
  return undefined;
}

export function createSiteDirectory(extra = {}) {
  const directory = new Map(Object.entries(defaults));
  for (const [name, value] of Object.entries(extra)) {
    const key = nameKey(name);
    const url = typeof value === 'string' && webUrl(value);
    if (!key || !url) throw new Error('網站設定需要名稱與完整 HTTP 或 HTTPS 網址：' + name);
    directory.set(key, url);
  }
  return directory;
}

function containsName(input, name) {
  const literal = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(?<![a-z0-9_@./-])' + literal + '(?![a-z0-9_@/-]|\\.[a-z0-9])', 'u').test(input);
}

function requestedUrls(input) {
  return [...input.matchAll(addressPattern)]
    .flatMap(([url]) => [webUrl(url), webUrl(url.replace(/[),.!?;:]+$/u, ''))]);
}

function homeDomain(value) {
  const url = new URL(value);
  return url.protocol === 'https:' && !url.port && url.pathname === '/' && !url.search && !url.hash
    ? url.hostname.replace(/^www\./u, '')
    : undefined;
}

export function resolveWebTarget(value, input, directory) {
  const clean = value.trim().replace(/^"([^"]+)"$/u, '$1');
  const key = nameKey(clean);
  const url = webUrl(clean);
  if (url && requestedUrls(input).includes(url)) return url;

  const prompt = nameKey(input.replace(addressPattern, ' '));
  const isHost = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/u;
  const hostnameUrl = isHost.test(key) ? webUrl('https://' + key) : undefined;
  if (hostnameUrl && containsName(prompt, key)) return hostnameUrl;
  if (url) {
    const host = new URL(url).hostname;
    if (url === 'https://' + host + '/' && isHost.test(host) && containsName(prompt, host)) return url;
  }

  const candidate = directory.get(key) ?? url ?? hostnameUrl;
  if (candidate) {
    const domain = homeDomain(candidate);
    for (const [alias, known] of directory) {
      const knownDomain = homeDomain(known);
      if (known !== candidate && (!domain || knownDomain !== domain)) continue;
      if (containsName(prompt, alias) || (knownDomain &&
          (containsName(prompt, knownDomain) || containsName(prompt, 'www.' + knownDomain)))) return known;
    }
  }
  throw new Error('請用 /browser open 加上完整網址，或指定已知網站名稱。');
}
