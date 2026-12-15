#!/usr/bin/env node
'use strict';

// 汉风1918 卢克文聚合页解析：列表分页 + 详情页正文。
// 该站聚合卢克文工作室/卢克文/知识星球等署名文章，覆盖 2025-2026 年，
// 用于补齐 sushengbuhuo 归档（截止 2024-01）之后的空缺。

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

async function httpGet(url, timeout = 30000, ua = UA) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': ua, 'Accept-Language': 'zh-CN,zh;q=0.9' },
      redirect: 'follow', signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally { clearTimeout(timer); }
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

// 从列表页 HTML 提取文章条目。标题格式：署名：标题|日期
function parseHanfengList(html) {
  const out = [];
  const re = /href=["'](https?:\/\/hanfeng1918\.com\/baijia\/\d+\.html)["'][^>]*>([^<]{2,200})</gi;
  let m;
  const seen = new Set();
  while ((m = re.exec(html))) {
    const url = m[1];
    if (seen.has(url)) continue;
    seen.add(url);
    const raw = decodeEntities(m[2]).replace(/\s+/g, ' ').trim();
    if (!/\|20\d{2}-\d{1,2}-\d{1,2}$/.test(raw)) continue;
    const parts = raw.split('|');
    const dateRaw = parts.pop().trim();
    const head = parts.join('|').trim();
    const sep = head.indexOf('：') >= 0 ? '：' : (head.indexOf(':') >= 0 ? ':' : '');
    let author = '', title = head;
    if (sep) {
      author = head.slice(0, head.indexOf(sep)).trim();
      title = head.slice(head.indexOf(sep) + 1).trim();
    }
    const [y, mo, d] = dateRaw.split('-');
    const date = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    out.push({ url, title, date, author, excerpt: '' });
  }
  return out;
}

// 抓取聚合页所有分页；totalPages 默认自动探测（最多 30 页）
async function fetchHanfengList({ baseUrl = 'http://hanfeng1918.com/lukewen', totalPages = 0, timeout = 30000 } = {}) {
  const byUrl = new Map();
  const root = baseUrl.replace(/\/$/, '');
  let pages = Number(totalPages) || 0;
  if (!pages) {
    for (let i = 1; i <= 30; i++) {
      const url = i === 1 ? root : `${root}/page/${i}`;
      let html;
      try { html = await httpGet(url, timeout); } catch (e) { break; }
      const got = parseHanfengList(html);
      if (!got.length) break;
      got.forEach(x => byUrl.set(x.url, x));
      const m = /共\s*(\d+)\s*页/.exec(html);
      if (m) { pages = Number(m[1]); break; }
    }
  }
  if (pages) {
    for (let i = 1; i <= pages; i++) {
      const url = i === 1 ? root : `${root}/page/${i}`;
      let html;
      try { html = await httpGet(url, timeout); } catch (e) { continue; }
      parseHanfengList(html).forEach(x => byUrl.set(x.url, x));
    }
  }
  return [...byUrl.values()];
}

// 提取 <article class="article-content"> 内首个 div 的完整 HTML（按 div 深度匹配）
function extractArticleDiv(html) {
  const am = /<article[^>]*\bclass=["'][^"']*\barticle-content\b[^"']*["'][^>]*>/i.exec(html);
  if (!am) return '';
  const from = am.index + am[0].length;
  const dm = /<div\b[^>]*>/i.exec(html.slice(from));
  if (!dm) return '';
  const start = from + dm.index;
  let depth = 0;
  let i = start;
  while (i < html.length) {
    const open = /<div\b[^>]*>/gi;
    open.lastIndex = i;
    const o = open.exec(html);
    const c = html.indexOf('</div>', i);
    if (c === -1) break;
    if (o && o.index < c) { depth++; i = o.index + o[0].length; }
    else { depth--; i = c + 6; if (depth <= 0) return html.slice(start, c + 6); }
  }
  return '';
}

function parseHanfengDetail(html) {
  const bodyHtml = extractArticleDiv(html);
  const content = stripTags(bodyHtml);
  const title = decodeEntities(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] || '').replace(/\s*\|20\d{2}-\d{2}-\d{2}\s*$/, '').trim();
  const date = /<span class="item">(20\d{2}-\d{2}-\d{2})/.exec(html)?.[1] || '';
  return { title, date, content };
}

module.exports = { UA, httpGet, decodeEntities, stripTags, parseHanfengList, fetchHanfengList, extractArticleDiv, parseHanfengDetail };

if (require.main === module) {
  const args = process.argv.slice(2);
  const get = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : null; };
  (async () => {
    const list = await fetchHanfengList({ baseUrl: get('base') || 'http://hanfeng1918.com/lukewen', totalPages: Number(get('pages') || 0) });
    const out = get('out');
    if (out) require('fs').writeFileSync(out, JSON.stringify(list, null, 2), 'utf8');
    console.log(JSON.stringify({ count: list.length, sample: list.slice(0, 3), out: out || null }, null, 2));
  })().catch(e => { console.error('ERR', e.message); process.exit(1); });
}
