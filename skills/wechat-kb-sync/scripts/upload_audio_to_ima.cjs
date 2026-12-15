#!/usr/bin/env node
'use strict';

// 把清单中的 mp3 逐篇上传回 ima 知识库（media_type=15 录音）。
// 流程：预检 → 重名检查 → create_media → COS 上传 → add_knowledge，成功后写断点。

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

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

function runNode(script, args) {
  return execFileSync(process.execPath, [script, ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
}

function api(imaApi, apiPath, body) {
  const raw = runNode(imaApi, [apiPath, JSON.stringify(body)]);
  let resp;
  try { resp = JSON.parse(raw); } catch (e) { throw new Error(`${apiPath} 返回非 JSON: ${raw.slice(0, 300)}`); }
  if (resp.code !== 0) throw new Error(`${apiPath} 失败: code=${resp.code} msg=${resp.msg || ''}`);
  return resp.data || {};
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.manifest) throw new Error('缺少 --manifest 参数');
  const manifest = JSON.parse(fs.readFileSync(args.manifest, 'utf8'));
  const settings = JSON.parse(fs.readFileSync(args.settings || path.join(SKILL_DIR, 'config', 'settings.json'), 'utf8'));
  const imaSkillDir = path.resolve(settings.ima_skill_dir || 'E:/WorkBuddyData/skills/ima-skill');
  const imaApi = path.join(imaSkillDir, 'ima_api.cjs');
  const preflight = path.join(imaSkillDir, 'knowledge-base', 'scripts', 'preflight-check.cjs');
  const cosUpload = path.join(imaSkillDir, 'knowledge-base', 'scripts', 'cos-upload.cjs');
  const kbId = args['kb-id'] || settings.knowledge_base_id;
  const folderId = args['folder-id'] || settings.folder_id || kbId;
  const statePath = args.state || path.join(SKILL_DIR, 'state', 'audio_uploaded.json');
  let state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8')) : { uploaded: {} };
  state.uploaded = state.uploaded || {};

  const report = { date: manifest.date, kb_id: kbId, total: 0, uploaded: 0, skipped: 0, failed: [] };
  const articles = manifest.articles || [];
  report.total = articles.length;

  for (const a of articles) {
    const key = a.id || a.mp3;
    if (state.uploaded[key]) { report.skipped++; continue; }
    try {
      if (!fs.existsSync(a.mp3) || fs.statSync(a.mp3).size === 0) throw new Error('mp3 不存在或为空');

      let pre;
      try { pre = JSON.parse(runNode(preflight, ['--file', a.mp3])); }
      catch (e) { throw new Error(`预检失败: ${e.message}`); }
      if (pre.pass === false) throw new Error(`预检未通过: ${pre.reason || ''}`);
      const fileSize = Number(pre.file_size);
      const contentType = pre.content_type || 'audio/mpeg';
      const mediaType = Number(pre.media_type || 15);

      let fileName = path.basename(a.mp3);
      const dupBody = { params: [{ name: fileName, media_type: mediaType }], knowledge_base_id: kbId, folder_id: folderId };
      const dup = api(imaApi, 'openapi/wiki/v1/check_repeated_names', dupBody);
      const repeated = (dup.results || []).some(r => r.is_repeated);
      if (repeated) {
        const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
        fileName = fileName.replace(/\.mp3$/i, '') + '_' + stamp + '.mp3';
      }

      const created = api(imaApi, 'openapi/wiki/v1/create_media', {
        file_name: fileName,
        file_size: fileSize,
        content_type: contentType,
        knowledge_base_id: kbId,
        file_ext: 'mp3',
      });
      const cred = created.cos_credential || {};
      if (!created.media_id || !cred.cos_key) throw new Error('create_media 未返回 media_id/cos_key');

      runNode(cosUpload, [
        '--file', a.mp3,
        '--secret-id', String(cred.secret_id || ''),
        '--secret-key', String(cred.secret_key || ''),
        '--token', String(cred.token || ''),
        '--bucket', String(cred.bucket_name || ''),
        '--region', String(cred.region || ''),
        '--cos-key', String(cred.cos_key),
        '--content-type', contentType,
        '--start-time', String(cred.start_time || ''),
        '--expired-time', String(cred.expired_time || ''),
        '--timeout', '300000',
      ]);

      api(imaApi, 'openapi/wiki/v1/add_knowledge', {
        media_type: mediaType,
        media_id: created.media_id,
        title: fileName,
        knowledge_base_id: kbId,
        folder_id: folderId,
        file_info: { cos_key: cred.cos_key, file_size: fileSize, file_name: fileName },
      });

      state.uploaded[key] = { media_id: created.media_id, title: fileName, uploaded_at: new Date().toISOString(), account: a.account, url: a.url };
      writeJsonAtomic(statePath, state);
      report.uploaded++;
      console.log(`已上传: ${fileName}`);
    } catch (e) {
      report.failed.push({ id: key, title: a.title, file: a.mp3, error: e.message });
      console.error(`失败: ${a.title || key} -> ${e.message}`);
    }
  }

  const outPath = args.out || path.join(SKILL_DIR, 'state', `audio_upload_${manifest.date}.json`);
  writeJsonAtomic(outPath, report);
  console.log(JSON.stringify({ ok: true, report: outPath, total: report.total, uploaded: report.uploaded, skipped: report.skipped, failed: report.failed.length }, null, 2));
}

try { main(); } catch (e) {
  console.error(JSON.stringify({ ok: false, error: e.message }, null, 2));
  process.exit(1);
}
