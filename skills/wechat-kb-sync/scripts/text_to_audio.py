#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把 wechat-kb-sync 导出的本地 Markdown 文档批量合成为 MP3 音频。

依赖：pip install edge-tts （微软 Edge 在线语音，中文自然度较好，无需 ffmpeg）
用法示例：
  python text_to_audio.py --docs-dir E:/WorkBuddy/Claw/wechat-articles-docs \
      --out-dir E:/WorkBuddy/Claw/wechat-articles-audio --limit 1
  python text_to_audio.py --docs-dir ... --out-dir ... --account 人间罗盘 --voice zh-CN-YunyangNeural
"""

import argparse
import asyncio
import os
import re
import sys
from pathlib import Path

try:
    import edge_tts
except ImportError:
    sys.exit("缺少 edge-tts，请先运行: python -m pip install edge-tts")

DEFAULT_VOICE = "zh-CN-XiaoxiaoNeural"
MAX_CHARS_PER_SEGMENT = 900  # 每段合成字符上限，控制单次请求长度


def parse_args():
    p = argparse.ArgumentParser(description="Markdown 文档批量转 MP3")
    p.add_argument("--docs-dir", required=True, help="导出的 Markdown 文档根目录")
    p.add_argument("--out-dir", required=True, help="音频输出根目录")
    p.add_argument("--account", default="", help="只处理指定公众号（逗号分隔）")
    p.add_argument("--date", default="", help="只处理指定日期 YYYY-MM-DD")
    p.add_argument("--limit", type=int, default=0, help="最多处理 N 篇（0 表示全部）")
    p.add_argument("--voice", default=DEFAULT_VOICE, help="edge-tts 语音名称")
    p.add_argument("--rate", default="+0%", help="语速，如 +10%% / -10%%")
    p.add_argument("--volume", default="+0%", help="音量，如 +10%%")
    p.add_argument("--max-chars", type=int, default=0, help="每篇最多朗读字符数（0 表示全文）")
    p.add_argument("--retry", type=int, default=3, help="每段合成失败重试次数")
    p.add_argument("--delay", type=float, default=0.5, help="每段之间等待秒数，降低限流风险")
    return p.parse_args()


def clean_text(md_text):
    """从 Markdown 提取正文：去掉元信息表格、标题标记、链接 URL、空行等。"""
    body = md_text.split("## 正文", 1)
    text = body[1] if len(body) > 1 else md_text
    # 去掉残留的标题行与表格行
    lines = []
    for line in text.splitlines():
        s = line.strip()
        if not s:
            continue
        if s.startswith("|") or s.startswith("#"):
            continue
        if re.match(r"^(公众号|发布时间|原文链接|档案页)\s*[|：:]", s):
            continue
        # 去掉 markdown 链接，保留锚文本；去掉裸 URL
        s = re.sub(r"\[([^\]]+)\]\(https?://[^)]+\)", r"\1", s)
        s = re.sub(r"https?://\S+", "", s)
        s = s.replace("**", "").replace("*", "").replace("`", "")
        if s:
            lines.append(s)
    return "\n".join(lines)


def split_segments(text, max_chars):
    """按句子/换行切分为不超过 max_chars 的片段。"""
    # 以句末标点和换行作为切分边界，保留分隔符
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
                # 超长单句再按字符切分
                for i in range(0, len(part), max_chars):
                    segments.append(part[i:i + max_chars])
                buf = ""
    if buf:
        segments.append(buf)
    return segments


async def synth_segment(text, voice, rate, volume, retry, delay):
    """合成单个片段，返回 mp3 字节；失败重试。"""
    last_err = None
    for attempt in range(retry):
        try:
            communicate = edge_tts.Communicate(text, voice, rate=rate, volume=volume)
            chunks = []
            async for chunk in communicate.stream():
                if chunk["type"] == "audio":
                    chunks.append(chunk["data"])
            if chunks:
                return b"".join(chunks)
            last_err = RuntimeError("空音频流")
        except Exception as e:
            last_err = e
        await asyncio.sleep(delay * (attempt + 1))
    raise RuntimeError(f"合成失败（重试 {retry} 次）: {last_err}")


async def synth_article(md_path, out_path, args):
    text = clean_text(md_path.read_text(encoding="utf-8"))
    if args.max_chars > 0:
        text = text[:args.max_chars]
    if not text.strip():
        raise RuntimeError("正文为空")
    segments = split_segments(text, MAX_CHARS_PER_SEGMENT)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = str(out_path) + ".part"
    with open(tmp, "wb") as f:
        for idx, seg in enumerate(segments, 1):
            audio = await synth_segment(seg, args.voice, args.rate, args.volume, args.retry, args.delay)
            f.write(audio)
            print(f"    段落 {idx}/{len(segments)} 完成", flush=True)
            await asyncio.sleep(args.delay)
    os.replace(tmp, out_path)
    return len(segments)


async def main():
    args = parse_args()
    docs = Path(args.docs_dir)
    out = Path(args.out_dir)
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
    print(f"待合成 {len(files)} 篇，语音 {args.voice}", flush=True)
    ok, failed = 0, []
    for i, (md, target) in enumerate(files, 1):
        print(f"[{i}/{len(files)}] {md.relative_to(docs)}", flush=True)
        try:
            n = await synth_article(md, target, args)
            print(f"    -> {target} ({n} 段)", flush=True)
            ok += 1
        except Exception as e:
            failed.append({"file": str(md), "error": str(e)})
            print(f"    失败: {e}", flush=True)
    print(f"完成：成功 {ok}，失败 {len(failed)}", flush=True)
    if failed:
        print("失败清单：", flush=True)
        for f in failed[:20]:
            print(" ", f, flush=True)


if __name__ == "__main__":
    asyncio.run(main())
