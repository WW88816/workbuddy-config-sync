#!/usr/bin/env node
'use strict';

// 从汉风1918（hanfeng1918.com/baijia/*.html）批量抓取正文，生成与 candidates 相同结构的 JSON，
// 供 prepare_daily_audio.cjs → text_to_audio_tencent.py → upload_audio_to_ima.cjs 使用。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SKILL_DIR = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) out[a.slice(2)] = argv[++i];
    else out[a.slice(2)] = true;
  }
  return out;
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function decodeEntities(s) {
  return String(s)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)));
}

function stripTags(html) {
  return decodeEntities(html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|h[1-6])>/gi, '\n').replace(/<[^>]+>/g, ''))
    .replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

function extract(html) {
  const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
  const rawTitle = decodeEntities(stripTags(titleMatch ? titleMatch[1] : ''));
  const dateMatch = rawTitle.match(/\|(\d{4}-\d{2}-\d{2})/);
  const publishTime = dateMatch ? dateMatch[1] : '';
  let title = rawTitle.split('|')[0].trim();
  const og = html.match(/<meta\s+property="og:title"\s+content="([^"]*)"/i);
  if (og) title = decodeEntities(stripTags(og[1])).trim() || title;

  const article = html.match(/<article\s+class="article-content"[^>]*>([\s\S]*?)<\/article>/i);
  if (!article) throw new Error('未找到 article.article-content');
  let inner = article[1];
  const cut = inner.search(/<span\s+id="wshop/);
  if (cut > 0) inner = inner.slice(0, cut);
  const paras = [...inner.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map(m => stripTags(m[1])).filter(Boolean);
  let content = paras.join('\n');
  if (!content) content = stripTags(inner);
  if (content.length < 50) throw new Error(`正文过短（${content.length} 字），疑似付费墙或无正文`);
  return { title, publish_time: publishTime, content };
}

function extractFromApi(obj) {
  const title = decodeEntities(stripTags((obj.title && obj.title.rendered) || '')).split('|')[0].trim();
  const publish_time = String(obj.date || '').slice(0, 10);
  const body = (obj.content && obj.content.rendered) || '';
  const paras = [...body.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map(m => stripTags(m[1])).filter(Boolean);
  const content = paras.join('\n') || stripTags(body);
  if (content.length < 50) throw new Error(`REST API 正文过短（${content.length} 字）`);
  return { title, publish_time, content };
}

async function fetchOne(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally { clearTimeout(timer); }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.urls) throw new Error('缺少 --urls 参数（JSON 数组文件）');
  const date = args.date || new Date().toISOString().slice(0, 10);
  const limit = Number(args.limit || 0);
  const delay = Number(args.delay || 300);
  const timeoutMs = Number(args.timeout || 60000);
  let urls = JSON.parse(fs.readFileSync(args.urls, 'utf8'));
  if (!Array.isArray(urls)) urls = urls.urls || [];
  if (limit > 0) urls = urls.slice(0, limit);

  const result = { date, kind: 'hanfeng1918', fetched_at: new Date().toISOString(), articles: [], failures: [] };
  for (let i = 0; i < urls.length; i++) {
    const url = urls[i];
    const id = crypto.createHash('sha256').update(url).digest('hex').slice(0, 16);
    try {
      let item;
      let source = 'page';
      try {
        item = extract(await fetchOne(url, timeoutMs));
      } catch (pageErr) {
        const m = String(url).match(/\/(\d+)\.html/);
        if (!m) throw pageErr;
        const raw = await fetchOne(`http://hanfeng1918.com/wp-json/wp/v2/posts/${m[1]}`, timeoutMs);
        let obj;
        try { obj = JSON.parse(raw); } catch (e) { throw new Error(`${pageErr.message}; REST API 返回非 JSON`); }
        if (!obj || !obj.content || !obj.content.rendered) throw new Error(`${pageErr.message}; REST API 无正文`);
        item = extractFromApi(obj);
        source = 'rest_api';
      }
      const { title, publish_time, content } = item;
      result.articles.push({
        id, account: '卢克文工作室', title, url, source_url: url,
        publish_time, date: publish_time || date, date_source: publish_time ? 'source' : 'assumed',
        fetch_ok: true, content, source,
      });
      console.log(`[${i + 1}/${urls.length}] OK [${source}] ${title} (${content.length} 字)`);
    } catch (e) {
      result.failures.push({ account: '卢克文工作室', title: '', url, error: e.message });
      console.log(`[${i + 1}/${urls.length}] FAIL ${url} -> ${e.message}`);
    }
    if (delay > 0) await new Promise(r => setTimeout(r, delay));
  }

  const out = args.out || path.join(SKILL_DIR, 'state', `candidates_hanfeng_${date}.json`);
  writeJsonAtomic(out, result);
  console.log(JSON.stringify({ ok: true, out, articles: result.articles.length, failures: result.failures.length }, null, 2));
}

main().catch(e => { console.error(JSON.stringify({ ok: false, error: e.message }, null, 2)); process.exit(1); });
