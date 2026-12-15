#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
腾讯云 TTS 批量合成（支持声音克隆音色）。

凭证路径（本机）：
  C:/Users/Administrator/.config/tencentcloud/secret_id
  C:/Users/Administrator/.config/tencentcloud/secret_key

用法：
  # 1) 用胡子 16k 参考音频克隆音色（需要 TRTC SdkAppId）
  python text_to_audio_tencent.py --sdk-app-id 1400000000 \
      --clone-audio "E:/WorkBuddy/Claw/downloads/2030 登月倒计时，美国为什么急了？_胡子原声_16k.wav"

  # 2) 单句试听（--voice-id 为上一步返回的 VoiceId）
  python text_to_audio_tencent.py --voice-id <VoiceId> \
      --text "其实现在的汽车品牌都在讲故事。" --test-out E:/WorkBuddy/Claw/downloads/huzi-tx-test.mp3

  # 3) 批量合成文章
  python text_to_audio_tencent.py --voice-id <VoiceId> \
      --docs-dir E:/WorkBuddy/Claw/wechat-articles-docs \
      --out-dir E:/WorkBuddy/Claw/wechat-articles-audio --account 卢克文工作室 --limit 1
"""

import argparse
import base64
import os
import re
import sys
import time
from pathlib import Path

try:
    from tencentcloud.common import credential
    from tencentcloud.common.exception.tencent_cloud_sdk_exception import TencentCloudSDKException
    from tencentcloud.tts.v20190823 import tts_client, models as tts_models
    from tencentcloud.trtc.v20190722 import trtc_client, models as trtc_models
except ImportError:
    sys.exit("缺少腾讯云 SDK，请运行: python -m pip install tencentcloud-sdk-python")

CRED_DIR = Path("C:/Users/Administrator/.config/tencentcloud")
VOICE_ID_FILE = CRED_DIR / "huzi_voice_id.txt"
REGION = "ap-guangzhou"
# 新版 TRTC TextToSpeech 单次上限 2000 字；克隆音色走 Voice.VoiceId
MAX_CHARS_PER_SEGMENT = 900
RETRY = 3


def parse_args():
    p = argparse.ArgumentParser(description="腾讯云 TTS 批量合成（胡子音色）")
    p.add_argument("--sdk-app-id", type=int, default=0, help="TRTC SdkAppId（声音克隆必需）")
    p.add_argument("--clone-audio", default="", help="参考音频路径（16k mono wav，6-180 秒），提交声音克隆")
    p.add_argument("--clone-name", default="huzi_lukewen", help="克隆音色名称（字母数字下划线）")
    p.add_argument("--voice-id", default="", help="合成使用的 VoiceId；留空则读取已保存的 huzi_voice_id.txt")
    p.add_argument("--docs-dir", default="", help="Markdown 文档根目录")
    p.add_argument("--out-dir", default="", help="音频输出根目录")
    p.add_argument("--account", default="", help="只处理指定公众号（逗号分隔）")
    p.add_argument("--date", default="", help="只处理指定日期 YYYY-MM-DD")
    p.add_argument("--limit", type=int, default=0, help="最多处理 N 篇（0 表示全部）")
    p.add_argument("--shard-index", type=int, default=0, help="并行分片序号（从 0 开始）")
    p.add_argument("--shard-total", type=int, default=1, help="并行分片总数（1 表示不分片）")
    p.add_argument("--max-chars", type=int, default=0, help="每篇最多朗读字符数（0 表示全文）")
    p.add_argument("--text", default="", help="单句试听文本")
    p.add_argument("--test-out", default="", help="单句试听输出 mp3 路径")
    p.add_argument("--speed", type=float, default=1.0, help="语速 0.5 到 3.0，默认1.0")
    p.add_argument("--volume", type=int, default=5, help="音量 0 到 10，默认5")
    p.add_argument("--delay", type=float, default=0.3, help="每段之间等待秒数")
    p.add_argument("--model", default="flow_02_turbo", help="TTS模型：flow_02_turbo(当前原音色，默认) / flow_01_ex(优化版，用户反馈不如原版，勿用)")
    return p.parse_args()


def load_credential():
    sid = os.environ.get("TENCENTCLOUD_SECRET_ID", "").strip()
    skey = os.environ.get("TENCENTCLOUD_SECRET_KEY", "").strip()
    sid_file = CRED_DIR / "secret_id"
    skey_file = CRED_DIR / "secret_key"
    if not sid and sid_file.exists():
        sid = sid_file.read_text(encoding="utf-8").strip()
    if not skey and skey_file.exists():
        skey = skey_file.read_text(encoding="utf-8").strip()
    if not sid or not skey:
        missing = []
        if not sid:
            missing.append("SecretId")
        if not skey:
            missing.append("SecretKey")
        sys.exit("缺少凭证: " + ", ".join(missing) + f"。请写入 {CRED_DIR}/secret_id 和 secret_key")
    return credential.Credential(sid, skey)


def client_tts(cred):
    return tts_client.TtsClient(cred, REGION)


def client_trtc(cred):
    return trtc_client.TrtcClient(cred, REGION)


def do_clone(cred, args):
    audio = Path(args.clone_audio)
    if not audio.exists():
        sys.exit(f"参考音频不存在: {audio}")
    if not args.sdk_app_id:
        sys.exit("声音克隆需要 --sdk-app-id（TRTC 应用的 SdkAppId）")
    data = audio.read_bytes()
    if len(data) > 8 * 1024 * 1024:
        sys.exit(f"参考音频 {len(data)} 字节过大，请截取 60 秒以内 16k mono wav")
    req = trtc_models.VoiceCloneRequest()
    req.SdkAppId = args.sdk_app_id
    req.VoiceName = args.clone_name
    req.PromptAudio = base64.b64encode(data).decode("ascii")
    req.Language = "zh"
    req.Model = args.model
    try:
        resp = client_trtc(cred).VoiceClone(req)
    except TencentCloudSDKException as e:
        sys.exit(f"声音克隆失败: {e.get_code()} {e.get_message()}")
    voice_id = getattr(resp, "VoiceId", "") or ""
    if not voice_id:
        sys.exit("声音克隆未返回 VoiceId，原始响应: " + str(resp))
    CRED_DIR.mkdir(parents=True, exist_ok=True)
    VOICE_ID_FILE.write_text(voice_id.strip(), encoding="utf-8")
    print(f"克隆成功，VoiceId = {voice_id}")
    print(f"已保存到 {VOICE_ID_FILE}")
    return voice_id


def resolve_voice_id(arg_voice_id):
    vid = (arg_voice_id or "").strip()
    if not vid and VOICE_ID_FILE.exists():
        vid = VOICE_ID_FILE.read_text(encoding="utf-8").strip()
    return vid


def synth_text(client, text, voice_id, args):
    """用新版 TRTC TextToSpeech 合成单段，返回 mp3 字节。

    克隆音色必须用这一套接口：Voice.VoiceId 传克隆 ID。旧版 tts.TextToVoice
    的 VoiceType/FastVoiceType 都不认克隆音色，会静默用默认女声。
    """
    voice = trtc_models.Voice()
    voice.VoiceId = voice_id
    voice.Speed = args.speed
    voice.Volume = args.volume
    fmt = trtc_models.AudioFormat()
    fmt.Format = "mp3"
    fmt.SampleRate = 24000
    req = trtc_models.TextToSpeechRequest()
    req.Text = text
    req.Voice = voice
    req.SdkAppId = args.sdk_app_id
    req.AudioFormat = fmt
    req.Language = "zh"
    req.Model = args.model
    last = None
    for attempt in range(RETRY):
        try:
            resp = client.TextToSpeech(req)
            audio = resp.Audio
            if audio:
                if isinstance(audio, str):
                    return base64.b64decode(audio)
                return audio
            last = RuntimeError("空音频响应")
        except TencentCloudSDKException as e:
            last = e
        except Exception as e:
            last = e
        time.sleep(args.delay * (attempt + 1) + 0.5)
    raise RuntimeError(f"合成失败（重试 {RETRY} 次）: {last}")


def clean_text(md_text):
    body = md_text.split("## 正文", 1)
    text = body[1] if len(body) > 1 else md_text
    lines = []
    for line in text.splitlines():
        s = line.strip()
        if not s or s.startswith("|") or s.startswith("#"):
            continue
        # 归档占位提示不是正文，不朗读
        if "会员专享内容，公开页无正文" in s or "原文为视频或无文字正文" in s:
            continue
        if re.match(r"^(公众号|发布时间|原文链接|档案页|文章作者|归档来源)\s*[|：:]", s):
            continue
        s = re.sub(r"\[([^\]]+)\]\(https?://[^)]+\)", r"\1", s)
        s = re.sub(r"https?://\S+", "", s)
        s = s.replace("**", "").replace("*", "").replace("`", "")
        if s:
            lines.append(s)
    text = "\n".join(lines)
    # 仅剩标点或空白时视为无可朗读正文，避免 TTS 返回空音频响应。
    if not re.search(r"[\u4e00-\u9fffA-Za-z0-9]", text):
        return ""
    return text


def split_segments(text, max_chars):
    parts = re.split(r"(?<=[。！？!?；;])|\n+", text)
    segments, buf = [], ""
    for part in parts:
        part = part.strip()
        if not part:
            continue
        if len(buf) + len(part) + 1 <= max_chars:
            buf = buf + ("\n" if buf else "") + part
        else:
            if buf:
                segments.append(buf)
            if len(part) <= max_chars:
                buf = part
            else:
                for i in range(0, len(part), max_chars):
                    segments.append(part[i:i + max_chars])
                buf = ""
    if buf:
        segments.append(buf)
    return segments


def main():
    args = parse_args()
    cred = load_credential()

    if args.clone_audio:
        do_clone(cred, args)
        return

    voice_id = resolve_voice_id(args.voice_id)
    if not voice_id:
        sys.exit("未指定 --voice-id，且未找到已保存的 VoiceId。请先运行声音克隆或传入 --voice-id")
    tts = client_trtc(cred)  # 克隆音色必须用 TRTC TextToSpeech，不是旧版 tts.TextToVoice
    if not args.sdk_app_id:
        args.sdk_app_id = 1600175825

    if args.text:
        out = Path(args.test_out) if args.test_out else Path("E:/WorkBuddy/Claw/downloads/huzi-tx-test.mp3")
        out.parent.mkdir(parents=True, exist_ok=True)
        audio = synth_text(tts, args.text, voice_id, args)
        out.write_bytes(audio)
        print(f"试听已生成: {out} ({len(audio)} 字节, VoiceId={voice_id})")
        return

    if not args.docs_dir or not args.out_dir:
        sys.exit("批量合成需要 --docs-dir 与 --out-dir")

    docs, out = Path(args.docs_dir), Path(args.out_dir)
    accounts = [a.strip() for a in args.account.split(",") if a.strip()] if args.account else []
    files = []
    for md in docs.rglob("*.md"):
        if md.name == "README.md":
            continue
        rel = md.relative_to(docs)
        parts = rel.parts
        acc = parts[0] if len(parts) > 1 else ""
        if accounts and acc not in accounts:
            continue
        if args.date and args.date not in md.name:
            continue
        target = out / rel.with_suffix(".mp3")
        if target.exists() and target.stat().st_size > 0:
            continue
        files.append((md, target))
    if args.limit > 0:
        files = files[:args.limit]
    if args.shard_total > 1:
        if not 0 <= args.shard_index < args.shard_total:
            sys.exit(f"分片序号必须在 0 到 {args.shard_total - 1} 之间")
        files = files[args.shard_index::args.shard_total]
    print(f"待合成 {len(files)} 篇，分片 {args.shard_index}/{args.shard_total}，VoiceId={voice_id}", flush=True)

    ok, failed = 0, []
    for i, (md, target) in enumerate(files, 1):
        print(f"[{i}/{len(files)}] {md.relative_to(docs)}", flush=True)
        try:
            text = clean_text(md.read_text(encoding="utf-8"))
            if args.max_chars > 0:
                text = text[:args.max_chars]
            if not text.strip():
                raise RuntimeError("正文为空")
            segs = split_segments(text, MAX_CHARS_PER_SEGMENT)
            target.parent.mkdir(parents=True, exist_ok=True)
            tmp = str(target) + ".part"
            with open(tmp, "wb") as f:
                for idx, seg in enumerate(segs, 1):
                    f.write(synth_text(tts, seg, voice_id, args))
                    print(f"    段落 {idx}/{len(segs)} 完成", flush=True)
                    time.sleep(args.delay)
            os.replace(tmp, target)
            ok += 1
            print(f"    -> {target}", flush=True)
        except Exception as e:
            failed.append({"file": str(md), "error": str(e)})
            print(f"    失败: {e}", flush=True)
    print(f"完成：成功 {ok}，失败 {len(failed)}", flush=True)
    for f in failed[:20]:
        print(" ", f, flush=True)


if __name__ == "__main__":
    main()
