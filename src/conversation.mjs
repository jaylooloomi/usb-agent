const maximumTurns = 5;
const maximumLinks = 10;
const linkPattern = /https?:\/\/[^\s<>"'`「」『』【】“”，。；！]+/giu;
const webSubject = '(?:連結|鏈接|链接|網址|網站|網頁|link|website|url)';
const opening = '(?:打開|開啟|開|打开|开启)';
const referring = '(?:剛才|剛剛|剛給我的|剛給的|剛|前面|上一輪|上一個|上面|那|這|它|你給我的|你貼的|個|一下|一|的)';
const openReference = new RegExp(`^(?:可以)?(?:請|麻煩你?)?(?:幫我)?${opening}(?:${referring}|${webSubject})*(?:吧|好嗎|可以嗎|嗎)?$`, 'iu');
const openInverted = new RegExp(`^(?:請|麻煩你?|幫我)?把?(?:${referring})+${webSubject}(?:幫我)?${opening}(?:一下|吧|好嗎|嗎)?$`, 'iu');
const numberedReference = new RegExp(`^(?:請|幫我|請幫我)?${opening}第(10|[1-9一二三四五六七八九十])(?:個|則|篇)(?:${webSubject})?(?:吧|好嗎|嗎)?$`, 'iu');
const webSubjectPattern = new RegExp(webSubject, 'iu');

function webUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  try {
    const parsed = new URL(value);
    if (['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password) return parsed.href;
  } catch {}
  return undefined;
}

function visibleLinks(text) {
  return Array.from(text.slice(0, 8000).matchAll(linkPattern), ([match]) => {
    let link = match.replace(/[.,!?:;？]+$/u, '');
    while (link.endsWith(')') && link.split(')').length > link.split('(').length) link = link.slice(0, -1);
    return link;
  });
}

const limit = (value, size) => value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/gu, '').trim().slice(0, size);

export function createConversation() {
  const turns = [];
  return {
    remember(input, {reply='', links=[]}={}) {
      const urls = [...new Set([...links, ...visibleLinks(reply)].map(webUrl).filter(Boolean))].slice(0, maximumLinks);
      turns.push({input:limit(input, 320), reply:limit(reply, 480) || '已完成這輪。', urls});
      if (turns.length > maximumTurns) turns.shift();
    },
    messages() {
      return turns.flatMap(({input, reply}) => [{role:'user',content:input}, {role:'assistant',content:reply}]);
    },
    resolveOpen(input) {
      const request = input.normalize('NFKC').trim().replace(/[\s，,。.!！?？]+/gu, '');
      const numbered = numberedReference.exec(request);
      const english = /^(?:please)?open(?:it|thatlink|thislink|thelink|thaturl|thisurl)(?:please)?$/iu.test(request);
      if (!numbered && !english && !openReference.test(request) && !openInverted.test(request)) return null;
      const hasLinkReference = numbered || webSubjectPattern.test(request);
      const turn = hasLinkReference ? turns.findLast(item => item.urls.length) : turns.at(-1);
      const urls = turn?.urls ?? [];
      if (!urls.length) return hasLinkReference ? {kind:'missing'} : null;
      if (numbered) {
        const index = Number(numbered[1]) || '一二三四五六七八九十'.indexOf(numbered[1]) + 1;
        return urls[index - 1] ? {kind:'open',url:urls[index - 1]} : {kind:'choices',urls:[...urls]};
      }
      return urls.length === 1 ? {kind:'open',url:urls[0]} : {kind:'choices',urls:[...urls]};
    },
  };
}

const mutationVerbs = {
  excel_write:'改|寫|填|更新|輸入|設成|設為|調整|換成|等於|edit|set|update|replace|write',
  browser_click:'點|按|click',
  browser_fill:'填|輸入|貼上|fill|type',
  save_last_report:'存|寫|輸出|整理(?:成|為|出)|產生|匯出|export|save',
};

export function hasCurrentMutationRequest(name, input) {
  if (name === 'excel_live_write') name = 'excel_write';
  const verbs = Object.hasOwn(mutationVerbs, name) ? mutationVerbs[name] : undefined;
  if (!verbs) return true;
  const normalized = input.normalize('NFKC').trim();
  if (/^(?:請問|我(?:是)?只(?:是|想)(?:問|知道)|想知道|如何|怎麼|為(?:什麼|何)|是否能|能不能|how\s+(?:can|do|to)\b)/iu.test(normalized)
      || /(?:了嗎|了沒|好了沒)[？?。.!！]*$/u.test(normalized)) {
    return false;
  }
  const negated = new RegExp(`(?:先別|先不|不要|不用|不必|暫不|暫時不|別|勿|don't\\s+|do not\\s+)(?:\\s|幫我|真的|實際|去)*(?:${verbs}|執行|動手)`, 'iu');
  return !negated.test(normalized) && new RegExp(`(?:${verbs})`, 'iu').test(normalized);
}
