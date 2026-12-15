#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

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

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function writeAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, file);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.brief) throw new Error('缺少 --brief 参数');
  const brief = JSON.parse(fs.readFileSync(args.brief, 'utf8'));
  const date = brief.date || new Date().toISOString().slice(0, 10);
  const items = (brief.items || []).filter(i => i.title || i.what_happened);
  const failures = brief.failures || [];

  const cards = items.map((it, i) => `
      <article class="card">
        <div class="head"><span class="num">${String(i + 1).padStart(2, '0')}</span>
          <span class="account">${esc(it.account || '未知公众号')}</span></div>
        <h2>${esc(it.title || '')}</h2>
        <dl>
          <dt>发生了什么</dt><dd>${esc(it.what_happened || '—')}</dd>
          <dt>相比此前新增</dt><dd>${esc(it.whats_new || '—')}</dd>
          <dt>为何值得关注</dt><dd>${esc(it.why_matters || '—')}</dd>
        </dl>
        ${it.url ? `<a class="link" href="${esc(it.url)}" target="_blank" rel="noopener">阅读原文 →</a>` : ''}
      </article>`).join('');

  const failHtml = failures.length ? `
    <section class="failures">
      <h2>抓取 / 入库异常（${failures.length}）</h2>
      <ul>${failures.map(f => `<li>${esc(f.account || '')} ${esc(f.title || '')}：${esc(f.error || '')}</li>`).join('')}</ul>
      <p class="note">以上条目未读取到正文，未生成摘要。</p>
    </section>` : '';

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>新增信息简报 ${esc(date)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin:0; background:#f4f6f8; color:#1a2230;
    font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
    line-height:1.7; }
  .page { width:750px; max-width:100%; margin:0 auto; background:#fff; padding:40px 40px 60px; }
  header { border-bottom:3px solid #1f6feb; padding-bottom:20px; margin-bottom:28px; }
  .kicker { color:#1f6feb; font-size:14px; font-weight:700; letter-spacing:2px; }
  h1 { font-size:34px; margin:8px 0 6px; }
  .meta { color:#6b7785; font-size:14px; }
  .stats { display:flex; gap:12px; margin:20px 0 8px; }
  .stat { flex:1; background:#f0f5ff; border-radius:10px; padding:12px; text-align:center; }
  .stat b { display:block; font-size:26px; color:#1f6feb; }
  .stat span { font-size:13px; color:#6b7785; }
  .card { border:1px solid #e3e8ef; border-radius:12px; padding:22px; margin-bottom:18px; }
  .head { display:flex; align-items:center; gap:10px; margin-bottom:8px; }
  .num { background:#1f6feb; color:#fff; border-radius:6px; padding:2px 9px; font-size:13px; font-weight:700; }
  .account { color:#6b7785; font-size:14px; }
  h2 { font-size:20px; margin:6px 0 14px; }
  dl { margin:0; }
  dt { font-weight:700; color:#1f6feb; font-size:14px; margin-top:12px; }
  dd { margin:4px 0 0; }
  .link { display:inline-block; margin-top:16px; color:#1f6feb; text-decoration:none; font-size:14px; }
  .failures { margin-top:30px; border-top:1px solid #e3e8ef; padding-top:18px; }
  .failures h2 { color:#b42318; }
  .failures ul { padding-left:20px; font-size:14px; }
  .note { color:#6b7785; font-size:13px; }
  footer { margin-top:36px; padding-top:16px; border-top:1px solid #e3e8ef;
    color:#98a2b3; font-size:12px; text-align:center; }
</style>
</head>
<body>
<div class="page">
  <header>
    <div class="kicker">新增信息简报</div>
    <h1>${esc(date)}</h1>
    <div class="meta">来源：微信公众号定时同步 · 由 ima 知识库归档</div>
  </header>
  <div class="stats">
    <div class="stat"><b>${items.length}</b><span>精选条目</span></div>
    <div class="stat"><b>${failures.length}</b><span>异常条目</span></div>
    <div class="stat"><b>${(brief.past_7_days_titles || []).length}</b><span>近 7 日已收录</span></div>
  </div>
  ${cards || '<p>本次没有需要推荐的新增内容。</p>'}
  ${failHtml}
  <footer>生成时间 ${esc(brief.generated_at || '')}</footer>
</div>
</body>
</html>
`;

  const out = args.out || args.brief.replace(/\.json$/, '.html');
  writeAtomic(out, html);
  console.log(JSON.stringify({ ok: true, out, items: items.length, failures: failures.length }, null, 2));
}

try { main(); } catch (e) {
  console.error(JSON.stringify({ ok: false, error: e.message }, null, 2));
  process.exit(1);
}
