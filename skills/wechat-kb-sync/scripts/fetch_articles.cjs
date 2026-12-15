#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SKILL_DIR = path.resolve(__dirname, '..');
const CONFIG_DIR = path.join(SKILL_DIR, 'config');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const archiveIndexCache = new Map();

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    if (key === 'all' || key === 'no-detail') out[key] = true;
    else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) out[key] = argv[++i];
    else out[key] = true;
  }
  return out;
}

function localDate(d) {
  const date = d instanceof Date ? d : new Date(d);
  if (isNaN(date.getTime())) return null;
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

function stripTags(html) {
  return decodeEntities(String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[ \t\xa0]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim();
}

function extractElementById(html, id) {
  const re = new RegExp(`<div[^>]*\\bid=["']${id}["'][^>]*>`, 'i');
  const m = re.exec(html);
  if (!m) return '';
  let depth = 0;
  let i = m.index;
  while (i < html.length) {
    const open = /<div\b[^>]*>/gi;
    open.lastIndex = i;
    const o = open.exec(html);
    const c = html.indexOf('</div>', i);
    if (c === -1) break;
    if (o && o.index < c) { depth++; i = o.index + o[0].length; }
    else { depth--; i = c + 6; if (depth <= 0) return html.slice(m.index, c + 6); }
  }
  return '';
}

function extractByClass(html, cls) {
  const re = new RegExp(`<div[^>]*\\bclass=["'][^"']*\\b${cls}\\b[^"']*["'][^>]*>`, 'i');
  const m = re.exec(html);
  if (!m) return '';
  let depth = 0;
  let i = m.index;
  while (i < html.length) {
    const open = /<div\b[^>]*>/gi;
    open.lastIndex = i;
    const o = open.exec(html);
    const c = html.indexOf('</div>', i);
    if (c === -1) break;
    if (o && o.index < c) { depth++; i = o.index + o[0].length; }
    else { depth--; i = c + 6; if (depth <= 0) return html.slice(m.index, c + 6); }
  }
  return '';
}

async function httpGet(url, headers = {}, timeout = 20000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9', ...headers },
      redirect: 'follow',
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    let text = buf.toString('utf8');
    if (/charset=["']?(gb2312|gbk|gb18030)/i.test(text.slice(0, 2000))) {
      try { text = new TextDecoder('gbk').decode(buf); } catch (_) { /* keep utf8 */ }
    }
    return text;
  } finally {
    clearTimeout(timer);
  }
}

function pick(list) { return (list || []).find(Boolean) || ''; }

function parseRss(xml) {
  const items = [...xml.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map(m => m[2]);
  return items.map(block => {
    const title = stripTags(pick([/<title[^>]*>([\s\S]*?)<\/title>/i.exec(block)?.[1]]));
    const linkRaw = pick([
      /<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i.exec(block)?.[1],
      /<link[^>]*>([\s\S]*?)<\/link>/i.exec(block)?.[1],
      /<guid[^>]*>([\s\S]*?)<\/guid>/i.exec(block)?.[1],
    ]);
    const link = decodeEntities(linkRaw).trim();
    const timeRaw = pick([
      /<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i.exec(block)?.[1],
      /<dc:date[^>]*>([\s\S]*?)<\/dc:date>/i.exec(block)?.[1],
      /<updated[^>]*>([\s\S]*?)<\/updated>/i.exec(block)?.[1],
    ]);
    return { title, url: link, publish_time: decodeEntities(timeRaw).trim() };
  }).filter(a => a.url);
}

function parseSogou(html) {
  const found = new Set();
  for (const m of html.matchAll(/https?:\/\/mp\.weixin\.qq\.com\/s\/[A-Za-z0-9_-]+/g)) found.add(m[0]);
  for (const m of html.matchAll(/href=["'](\/link\?url=[^"']+)["']/g)) found.add('https://weixin.sogou.com' + decodeEntities(m[1]));
  return [...found].map(url => ({ title: '', url, publish_time: '' }));
}

async function fetchList(account, settings) {
  const src = account.source || {};
  const timeout = settings.fetch_timeout_ms || 20000;
  const type = (src.type || 'rss').toLowerCase();

  if (type === 'urls') {
    return (src.urls || []).filter(Boolean).map(u => ({ title: '', url: u, publish_time: '' }));
  }

  if (type === 'mirror') {
    const url = String(src.url || '')
      .replace(/\{\{name\}\}/g, encodeURIComponent(account.name || ''))
      .replace(/\{\{query\}\}/g, encodeURIComponent(src.query || account.name || ''))
      .replace(/\{\{date\}\}/g, encodeURIComponent(src.date || ''));
    if (!/^https?:\/\//i.test(url)) throw new Error('mirror.url 必须是 http(s) 地址');
    const text = await httpGet(url, src.headers || {}, timeout);
    let data;
    try { data = JSON.parse(text); } catch (_) { throw new Error('镜像站返回的不是合法 JSON'); }
    if (src.list_path) {
      for (const key of String(src.list_path).split('.')) data = data?.[key];
    }
    const arr = Array.isArray(data) ? data : (data?.articles || data?.list || data?.data || []);
    if (!Array.isArray(arr)) throw new Error('镜像站响应中找不到文章数组');
    return arr.map(x => ({
      title: x.title || x.msg_title || '',
      url: x.url || x.link || x.article_url || '',
      publish_time: x.publish_time || x.publishTime || x.date || x.create_time || '',
    })).filter(a => a.url);
  }

  if (type === 'archive_index') {
    const indexUrl = src.index_url || 'https://jiyichengzai.com/data/articles-index.json';
    const baseUrl = String(src.base_url || 'https://jiyichengzai.com').replace(/\/$/, '');
    // 同一轮运行内多个账号共用同一份索引（约 6MB），避免重复下载导致读超时
    let data = archiveIndexCache.get(indexUrl);
    if (!data) {
      let text;
      try {
        text = await httpGet(indexUrl, src.headers || {}, Math.max(timeout, 60000));
      } catch (e) {
        text = await httpGet(indexUrl, src.headers || {}, Math.max(timeout, 60000));
      }
      try { data = JSON.parse(text); } catch (_) { throw new Error('档案索引不是合法 JSON'); }
      archiveIndexCache.set(indexUrl, data);
    }
    const arr = Array.isArray(data?.articles) ? data.articles : (Array.isArray(data) ? data : []);
    if (!arr.length) throw new Error('档案索引中找不到 articles 数组');
    const bucket = src.source_bucket || '';
    return arr.filter(x => {
      if (!x?.urlPath) return false;
      if (bucket && !(x.sourceBuckets || []).includes(bucket)) return false;
      if (src.include_paid === false && x.isPaid) return false;
      return true;
    }).map(x => ({
      title: x.title || '',
      url: baseUrl + x.urlPath,
      publish_time: x.date || '',
    }));
  }

  if (type === 'wechat_list') {
    const { fetchListText, parseMarkdownList } = require('./wechat_list.cjs');
    if (!src.list_url) throw new Error('wechat_list.list_url 未配置');
    const text = await fetchListText(src.list_url, timeout);
    const excludes = (src.exclude_authors || []).map(s => String(s).trim()).filter(Boolean);
    return parseMarkdownList(text)
      .filter(x => !excludes.includes(x.author))
      .map(x => ({ title: x.title, url: x.url, publish_time: x.date, summary: x.excerpt }));
  }

  if (type === 'hanfeng_list') {
    const { fetchHanfengList } = require('./hanfeng_list.cjs');
    const list = await fetchHanfengList({
      baseUrl: src.base_url || 'http://hanfeng1918.com/lukewen',
      totalPages: Number(src.pages || 0),
      timeout,
    });
    const minDate = String(src.min_date || '');
    const authors = (src.authors || []).map(s => String(s).trim()).filter(Boolean);
    const excludes = (src.exclude_authors || []).map(s => String(s).trim()).filter(Boolean);
    return list.filter(x => {
      if (minDate && x.date < minDate) return false;
      if (authors.length && !authors.includes(x.author)) return false;
      if (excludes.includes(x.author)) return false;
      return true;
    }).map(x => ({ title: x.title, url: x.url, publish_time: x.date, summary: x.author }));
  }

  if (type === 'html') {
    if (!src.url) throw new Error('html.url 未配置');
    if (!src.item_pattern) throw new Error('html.item_pattern 未配置（需命名捕获组 url / title / date）');
    let html;
    if (/^file:\/\//i.test(src.url)) html = fs.readFileSync(new URL(src.url), 'utf8');
    else if (/^[A-Za-z]:[\\/]/.test(src.url) || src.url.startsWith('/')) html = fs.readFileSync(src.url, 'utf8');
    else html = await httpGet(src.url, src.headers || {}, timeout);
    let re;
    try { re = new RegExp(src.item_pattern, 'g'); } catch (e) { throw new Error(`item_pattern 非法: ${e.message}`); }
    const out = [];
    for (const m of html.matchAll(re)) {
      const g = m.groups || {};
      const url = decodeEntities(g.url || '').trim();
      if (/^https?:\/\//i.test(url)) out.push({ title: decodeEntities(g.title || '').trim(), url, publish_time: decodeEntities(g.date || '').trim() });
    }
    if (!out.length) throw new Error('HTML 源未解析到任何文章，请检查 item_pattern');
    return out;
  }

  if (type === 'sogou') {
    const q = encodeURIComponent(src.query || account.name || '');
    const url = `https://weixin.sogou.com/weixin?type=2&query=${q}`;
    const html = await httpGet(url, src.cookie ? { Cookie: src.cookie } : {}, timeout);
    if (/请输入验证码|antispider|验证码/.test(html)) throw new Error('搜狗微信触发验证码，请更换 cookie 或使用 RSS/镜像源');
    const list = parseSogou(html);
    if (!list.length) throw new Error('搜狗微信未解析到文章链接（可能命中反爬）');
    return list;
  }

  if (type === 'rss') {
    if (!src.url) throw new Error('rss.url 未配置');
    return parseRss(await httpGet(src.url, src.headers || {}, timeout));
  }

  throw new Error(`不支持的 source.type: ${type}`);
}

async function fetchDetail(url, settings) {
  const html = await httpGet(url, {}, settings.fetch_timeout_ms || 20000);
  const isWeChat = /mp\.weixin\.qq\.com/i.test(url);
  const title = decodeEntities(pick(isWeChat ? [
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(html)?.[1],
    /var\s+msg_title\s*=\s*['"]([^'"]+)['"]/i.exec(html)?.[1],
    /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1],
  ] : [
    /<h1[^>]*class=["'][^"']*post_title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1],
    /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1],
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(html)?.[1],
    /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1],
  ])).trim();
  const account = decodeEntities(pick(isWeChat ? [
    /var\s+nickname\s*=\s*htmlDecode\(["']([^"']+)["']\)/i.exec(html)?.[1],
    /<meta[^>]+property=["']article:author["'][^>]+content=["']([^"']+)["']/i.exec(html)?.[1],
  ] : [])).trim();
  const ct = isWeChat ? /var\s+ct\s*=\s*["'](\d{9,12})["']/i.exec(html)?.[1] : null;
  const metaTime = /<meta[^>]+(?:property|name)=["'](?:article:published_time|publishdate|pubdate)["'][^>]+content=["']([^"']+)["']/i.exec(html)?.[1];
  let publishTime = '';
  if (ct) publishTime = new Date(Number(ct) * 1000).toISOString();
  else if (metaTime) { const d = new Date(metaTime); publishTime = isNaN(d.getTime()) ? '' : d.toISOString(); }
  const isHanfeng = /hanfeng1918\.com/i.test(url);
  const bodyHtml = isWeChat ? extractElementById(html, 'js_content')
    : isHanfeng ? require('./hanfeng_list.cjs').extractArticleDiv(html)
    : (extractByClass(html, 'article-content') || extractByClass(html, 'post_body') || extractElementById(html, 'content'));
  const content = stripTags(bodyHtml).slice(0, settings.max_content_chars || 20000);
  const sourceUrl = isWeChat ? '' : decodeEntities(
    /<aside[^>]*class=["'][^"']*article-wechat-link[^"']*["'][^>]*>[\s\S]{0,800}?<a[^>]+href=["'](https?:\/\/mp\.weixin\.qq\.com\/[^"']+)["']/i.exec(html)?.[1] || ''
  ).trim();
  if (!title) throw new Error('未解析到文章标题');
  if (!content) throw new Error('未解析到正文容器（微信 js_content / 网页 article-content / post_body 或 #content）');
  return { title, account, publish_time: publishTime, content, source_url: sourceUrl };
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const accountsFile = args.accounts || path.join(CONFIG_DIR, 'accounts.json');
  const settingsFile = args.settings || path.join(CONFIG_DIR, 'settings.json');
  const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  const accountsCfg = JSON.parse(fs.readFileSync(accountsFile, 'utf8'));
  const targetDate = args.date || localDate(new Date());
  // 滚动窗口：档案索引按日生成（约 15:15 CDN/北京时间），晚于生成时点发布的文章次日才进索引，
  // 若只抓 day === targetDate 会永久漏掉跨天进索引的文章。窗口内已入库的 URL 由 seen.json 过滤。
  const windowDays = Number(args['since-days'] || settings.lookback_days || 7);
  const windowStart = (() => {
    const [y, m, d] = targetDate.split('-').map(Number);
    const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
    dt.setUTCDate(dt.getUTCDate() - Math.max(0, Math.min(60, windowDays - 1)));
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
  })();
  const stateDir = path.resolve(SKILL_DIR, settings.state_dir || 'state');
  const seenFile = path.join(stateDir, 'seen.json');
  const seen = fs.existsSync(seenFile) ? JSON.parse(fs.readFileSync(seenFile, 'utf8')) : { seen: {} };
  seen.seen = seen.seen || {};

  const result = {
    date: targetDate,
    window_days: windowDays,
    window: [windowStart, targetDate],
    fetched_at: new Date().toISOString(),
    accounts: [],
    articles: [],
    failures: [],
  };

  const batchIds = new Set();
  for (const account of (accountsCfg.accounts || [])) {
    if (account.enabled === false) continue;
    const info = { name: account.name || '', source_type: account.source?.type || 'rss', status: 'ok', count: 0, error: '' };
    try {
      const list = await fetchList(account, settings);
      for (const item of list) {
        const url = String(item.url || '').trim();
        if (!/^https?:\/\//i.test(url)) continue;
        const id = crypto.createHash('sha256').update(url).digest('hex').slice(0, 16);
        if (seen.seen[id] || batchIds.has(id)) continue;
        const day = localDate(item.publish_time) || targetDate;
        if (!args.all && (day < windowStart || day > targetDate)) continue;
        let detail = { title: item.title || '', account: account.name || '', publish_time: item.publish_time || '', content: '', link: '' };
        if (!args['no-detail']) {
          try {
            const d = await fetchDetail(url, settings);
            detail = {
              title: d.title || detail.title,
              account: d.account || detail.account,
              publish_time: d.publish_time || detail.publish_time,
              content: d.content,
              link: d.source_url || '',
            };
          } catch (e) {
            result.failures.push({ account: account.name || '', title: detail.title, url, error: `正文抓取失败: ${e.message}` });
          }
        }
        batchIds.add(id);
        result.articles.push({
          id, account: detail.account || account.name || '', title: detail.title || url,
          url: detail.link || url, source_url: detail.link || '', publish_time: detail.publish_time || '', date: day,
          date_source: item.publish_time ? 'source' : 'assumed',
          fetch_ok: Boolean(detail.content), content: detail.content,
        });
        info.count++;
      }
    } catch (e) {
      info.status = 'failed';
      info.error = e.message;
      result.failures.push({ account: account.name || '', title: '', url: '', error: `列表抓取失败: ${e.message}` });
    }
    result.accounts.push(info);
  }

  const out = args.out || path.join(stateDir, `candidates_${targetDate}.json`);
  writeJsonAtomic(out, result);
  console.log(JSON.stringify({ ok: true, out, date: targetDate, articles: result.articles.length, source_failures: result.failures.length }, null, 2));
}

main().catch(e => {
  console.error(JSON.stringify({ ok: false, error: e.message }, null, 2));
  process.exit(1);
});
