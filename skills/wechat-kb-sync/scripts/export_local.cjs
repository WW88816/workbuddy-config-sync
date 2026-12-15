#!/usr/bin/env node
'use strict';

// 把公众号文章导出为本地 Markdown 文档：从档案索引重新抓取正文，
// 每篇一个 .md 文件，并生成总索引 README.md。支持断点续传、并发限速与已有 AI 摘要合并。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
  const { UA_WX, fetchListText, parseMarkdownList } = require('./wechat_list.cjs');
  const { fetchHanfengList, extractArticleDiv, stripTags: stripHanfengTags } = require('./hanfeng_list.cjs');

const SKILL_DIR = path.resolve(__dirname, '..');
const CONFIG_DIR = path.join(SKILL_DIR, 'config');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    if (key === 'all') out.all = true;
    else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) out[key] = argv[++i];
    else out[key] = true;
  }
  return out;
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

function extractByClass(html, cls) {
  const re = new RegExp(`<div[^>]*\\bclass=["'][^"']*\\b${cls}\\b[^"']*["'][^>]*>`, 'i');
  const m = re.exec(html);
  if (!m) return '';
  let depth = 0, i = m.index;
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

async function httpGet(url, timeout, ua) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': ua || UA, 'Accept-Language': 'zh-CN,zh;q=0.9' },
      redirect: 'follow', signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    let text = buf.toString('utf8');
    if (/charset=["']?(gb2312|gbk|gb18030)/i.test(text.slice(0, 2000))) {
      try { text = new TextDecoder('gbk').decode(buf); } catch (_) { /* keep utf8 */ }
    }
    return text;
  } finally { clearTimeout(timer); }
}

function idOf(url) {
  return crypto.createHash('sha256').update(String(url || '')).digest('hex').slice(0, 16);
}

function safeName(s) {
  return String(s || '').replace(/[\\/:*?"<>|\r\n\t]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60) || 'untitled';
}

function writeAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, file);
}

function loadSummaries(dir) {
  const byId = new Map(), byUrl = new Map(), byTitle = new Map();
  if (!dir || !fs.existsSync(dir)) return { byId, byUrl, byTitle };
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.json'))) {
    try {
      const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      for (const a of (d.articles || [])) {
        const s = String(a.summary || '').trim();
        if (!s) continue;
        if (a.id) byId.set(a.id, s);
        if (a.url) byUrl.set(a.url, s);
        if (a.source_url) byUrl.set(a.source_url, s);
        if (a.title) byTitle.set(a.title, s);
      }
    } catch (_) { /* skip malformed */ }
  }
  return { byId, byUrl, byTitle };
}

function findSummary(sums, url, sourceUrl, title) {
  return sums.byId.get(idOf(url)) || sums.byId.get(idOf(sourceUrl)) ||
    sums.byUrl.get(url) || sums.byUrl.get(sourceUrl) ||
    sums.byTitle.get(title) || '';
}

