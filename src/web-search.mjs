import {DOMParser} from '@xmldom/xmldom';

const taipei = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei',dateStyle:'short'});
const clean = value => value?.replace(/[\x00-\x1f\x7f]/g,' ').replace(/\s+/g,' ').trim() ?? '';

export async function searchWeb({query,limit,today=false,news=false,signal}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 10) throw new Error('請指定 1 到 10 筆搜尋結果。');
  const url = news ? new URL('https://tw.news.yahoo.com/rss') : new URL('https://www.bing.com/search');
  if (!news) {
    if (typeof query !== 'string' || !query.trim() || query.length > 500) throw new Error('請提供搜尋字詞。');
    url.search = new URLSearchParams({format:'rss',q:query});
  }
  const source = news ? 'Yahoo 奇摩新聞' : 'Bing 搜尋';
  const timeout = AbortSignal.timeout(12000);
  const response = await fetch(url,{redirect:'error',signal:signal ? AbortSignal.any([signal,timeout]) : timeout});
  if (!response.ok) throw new Error(source + ' 目前無法取得（HTTP ' + response.status + '）。');
  const xml = await response.text();
  if (xml.length > 2_000_000 || /<!DOCTYPE/i.test(xml)) throw new Error('搜尋來源回傳的內容格式不符。');
  const document = new DOMParser().parseFromString(xml,'text/xml');
  const results = [];
  const seen = new Set();
  const now = Date.now();
  const date = taipei.format(now);
  for (const item of Array.from(document.getElementsByTagName('item'))) {
    const read = tag => clean(item.getElementsByTagName(tag)[0]?.textContent);
    const title = read('title');
    let link;
    try {link = new URL(read('link'));} catch {continue;}
    if (!title || link.protocol !== 'https:' || link.username || link.password || seen.has(link.href)) continue;
    const timestamp = Date.parse(read('pubDate'));
    if (today && (!Number.isFinite(timestamp) || taipei.format(timestamp) !== date || timestamp > now)) continue;
    seen.add(link.href);
    results.push({title,url:link.href,published:Number.isFinite(timestamp) ? timestamp : null,
      ...(news ? {} : {snippet:read('description').replace(/<[^>]*>/g,' ').slice(0,700)})});
    if (results.length === limit) break;
  }
  return {source,date:today ? date : null,results};
}

export function formatSearch({source,date,results}) {
  const heading = source + (date ? '｜' + date + '（台灣時間）' : '');
  if (!results.length) return heading + '\n沒有取得符合條件的結果。';
  return heading + '\n\n' + results.map(({title,url,summary},i) =>
    `${i+1}. ${title}\n${summary ? '   摘要：' + summary + '\n' : ''}   來源：${url}`
  ).join('\n\n');
}

async function yahooArticle(url,signal) {
  const link = new URL(url);
  if (link.protocol !== 'https:' || !['tw.news.yahoo.com','tw.stock.yahoo.com'].includes(link.hostname)
      || link.username || link.password || link.port) throw new Error('不支援的新聞來源');
  const response = await fetch(link,{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])});
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const html = await response.text();
  if (html.length > 3_000_000) throw new Error('文章回應過大');
  const article = html.match(/<article\b[^>]*>[\s\S]*?<\/article>/i)?.[0];
  if (!article) throw new Error('文章內容不可讀');
  const paragraphs = [];
  for (const paragraph of article.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/ig)) {
    if (!/\bbreak-words\b/.test(paragraph[1])) continue;
    const value = paragraph[2].replace(/<[^>]*>/g,'').replace(/&(nbsp|amp|quot|lt|gt|apos);/g,
      (_,name) => ({nbsp:' ',amp:'&',quot:'"',lt:'<',gt:'>',apos:"'"})[name]);
    if (value.trim()) paragraphs.push(clean(value));
  }
  return paragraphs.join('\n').slice(0,650);
}

export async function summarizeSearchResults(search,{summarize,signal,news}) {
  const articles = await Promise.all(search.results.map(async (item,index) => {
    try {
      const body = news ? await yahooArticle(item.url,signal) : item.snippet;
      if (body.length >= 30) return {id:index+1,title:item.title,body};
    } catch (error) {
      if (signal.aborted) throw error;
    }
    return null;
  }));
  const readable = articles.filter(Boolean);
  const summaries = [];
  for (let start=0; start<readable.length; start+=5) {
    try {
      summaries.push(...await summarize(readable.slice(start,start+5),signal));
    } catch (error) {
      if (signal.aborted) throw error;
    }
  }
  const byID = new Map(summaries.map(({id,summary}) => [id,summary]));
  return {...search,source:search.source + (news ? '' : '（依搜尋片段整理）'),results:search.results.map((item,index) => ({
    ...item,
    summary:byID.get(index+1) || (articles[index] ? '模型未能產生可用摘要。' : (news ? '未能取得內文，無法摘要。' : '沒有可用搜尋片段，無法摘要。')),
  }))};
}
