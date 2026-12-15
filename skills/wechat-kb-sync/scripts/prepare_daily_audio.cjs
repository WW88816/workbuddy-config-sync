#!/usr/bin/env node
'use strict';

// 将候选文章（含正文）准备为可 TTS 的 Markdown 文档与音频清单。
// 复用 text_to_audio_tencent.py 的 --date / --docs-dir 批量入口。

const fs = require('fs');
const path = require('path');

const SKILL_DIR = path.resolve(__dirname, '..');
const DEFAULT_DOCS = 'E:/WorkBuddy/Claw/wechat-articles-docs';
const DEFAULT_AUDIO = 'E:/WorkBuddy/Claw/wechat-articles-audio';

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

function safeName(s) {
  return String(s || '').replace(/[\\/:*?"<>|\r\n\t]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.candidates) throw new Error('缺少 --candidates 参数');
  const date = args.date || new Date().toISOString().slice(0, 10);
  const candidates = JSON.parse(fs.readFileSync(args.candidates, 'utf8'));
  const docsDir = path.resolve(args['docs-dir'] || DEFAULT_DOCS);
  const audioDir = path.resolve(args['audio-dir'] || DEFAULT_AUDIO);
  const manifestPath = args.manifest || path.join(SKILL_DIR, 'state', `audio_manifest_${date}.json`);
  const year = date.slice(0, 4);

  const articles = [];
  const skipped = [];
  for (const a of (candidates.articles || [])) {
    const content = String(a.content || '').trim();
    if (!a.fetch_ok || !content) {
      skipped.push({ id: a.id, title: a.title, reason: '无正文，不生成音频' });
      continue;
    }
    const account = safeName(a.account || '未分类');
    const title = safeName(a.title || a.id);
    const base = `${date}_${title}_${a.id}`;
    const mdPath = path.join(docsDir, account, year, base + '.md');
    const mp3Path = path.join(audioDir, account, year, base + '.mp3');

    fs.mkdirSync(path.dirname(mdPath), { recursive: true });
    if (!fs.existsSync(mdPath) || fs.statSync(mdPath).size === 0) {
      const sourceUrl = a.source_url || a.url || '';
      const isWechat = /mp\.weixin\.qq\.com\/s/.test(sourceUrl);
      const md = [
        `# ${a.title || ''}`,
        '',
        '| 字段 | 值 |',
        '| --- | --- |',
        `| 公众号 | ${a.account || ''} |`,
        `| 发布时间 | ${a.publish_time || date} |`,
        `| 原文链接 | ${isWechat ? `[${sourceUrl}](${sourceUrl})` : '无（档案页未标注微信原文）'} |`,
        `| 档案页 | [${a.url || ''}](${a.url || ''}) |`,
        '',
        '## 正文',
        '',
        content,
        '',
      ].join('\n');
      fs.writeFileSync(mdPath, md, 'utf8');
    }
    articles.push({
      id: a.id,
      account: a.account || '',
      title: a.title || '',
      url: a.url || '',
      publish_time: a.publish_time || '',
      md: mdPath,
      mp3: mp3Path,
      date,
    });
  }

  const manifest = {
    date,
    generated_at: new Date().toISOString(),
    docs_dir: docsDir,
    audio_dir: audioDir,
    count: articles.length,
    articles,
    skipped,
  };
  writeJsonAtomic(manifestPath, manifest);
  console.log(JSON.stringify({
    ok: true,
    out: manifestPath,
    date,
    articles: articles.length,
    skipped: skipped.length,
    next: `python text_to_audio_tencent.py --docs-dir "${docsDir}" --out-dir "${audioDir}" --date ${date} --model flow_02_turbo`,
  }, null, 2));
}

try { main(); } catch (e) {
  console.error(JSON.stringify({ ok: false, error: e.message }, null, 2));
  process.exit(1);
}