async function mapLimit(items, limit, delayMs, fn) {
  const results = new Array(items.length);
  let idx = 0;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i], i);
      if (delayMs > 0) await sleep(delayMs);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length || 1)) }, worker));
  return results;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const settings = JSON.parse(fs.readFileSync(args.settings || path.join(CONFIG_DIR, 'settings.json'), 'utf8'));
  const accountsCfg = JSON.parse(fs.readFileSync(args.accounts || path.join(CONFIG_DIR, 'accounts.json'), 'utf8'));
  const outDir = path.resolve(args['out-dir'] || path.join(SKILL_DIR, 'local-docs'));
  const limit = args.limit ? Number(args.limit) : 0;
  const concurrency = Number(args.concurrency || 4);
  const delayMs = Number(args.delay || 200);
  const timeout = Number(args.timeout || settings.fetch_timeout_ms || 20000);
  const sums = loadSummaries(args['summaries-dir']);

  const wanted = args.account ? String(args.account).split(',').map(s => s.trim()).filter(Boolean) : null;
  const accounts = (accountsCfg.accounts || []).filter(a => a.enabled !== false && (!wanted || wanted.includes(a.name)));
  if (!accounts.length) throw new Error('没有匹配的启用账号');

  const indexCache = new Map();
  const all = [];
  for (const acc of accounts) {
    const src = acc.source || {};
    const type = (src.type || '').toLowerCase();

    if (type === 'hanfeng_list') {
      let list = indexCache.get('hanfeng:' + (src.base_url || 'default'));
      if (!list) {
        list = await fetchHanfengList({
          baseUrl: src.base_url || 'http://hanfeng1918.com/lukewen',
          totalPages: Number(src.pages || 0),
          timeout,
        });
        indexCache.set('hanfeng:' + (src.base_url || 'default'), list);
      }
      const minDate = String(src.min_date || '');
      const authors = (src.authors || []).map(s => String(s).trim()).filter(Boolean);
      const excludes = (src.exclude_authors || []).map(s => String(s).trim()).filter(Boolean);
      for (const x of list) {
        if (minDate && x.date < minDate) continue;
        if (authors.length && !authors.includes(x.author)) continue;
        if (excludes.includes(x.author)) continue;
        if (args.date && x.date !== args.date) continue;
        all.push({
          account: acc.name, title: x.title, date: x.date,
          archiveUrl: x.url, excerpt: x.excerpt, author: x.author,
          sourceType: 'hanfeng',
        });
      }
      continue;
    }

    if (type === 'archive_index') {
      let index = indexCache.get(src.index_url);
      if (!index) {
        const text = await httpGet(src.index_url, timeout);
        index = JSON.parse(text).articles || [];
        indexCache.set(src.index_url, index);
      }
      const base = String(src.base_url || 'https://jiyichengzai.com').replace(/\/$/, '');
      const bucket = src.source_bucket || '';
      for (const x of index) {
        if (!x?.urlPath) continue;
        if (bucket && !(x.sourceBuckets || []).includes(bucket)) continue;
        if (src.include_paid === false && x.isPaid) continue;
        const date = String(x.date || '').slice(0, 10);
        if (args.date && date !== args.date) continue;
        all.push({
          account: acc.name, title: x.title || '', date,
          archiveUrl: base + x.urlPath, excerpt: x.excerpt || '',
        });
      }
      continue;
    }

    if (type === 'wechat_list') {
      if (!src.list_url) throw new Error(`账号 ${acc.name} 缺少 list_url`);
      const text = await fetchListText(src.list_url, timeout);
      const excludes = (src.exclude_authors || []).map(s => String(s).trim()).filter(Boolean);
      for (const x of parseMarkdownList(text)) {
        if (excludes.includes(x.author)) continue;
        if (args.date && x.date !== args.date) continue;
        all.push({
          account: acc.name, title: x.title, date: x.date,
          sourceUrl: x.url, excerpt: x.excerpt, author: x.author,
          sourceType: 'wechat',
        });
      }
    }
  }
  all.sort((a, b) => b.date.localeCompare(a.date));
  const targets = limit > 0 ? all.slice(0, limit) : all;

  const report = { started_at: new Date().toISOString(), account_filter: wanted || 'all', date_filter: args.date || 'all', total: targets.length, exported: [], skipped: [], failed: [] };

  await mapLimit(targets, concurrency, delayMs, async (item) => {
    const isWx = item.sourceType === 'wechat';
    const isHf = item.sourceType === 'hanfeng';
    const itemUrl = isWx ? item.sourceUrl : item.archiveUrl;
    const year = (item.date || 'unknown').slice(0, 4);
    const rel = path.join(item.account, year, `${item.date || 'undated'}_${safeName(item.title)}_${idOf(itemUrl).slice(0, 8)}.md`);
    const file = path.join(outDir, rel);
    if (fs.existsSync(file) && fs.statSync(file).size > 0) { report.skipped.push(rel); return; }
    try {
      const html = await httpGet(itemUrl, timeout, isWx ? UA_WX : undefined);
      const bodyCls = isWx ? 'rich_media_content' : 'article-content';
      const bodyHtml = isHf ? extractArticleDiv(html) : extractByClass(html, bodyCls);
      let content = isHf ? stripHanfengTags(bodyHtml) : stripTags(bodyHtml);
      // 纯视频/音频文章在微信原文中没有 rich_media_content 文字正文，降级保存归档简介
      const noTextBody = isWx && !content;
      const paidNoBody = isHf && !content;
      if (noTextBody) content = String(item.excerpt || '').trim() || '（原文为视频或无文字正文，已无可抓取的文字内容；请查看上方原文链接。）';
      if (paidNoBody) content = '（该文为汉风站会员专享内容，公开页无正文；请查看上方档案页。）';
      if (!content) throw new Error(`未解析到正文容器 ${bodyCls}`);
      const title = (isWx || isHf)
        ? item.title
        : (decodeEntities(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] || '').trim() || item.title);
      const sourceUrl = isWx ? item.sourceUrl : isHf ? '' : decodeEntities(
        /<aside[^>]*class=["'][^"']*article-wechat-link[^"']*["'][^>]*>[\s\S]{0,800}?<a[^>]+href=["'](https?:\/\/mp\.weixin\.qq\.com\/[^"']+)["']/i.exec(html)?.[1] || ''
      ).trim();
      const summary = findSummary(sums, itemUrl, sourceUrl, title);
      const lines = [
        `# ${title}`, '',
        '| 字段 | 值 |', '| --- | --- |',
        `| 公众号 | ${item.account} |`,
        `| 发布时间 | ${item.date} |`,
        `| 原文链接 | ${sourceUrl ? `[微信原文](${sourceUrl})` : '无（档案页未标注微信原文）'} |`,
      ];
      if (isWx) {
        if (item.author) lines.push(`| 文章作者 | ${item.author} |`);
        lines.push('| 归档来源 | 苏生不惑公众号文章归档列表 |');
        if (noTextBody) lines.push('| 正文类型 | 视频/无文字正文，以下为归档简介 |');
      } else if (isHf) {
        if (item.author) lines.push(`| 文章作者 | ${item.author} |`);
        lines.push('| 档案页 | [汉风1918 归档页](' + item.archiveUrl + ') |');
        lines.push('| 归档来源 | 汉风1918 卢克文文章聚合页 |');
        if (paidNoBody) lines.push('| 正文类型 | 会员专享，公开页无正文 |');
      } else {
        lines.push(`| 档案页 | [${item.archiveUrl}](${item.archiveUrl}) |`);
      }
      lines.push('');
      if (summary) lines.push('## AI 摘要', '', summary, '');
      lines.push('## 正文', '', content, '');
      writeAtomic(file, lines.join('\n'));
      report.exported.push(rel);
    } catch (e) {
      report.failed.push({ file: rel, url: itemUrl, error: e.message });
    }
  });

  // 生成总索引：扫描磁盘上所有已落盘文档，避免单账号运行覆盖其他账号索引
  const groups = new Map();
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (ent.name.endsWith('.md') && ent.name !== 'README.md') {
        const rel = path.relative(outDir, p);
        const acc = rel.split(path.sep)[0];
        if (!groups.has(acc)) groups.set(acc, []);
        groups.get(acc).push(rel);
      }
    }
  };
  if (fs.existsSync(outDir)) walk(outDir);
  let indexedCount = 0;
  for (const rels of groups.values()) indexedCount += rels.length;
  const indexLines = [`# 公众号文章本地文档索引`, '', `索引生成时间：${report.started_at}`, `索引文章总数：${indexedCount}；本次目标：${targets.length}；本次成功：${report.exported.length}；本次跳过（已存在）：${report.skipped.length}；本次失败：${report.failed.length}`, ''];
  for (const [acc, rels] of [...groups.entries()].sort()) {
    indexLines.push(`## ${acc}（${rels.length}）`, '');
    rels.sort().reverse();
    for (const rel of rels) {
      const name = path.basename(rel, '.md');
      indexLines.push(`- [${name}](${rel.split(path.sep).join('/')})`);
    }
    indexLines.push('');
  }
  if (report.failed.length) {
    indexLines.push('## 抓取失败', '');
    for (const f of report.failed) indexLines.push(`- ${f.error}：${f.url}`);
    indexLines.push('');
  }
  writeAtomic(path.join(outDir, 'README.md'), indexLines.join('\n'));
  const reportName = wanted && wanted.length === 1 ? `export-report-${wanted[0]}.json` : 'export-report.json';
  const reportFile = path.join(outDir, reportName);
  writeAtomic(reportFile, JSON.stringify(report, null, 2));

  console.log(JSON.stringify({
    ok: true, out_dir: outDir, total: targets.length, indexed: indexedCount,
    exported: report.exported.length, skipped: report.skipped.length, failed: report.failed.length,
    report: reportFile,
  }, null, 2));
}

main().catch(e => {
  console.error(JSON.stringify({ ok: false, error: e.message }, null, 2));
  process.exit(1);
});
