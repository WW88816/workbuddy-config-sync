#!/usr/bin/env node
'use strict';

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

function dayDiff(dateStr, target) {
  const a = new Date(target + 'T00:00:00');
  const b = new Date(dateStr + 'T00:00:00');
  if (isNaN(b.getTime())) return 999;
  return Math.round((a - b) / 86400000);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const settings = JSON.parse(fs.readFileSync(args.settings || path.join(CONFIG_DIR, 'settings.json'), 'utf8'));
  if (!args.articles) throw new Error('缺少 --articles 参数');
  const candidates = JSON.parse(fs.readFileSync(args.articles, 'utf8'));
  const date = args.date || candidates.date || new Date().toISOString().slice(0, 10);
  const stateDir = path.resolve(SKILL_DIR, settings.state_dir || 'state');
  const briefDir = path.join(stateDir, 'briefs');
  const lookback = Number(settings.lookback_days || 7);
  const excerptLen = 600;

  const past = [];
  if (fs.existsSync(briefDir)) {
    for (const f of fs.readdirSync(briefDir).filter(x => /^\d{4}-\d{2}-\d{2}\.json$/.test(x))) {
      const d = f.replace(/\.json$/, '');
      if (d === date || dayDiff(d, date) > lookback) continue;
      try {
        const b = JSON.parse(fs.readFileSync(path.join(briefDir, f), 'utf8'));
        for (const item of (b.items || [])) past.push({ date: d, title: item.title || '', url: item.url || '' });
      } catch (_) { /* skip malformed brief */ }
    }
  }

  const items = (candidates.articles || []).map(a => ({
    account: a.account || '',
    title: a.title || '',
    url: a.url || '',
    publish_time: a.publish_time || '',
    content_excerpt: String(a.content || '').slice(0, excerptLen),
    fetch_ok: Boolean(a.fetch_ok),
    what_happened: '',
    whats_new: '',
    why_matters: '',
  }));

  const failures = (candidates.failures || []).map(f => ({
    account: f.account || '', title: f.title || '', url: f.url || '', error: f.error || '',
  }));

  const brief = {
    date,
    generated_at: new Date().toISOString(),
    past_7_days_titles: past,
    max_items: Number(settings.max_brief_items || 5),
    rules: [
      '合并同一事件的重复报道',
      '与 past_7_days_titles 比较，无新增事实的条目删除',
      '优先保留新增事实、独立实测、反对意见和重要条件变化',
      '最多保留 max_items 条',
      'fetch_ok=false 的文章移入 failures，不根据标题补写摘要',
    ],
    items,
    failures,
  };

  const out = args.out || path.join(briefDir, `${date}.json`);
  writeJsonAtomic(out, brief);
  console.log(JSON.stringify({ ok: true, out, items: items.length, failures: failures.length, past_titles: past.length, next: '请编辑该 JSON 填写 what_happened / whats_new / why_matters，再运行 render_html.cjs' }, null, 2));
}

try { main(); } catch (e) {
  console.error(JSON.stringify({ ok: false, error: e.message }, null, 2));
  process.exit(1);
}
