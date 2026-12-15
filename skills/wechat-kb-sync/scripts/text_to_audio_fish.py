#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
用 Fish Audio 的「胡子」男声音色把本地 Markdown 文档合成为 MP3。

音色：卢克文经典配音（胡子哥，卢克文工作室御用配音员），reference_id = 6c0a9dcba4d64db18fa4f39919ca53ea
说明：用户口中的「胡子」= 卢克文工作室配音员胡子哥，对应音色「卢克文经典配音」；
      Fish Audio 上另有同名「胡子」(89cd...) 与「胡子哥」(a5b1.../2922...) 均为其他作者的音色，不是卢克文这位。
API：POST https://api.fish.audio/v1/tts
凭证：从环境变量 FISH_API_KEY 读取，或从 C:/Users/Administrator/.config/fish/api_key 读取
模型：默认 s2.1-pro-free（免费，用于测试/开发）；可改 s2.1-pro（付费，更高质量）

用法：
  python text_to_audio_fish.py --docs-dir ... --out-dir ... --limit 1
  python text_to_audio_fish.py --docs-dir ... --out-dir ... --account 人间罗盘 --model s2.1-pro
"""

import argparse
import asyncio
import json
import os
import sys
from pathlib import Path

import aiohttp

# 复用同目录 text_to_audio.py 的文本处理函数
sys.path.insert(0, str(Path(__file__).parent))
from text_to_audio import clean_text, split_segments  # noqa: E402

HUIZI_REFERENCE_ID = "6c0a9dcba4d64db18fa4f39919ca53ea"  # 卢克文经典配音（胡子哥）
API_URL = "https://api.fish.audio/v1/tts"
KEY_FILE = Path("C:/Users/Administrator/.config/fish/api_key")


def parse_args():
    p = argparse.ArgumentParser(description="Fish Audio 胡子音色：Markdown 转 MP3")
    p.add_argument("--docs-dir", required=True)
    p.add_argument("--out-dir", required=True)
    p.add_argument("--account", default="")
    p.add_argument("--date", default="")
    p.add_argument("--limit", type=int, default=0)
    p.add_argument("--reference-id", default=HUIZI_REFERENCE_ID, help="音色 ID，默认卢克文经典配音（胡子哥）")
    p.add_argument("--model", default="s2.1-pro-free", help="s2.1-pro-free（免费）/ s2.1-pro（付费）")
    p.add_argument("--text", default="", help="直接合成指定文本（用于试听，不走文档）")
    p.add_argument("--test-out", default="", help="配合 --text 指定输出 mp3 路径")
    p.add_argument("--max-chars", type=int, default=0)
    p.add_argument("--retry", type=int, default=3)
    p.add_argument("--delay", type=float, default=1.0)
    p.add_argument("--concurrency", type=int, default=2)
    return p.parse_args()


def get_api_key():
    key = os.environ.get("FISH_API_KEY", "").strip()
    if not key and KEY_FILE.exists():
        key = KEY_FILE.read_text(encoding="utf-8").strip()
    if not key:
        sys.exit(
            "缺少 Fish Audio API Key。请设置环境变量 FISH_API_KEY，"
            f"或写入 {KEY_FILE}（从 https://fish.audio/ 账户页获取）。"
        )
    return key


async def synth_segment(session, text, api_key, args):
    payload = {
        "text": text,
        "reference_id": args.reference_id,
        "format": "mp3",
    }
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
        "model": args.model,
    }
    last_err = None
    for attempt in range(args.retry):
        try:
            async with session.post(API_URL, headers=headers, json=payload,
                                    timeout=aiohttp.ClientTimeout(total=120)) as resp:
                body = await resp.read()
                if resp.status == 200 and body:
                    return body
                last_err = RuntimeError(f"HTTP {resp.status}: {body[:300].decode('utf-8', 'replace')}")
        except Exception as e:
            last_err = e
        await asyncio.sleep(args.delay * (attempt + 1))
    raise RuntimeError(f"合成失败（重试 {args.retry} 次）: {last_err}")


async def synth_article(session, md_path, out_path, api_key, args):
    text = clean_text(md_path.read_text(encoding="utf-8"))
    if args.max_chars > 0:
        text = text[:args.max_chars]
    if not text.strip():
        raise RuntimeError("正文为空")
    segments = split_segments(text, 900)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = str(out_path) + ".part"
    with open(tmp, "wb") as f:
        for idx, seg in enumerate(segments, 1):
            audio = await synth_segment(session, seg, api_key, args)
            f.write(audio)
            print(f"    段落 {idx}/{len(segments)} 完成", flush=True)
            await asyncio.sleep(args.delay)
    os.replace(tmp, out_path)
    return len(segments)


async def main():
    args = parse_args()
    api_key = get_api_key()

    connector = aiohttp.TCPConnector(limit=args.concurrency)
    async with aiohttp.ClientSession(connector=connector) as session:
        if args.text:
            out = Path(args.test_out) if args.test_out else Path(args.out_dir) / "fish-test.mp3"
            out.parent.mkdir(parents=True, exist_ok=True)
            audio = await synth_segment(session, args.text, api_key, args)
            out.write_bytes(audio)
            print(f"试听音频已生成: {out} ({len(audio)} bytes)")
            return

        docs = Path(args.docs_dir)
        out_root = Path(args.out_dir)
        accounts = [a.strip() for a in args.account.split(",") if a.strip()] if args.account else []
        files = []
        for md in docs.rglob("*.md"):
            if md.name == "README.md":
                continue
            rel = md.relative_to(docs)
            acc = rel.parts[0] if len(rel.parts) > 1 else ""
            if accounts and acc not in accounts:
                continue
            if args.date and args.date not in md.name:
                continue
            target = out_root / rel.with_suffix(".mp3")
            if target.exists() and target.stat().st_size > 0:
                continue
            files.append((md, target))
        if args.limit > 0:
            files = files[:args.limit]

        print(f"待合成 {len(files)} 篇 · 音色 reference_id={args.reference_id} · 模型 {args.model}", flush=True)
        ok, failed = 0, []
        for i, (md, target) in enumerate(files, 1):
            print(f"[{i}/{len(files)}] {md.relative_to(docs)}", flush=True)
            try:
                n = await synth_article(session, md, target, api_key, args)
                print(f"    -> {target} ({n} 段)", flush=True)
                ok += 1
            except Exception as e:
                failed.append({"file": str(md), "error": str(e)})
                print(f"    失败: {e}", flush=True)
        print(f"完成：成功 {ok}，失败 {len(failed)}", flush=True)
        for f in failed[:20]:
            print(" ", f, flush=True)


if __name__ == "__main__":
    asyncio.run(main())
