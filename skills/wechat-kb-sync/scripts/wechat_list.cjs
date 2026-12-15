#!/usr/bin/env node
'use strict';

// 解析第三方公众号归档 Markdown 列表（苏生不惑 docsify 博客），
// 提取日期、标题、微信原文链接、简介与作者，供 export_local.cjs 复用。

const UA_WX = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.47(0x18002f2a) NetType/WIFI Language/zh_CN';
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

// 支持 raw Markdown URL，也支持 GitHub contents API（返回 base64 JSON）
async function fetchListText(url, timeout = 30000) {
  const text = await httpGet(url, timeout);
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) {
    let json;
    try { json = JSON.parse(trimmed); } catch (_) { return text; }
    if (json && typeof json.content === 'string' && json.encoding === 'base64') {
      return Buffer.from(json.content.replace(/\s/g, ''), 'base64').toString('utf8');
    }
  }
  return text;
}

function parseMarkdownList(text) {
  const out = [];
  const re = /\[(\d{4}-\d{2}-\d{2})_([^\]\n]+)\]\((https?:\/\/mp\.weixin\.qq\.com\/s\?[^)\s]+)\)/g;
  let m;
  while ((m = re.exec(text))) {
    const tail = text.slice(m.index, m.index + 1000);
    const excerpt = ((tail.match(/文章简介:([^\n]*)/) || [])[1] || '').trim();
    const author = ((tail.match(/文章作者:([^\n]*)/) || [])[1] || '').trim();
    out.push({
      date: m[1],
      title: m[2].trim(),
      url: m[3].replace(/^http:\/\//, 'https://'),
      excerpt, author,
    });
  }
  return out;
}

module.exports = { UA_WX, httpGet, fetchListText, parseMarkdownList };

if (require.main === module) {
  const args = process.argv.slice(2);
  const get = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : null; };
  (async () => {
    const text = await fetchListText(get('list'));
    let entries = parseMarkdownList(text);
    const exclude = (get('exclude-authors') || '').split(',').map(s => s.trim()).filter(Boolean);
    if (exclude.length) entries = entries.filter(x => !exclude.includes(x.author));
    const out = get('out');
    const fs = require('fs');
    if (out) fs.writeFileSync(out, JSON.stringify(entries, null, 2), 'utf8');
    const authors = {};
    for (const x of entries) authors[x.author || '(empty)'] = (authors[x.author || '(empty)'] || 0) + 1;
    console.log(JSON.stringify({ count: entries.length, authors, out: out || null }, null, 2));
  })().catch(e => { console.error('ERR', e.message); process.exit(1); });
}
