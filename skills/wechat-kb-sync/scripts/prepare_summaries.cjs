#!/usr/bin/env node
'use strict';

// 生成「每篇文章 AI 摘要」任务文件：从任意含 articles[] 的候选 JSON 提取逐篇正文摘录，
// 由 Agent 填写 summary 字段后用 render_summaries.cjs 渲染。支持分批填写与断点续传。

const fs = require('fs');
const path = require('path');

const SKILL_DIR = path.resolve(__dirname, '..');
const CONFIG_DIR = path.join(SKILL_DIR, 'config');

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

function main() {
  const args = parseArgs(process.argv.slice(2));
  const settings = JSON.parse(fs.readFileSync(args.settings || path.join(CONFIG_DIR, 'settings.json'), 'utf8'));
  if (!args.articles) throw new Error('缺少 --articles 参数');

  const candidates = JSON.parse(fs.readFileSync(args.articles, 'utf8'));
  const date = args.date || candidates.date || new Date().toISOString().slice(0, 10);
  const stateDir = path.resolve(SKILL_DIR, settings.state_dir || 'state');
  const summaryDir = path.join(stateDir, 'summaries');
  const excerptLen = Number(args['excerpt-chars'] || settings.summary_excerpt_chars || 3000);

  // 合并已填写的摘要，便于分批处理和重跑不丢结果
  const existingById = new Map();
  const existingPath = args.existing || path.join(summaryDir, `${date}.json`);
  if (fs.existsSync(existingPath)) {
    try {
      const old = JSON.parse(fs.readFileSync(existingPath, 'utf8'));
      for (const a of (old.articles || [])) {
        const key = a.id || a.url;
        if (key && String(a.summary || '').trim()) existingById.set(key, String(a.summary).trim());
      }
    } catch (_) { /* 忽略损坏的旧文件 */ }
  }

  const failures = (candidates.failures || []).map(f => ({
    account: f.account || '',
    title: f.title || '',
    url: f.url || '',
    error: f.error || '',
  }));

  const articles = [];
  for (const a of (candidates.articles || [])) {
    const id = a.id || a.url;
    const content = String(a.content || '');
    const item = {
      id,
      account: a.account || '',
      title: a.title || '',
      url: a.url || '',
      source_url: a.source_url || '',
      publish_time: a.publish_time || '',
      content_excerpt: content.slice(0, excerptLen),
      content_truncated: content.length > excerptLen,
      fetch_ok: Boolean(a.fetch_ok),
      summary: existingById.get(id) || '',
    };
    if (!item.fetch_ok || !item.content_excerpt.trim()) {
      failures.push({
        account: item.account,
        title: item.title,
        url: item.url,
        error: '未读取到正文，不生成摘要',
      });
    } else {
      articles.push(item);
    }
  }

  const task = {
    date,
    generated_at: new Date().toISOString(),
    source: path.resolve(args.articles),
    excerpt_chars: excerptLen,
    count: articles.length,
    instructions: [
      '请为 articles[] 中每一篇填写 summary 字段：用 2-4 句话概括核心事实与观点，不照抄标题，不推测正文未提及的内容。',
      '摘要优先保留新增事实、数据、结论与条件变化；观点性内容注明这是原文作者立场。',
      '正文未抓取成功的文章已移入 failures，严禁根据标题补写摘要。',
      '可分批填写；重跑本脚本并带 --existing <json> 会保留已填写的 summary。',
      '完成后运行 render_summaries.cjs 渲染 HTML。',
    ],
    articles,
    failures,
  };

  const out = args.out || path.join(summaryDir, `${date}.json`);
  writeJsonAtomic(out, task);
  console.log(JSON.stringify({
    ok: true,
    out,
    articles: articles.length,
    filled: articles.filter(a => a.summary).length,
    failures: failures.length,
    next: '请逐篇填写 summary 字段，再运行 render_summaries.cjs',
  }, null, 2));
}

try { main(); } catch (e) {
  console.error(JSON.stringify({ ok: false, error: e.message }, null, 2));
  process.exit(1);
}
