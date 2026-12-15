#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SKILL_DIR = path.resolve(__dirname, '..');
const CONFIG_DIR = path.join(SKILL_DIR, 'config');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    if (key === 'dry-run') out[key] = true;
    else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) out[key] = argv[++i];
    else out[key] = true;
  }
  return out;
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function sleepSync(ms) {
  const sab = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(sab), 0, 0, ms);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const settingsFile = args.settings || path.join(CONFIG_DIR, 'settings.json');
  const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  const articlesFile = args.articles;
  if (!articlesFile) throw new Error('缺少 --articles 参数（fetch_articles.cjs 的输出文件）');
  const candidates = JSON.parse(fs.readFileSync(articlesFile, 'utf8'));
  const allArticles = candidates.articles || [];
  if (!allArticles.length) {
    console.log(JSON.stringify({ ok: true, imported: 0, message: '本次无新增文章，跳过入库。' }, null, 2));
    return;
  }

  const kbId = settings.knowledge_base_id || '';
  const folderId = settings.folder_id || kbId;
  if (!kbId) throw new Error('settings.json 的 knowledge_base_id 未配置。请先调用 openapi/wiki/v1/search_knowledge_base 获取并让用户选择目标知识库。');

  const imaDir = path.resolve(settings.ima_skill_dir || 'E:/WorkBuddyData/skills/ima-skill');
  const apiScript = path.join(imaDir, 'ima_api.cjs');
  if (!fs.existsSync(apiScript)) throw new Error(`找不到 ima-skill 脚本: ${apiScript}`);

  const stateDir = path.resolve(SKILL_DIR, settings.state_dir || 'state');
  const seenFile = path.join(stateDir, 'seen.json');
  const reportFile = path.join(stateDir, `import_results_${candidates.date || 'undated'}.json`);
  const seen = fs.existsSync(seenFile) ? JSON.parse(fs.readFileSync(seenFile, 'utf8')) : { seen: {} };
  seen.seen = seen.seen || {};

  const articles = allArticles.filter(a => !seen.seen[a.id]);
  if (!articles.length) {
    console.log(JSON.stringify({ ok: true, imported: 0, message: '候选文章均已在 seen.json 中，跳过重复入库。' }, null, 2));
    return;
  }

  const batches = chunk(articles, 10);
  if (args['dry-run']) {
    console.log(JSON.stringify({ ok: true, dry_run: true, kb_id: kbId, folder_id: folderId, pending: articles.length, batches: batches.map(b => b.map(a => a.url)) }, null, 2));
    return;
  }

  const existing = fs.existsSync(reportFile) ? JSON.parse(fs.readFileSync(reportFile, 'utf8')) : {};
  const report = {
    date: candidates.date || '', kb_id: kbId, folder_id: folderId,
    batches: Array.isArray(existing.batches) ? existing.batches : [],
    imported: Array.isArray(existing.imported) ? existing.imported : [],
    failed: [],
  };
  const checkpoint = () => {
    writeJsonAtomic(reportFile, report);
    writeJsonAtomic(seenFile, seen);
  };
  checkpoint();

  const delayMs = Number(args.delay || 0) || 0;
  let consecutiveFailures = 0;
  for (let bi = 0; bi < batches.length; bi++) {
    const batch = batches[bi];
    const body = { knowledge_base_id: kbId, folder_id: folderId, urls: batch.map(a => a.url) };
    let resp = null;
    let lastError = '';
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const stdout = execFileSync(process.execPath, [apiScript, 'openapi/wiki/v1/import_urls', JSON.stringify(body)], {
          encoding: 'utf8', maxBuffer: 10 * 1024 * 1024, windowsHide: true,
        });
        resp = JSON.parse(stdout);
        if (resp.code !== 0) throw new Error(`code=${resp.code}, msg=${resp.msg || ''}`);
        lastError = '';
        break;
      } catch (e) {
        lastError = (e.stderr || e.stdout || e.message || '').toString().trim();
        if (attempt < 3) sleepSync(attempt * 500);
      }
    }
    if (!resp || resp.code !== 0) {
      consecutiveFailures++;
      report.failed.push({ batch: bi + 1, urls: batch.map(a => a.url), error: lastError || '未知错误' });
      console.error(JSON.stringify({ progress: `${bi + 1}/${batches.length}`, batch_failed: true, error: lastError }));
      checkpoint();
      if (delayMs) sleepSync(delayMs);
      if (consecutiveFailures >= 5) {
        report.failed.push({ error: '连续 5 批失败，提前终止', stopped_at_batch: bi + 1 });
        break;
      }
      continue;
    }
    consecutiveFailures = 0;

    const results = resp.results || resp.data?.results || {};
    for (const a of batch) {
      const r = results[a.url] || {};
      if (r.ret_code === 0) {
        report.imported.push({ url: a.url, id: a.id, media_id: r.media_id || '' });
        seen.seen[a.id] = { url: a.url, title: a.title, date: candidates.date || '', imported_at: new Date().toISOString(), media_id: r.media_id || '' };
      } else {
        report.failed.push({ url: a.url, title: a.title, ret_code: r.ret_code ?? null, msg: r.msg || '未知错误' });
      }
    }
    report.batches.push({ urls: batch.map(a => a.url), code: resp.code });
    checkpoint();
    if (delayMs) sleepSync(delayMs);
    if ((bi + 1) % 10 === 0 || bi + 1 === batches.length) {
      console.log(JSON.stringify({ progress: `${bi + 1}/${batches.length}`, imported: report.imported.length, failed: report.failed.length }));
    }
  }

  console.log(JSON.stringify({ ok: report.failed.length === 0, report: reportFile, imported: report.imported.length, failed: report.failed.length, failures: report.failed.slice(0, 20) }, null, 2));
  if (report.failed.length) process.exitCode = 1;
}

try { main(); } catch (e) {
  console.error(JSON.stringify({ ok: false, error: e.message }, null, 2));
  process.exit(1);
}
