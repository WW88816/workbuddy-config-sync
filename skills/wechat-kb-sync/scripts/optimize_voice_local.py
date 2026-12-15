#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
本地封装：用更长参考音频克隆 flow_01_ex 音色，并与现有 flow_02_turbo 音色
各生成一份试听，便于用户对比。所有凭证/VoiceId/URL 仅在脚本内处理，
终端只输出非敏感状态（文件大小、成功与否）。
"""
import base64
import shutil
from pathlib import Path

from tencentcloud.common import credential
from tencentcloud.trtc.v20190722 import trtc_client, models

CRED = Path("C:/Users/Administrator/.config/tencentcloud")
DL = Path("E:/WorkBuddy/Claw/downloads")
TMP_VOICE = CRED / "huzi_voice_id_ex.txt"
OLD_VOICE = CRED / "huzi_voice_id.txt"
TEXT = "其实现在的汽车品牌都在讲故事，它们讲的故事，其实都是给投资人听的。"
SDK_APP_ID = 1600175825


def cred_obj():
    return credential.Credential(
        (CRED / "secret_id").read_text(encoding="utf-8").strip(),
        (CRED / "secret_key").read_text(encoding="utf-8").strip(),
    )


def synth(c, voice_id, model, out):
    v = models.Voice()
    v.VoiceId = voice_id
    v.Speed = 1.0
    v.Volume = 5
    f = models.AudioFormat()
    f.Format = "mp3"
    f.SampleRate = 24000
    req = models.TextToSpeechRequest()
    req.Text = TEXT
    req.Voice = v
    req.SdkAppId = SDK_APP_ID
    req.AudioFormat = f
    req.Language = "zh"
    req.Model = model
    r = c.TextToSpeech(req)
    audio = base64.b64decode(r.Audio) if isinstance(r.Audio, str) else r.Audio
    out.write_bytes(audio)
    return len(audio), getattr(r, "TotalDurationMs", 0)


def main():
    c = trtc_client.TrtcClient(cred_obj(), "ap-guangzhou")

    # 1) 现有 turbo 音色试听（对比基准）
    if OLD_VOICE.exists():
        vid_turbo = OLD_VOICE.read_text(encoding="utf-8").strip()
        try:
            n, ms = synth(c, vid_turbo, "flow_02_turbo", DL / "huzi-compare-turbo.mp3")
            print(f"[turbo-60s] 试听生成: {n} bytes / {ms} ms")
        except Exception as e:
            print(f"[turbo-60s] 失败: {type(e).__name__}")

    # 2) 用 120 秒音频克隆 flow_01_ex 音色
    audio_path = DL / "胡子音色参考样本_120s_16k.wav"
    if not audio_path.exists():
        print("[clone-ex] 参考音频不存在，跳过")
        return
    req = models.VoiceCloneRequest()
    req.SdkAppId = SDK_APP_ID
    req.VoiceName = "huzi_ex_120s"
    req.PromptAudio = base64.b64encode(audio_path.read_bytes()).decode("ascii")
    req.Language = "zh"
    req.Model = "flow_01_ex"
    req.PreviewText = TEXT
    try:
        r = c.VoiceClone(req)
    except Exception as e:
        print(f"[clone-ex] 克隆失败: {type(e).__name__} {str(e)[:120]}")
        return
    vid_ex = getattr(r, "VoiceId", "") or ""
    if not vid_ex:
        print("[clone-ex] 未返回 VoiceId，跳过")
        return
    TMP_VOICE.write_text(vid_ex, encoding="utf-8")
    print("[clone-ex] 克隆成功，VoiceId 已本地保存")

    # 3) 新音色试听
    try:
        n, ms = synth(c, vid_ex, "flow_01_ex", DL / "huzi-compare-ex.mp3")
        print(f"[ex-120s] 试听生成: {n} bytes / {ms} ms")
    except Exception as e:
        print(f"[ex-120s] 合成失败: {type(e).__name__} {str(e)[:120]}")


if __name__ == "__main__":
    main()
