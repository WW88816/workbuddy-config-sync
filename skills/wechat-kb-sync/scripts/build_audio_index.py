#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""为已生成的 MP3 音频生成可点击播放的本地 HTML 索引页。"""
import argparse
from pathlib import Path
from html import escape


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--audio-dir", required=True)
    p.add_argument("--out", default="")
    args = p.parse_args()
    root = Path(args.audio_dir)
    out = Path(args.out) if args.out else root / "index.html"
    files = sorted([f for f in root.rglob("*.mp3")], key=lambda x: str(x).lower())
    groups = {}
    for f in files:
        rel = f.relative_to(root)
        acc = rel.parts[0] if len(rel.parts) > 1 else "未分类"
        groups.setdefault(acc, []).append(rel)

    lines = [
        "<!DOCTYPE html><html lang='zh-CN'><head><meta charset='utf-8'>",
        "<meta name='viewport' content='width=device-width,initial-scale=1'>",
        "<title>公众号文章音频</title><style>",
        "body{margin:0;background:#f4f6f8;color:#1a2230;font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;line-height:1.6}",
        ".page{max-width:900px;margin:0 auto;background:#fff;padding:32px 36px}",
        "h1{font-size:28px;margin:0 0 8px}h2{font-size:19px;color:#1f6feb;margin:28px 0 10px;border-bottom:2px solid #e3e8ef;padding-bottom:6px}",
        ".meta{color:#6b7785;font-size:14px;margin-bottom:20px}",
        ".item{padding:10px 0;border-bottom:1px solid #eef1f5}.name{font-size:14px;margin-bottom:6px}",
        "audio{width:100%;height:36px}footer{margin-top:30px;color:#98a2b3;font-size:12px}",
        "</style></head><body><div class='page'><h1>公众号文章音频</h1>",
        f"<div class='meta'>共 {len(files)} 个音频 · 点击播放</div>",
    ]
    for acc in sorted(groups):
        lines.append(f"<h2>{escape(acc)}（{len(groups[acc])}）</h2>")
        for rel in sorted(groups[acc]):
            href = str(rel).replace("\\", "/")
            name = rel.stem
            lines.append(
                f"<div class='item'><div class='name'>{escape(name)}</div>"
                f"<audio controls preload='none' src='{escape(href)}'></audio></div>"
            )
    lines.append("<footer>由 wechat-kb-sync 生成</footer></div></body></html>")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(lines), encoding="utf-8")
    print(f"索引已生成: {out} · 音频 {len(files)} 个")


if __name__ == "__main__":
    main()
