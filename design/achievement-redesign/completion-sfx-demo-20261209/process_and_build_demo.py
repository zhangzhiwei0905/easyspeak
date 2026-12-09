#!/usr/bin/env python3
"""Post-process ElevenLabs completion SFX candidates (v2 & v3), compute waveforms, and build demo.html."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile

import numpy as np

from generate_demo_sfx import VARIANTS as V2_VARIANTS
from generate_v3_sfx import V3_VARIANTS

DEMO_DIR = Path(__file__).resolve().parent
ROOT = DEMO_DIR.parents[2]
BASELINE_MP3 = ROOT / "web/public/audio/completion-20261110.mp3"
NOTES_FILE = DEMO_DIR / "listening_notes.json"


def probe_duration(path: Path) -> float:
    out = subprocess.check_output(
        [
            "ffprobe", "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=nw=1:nk=1",
            str(path),
        ],
        text=True,
    ).strip()
    return round(float(out), 3)


def measure_volume(path: Path) -> tuple[float, float]:
    res = subprocess.run(
        ["ffmpeg", "-i", str(path), "-af", "volumedetect", "-f", "null", "-"],
        capture_output=True,
        text=True,
        check=True,
    )
    mean_m = re.search(r"mean_volume:\s*([-\d.]+)\s*dB", res.stderr)
    max_m = re.search(r"max_volume:\s*([-\d.]+)\s*dB", res.stderr)
    mean_db = float(mean_m.group(1)) if mean_m else -30.0
    max_db = float(max_m.group(1)) if max_m else -6.0
    return mean_db, max_db


def compute_waveform_bars(path: Path, n_bars: int = 64) -> list[float]:
    raw_pcm = subprocess.check_output(
        ["ffmpeg", "-v", "error", "-i", str(path), "-f", "s16le", "-ac", "1", "-ar", "22050", "-"],
    )
    samples = np.frombuffer(raw_pcm, dtype=np.int16).astype(np.float32) / 32768.0
    if len(samples) == 0:
        return [0.1] * n_bars
    chunks = np.array_split(np.abs(samples), n_bars)
    bars = np.array([
        0.55 * float(np.sqrt(np.mean(c ** 2))) + 0.45 * float(np.max(c))
        if len(c) > 0 else 0.0
        for c in chunks
    ])
    peak = float(bars.max()) or 1.0
    norm = np.clip(bars / peak, 0.06, 1.0)
    return [round(float(x), 3) for x in norm]


def process_variant(
    variant: dict,
    *,
    base_dir: Path,
    url_prefix: str,
    model_tag: str,
    max_duration: float,
    reprocess: bool = False,
) -> dict:
    slug = variant["slug"]
    raw_path = base_dir / "raw" / f"{slug}.mp3"
    proc_path = base_dir / "processed" / f"{slug}.mp3"
    prov_dir = base_dir / "provenance"
    assert raw_path.exists(), f"Missing raw file: {raw_path}"

    if reprocess or not proc_path.exists():
        proc_path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory() as tmp:
            trimmed_wav = Path(tmp) / f"{slug}-trimmed.wav"
            trim_filter = (
                "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.005,"
                "areverse,"
                "silenceremove=start_periods=1:start_threshold=-52dB:start_silence=0.05,"
                "areverse,"
                f"atrim=duration={max_duration:.2f}"
            )
            subprocess.run(
                ["ffmpeg", "-y", "-v", "error", "-i", str(raw_path), "-af", trim_filter, str(trimmed_wav)],
                check=True,
            )
            trimmed_dur = probe_duration(trimmed_wav)
            mean_db, max_db = measure_volume(trimmed_wav)

            gain_db = min(-15.5 - mean_db, 4.5 - max_db)
            fade_start = max(0.0, trimmed_dur - 0.07)
            final_filter = (
                f"volume={gain_db:.2f}dB,"
                f"alimiter=limit=-1.2dB:attack=2:release=40:level=disabled,"
                f"afade=t=out:st={fade_start:.4f}:d=0.07"
            )
            subprocess.run(
                [
                    "ffmpeg", "-y", "-v", "error", "-i", str(trimmed_wav),
                    "-af", final_filter,
                    "-c:a", "libmp3lame", "-b:a", "128k", "-ar", "44100",
                    str(proc_path),
                ],
                check=True,
            )

        proc_dur = probe_duration(proc_path)
        proc_mean, proc_max = measure_volume(proc_path)
        proc_bytes = proc_path.read_bytes()
        proc_sha = hashlib.sha256(proc_bytes).hexdigest()

        for prov_file in sorted(prov_dir.glob(f"{slug}*.json")):
            rec = json.loads(prov_file.read_text(encoding="utf-8"))
            if rec.get("status") == "generated with exactly one paid POST":
                rec["processing"] = {
                    "tool": "ffmpeg",
                    "trim_filter": trim_filter,
                    "final_filter": final_filter,
                    "codec": "libmp3lame",
                    "bitrate": "128k",
                    "sample_rate": 44100,
                    "processed_asset": str(proc_path.relative_to(ROOT)),
                    "decoded_duration_seconds": proc_dur,
                    "mean_volume_db": proc_mean,
                    "max_volume_db": proc_max,
                    "bytes": len(proc_bytes),
                    "sha256": proc_sha,
                }
                prov_file.write_text(json.dumps(rec, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    proc_dur = probe_duration(proc_path)
    proc_mean, proc_max = measure_volume(proc_path)
    raw_dur = probe_duration(raw_path)
    raw_mean, raw_max = measure_volume(raw_path)
    proc_bytes = proc_path.read_bytes()
    proc_sha = hashlib.sha256(proc_bytes).hexdigest()

    return {
        "slug": slug,
        "title": variant["title"],
        "subtitle": variant["subtitle"],
        "prompt": variant["text"],
        "modelTag": model_tag,
        "scenario": variant.get("scenario", "legacy"),
        "scenarioLabel": variant.get("scenarioLabel", "v2 对比"),
        "isBaseline": False,
        "processedSrc": f"{url_prefix}/processed/{slug}.mp3",
        "rawSrc": f"{url_prefix}/raw/{slug}.mp3",
        "duration": proc_dur,
        "rawDuration": raw_dur,
        "meanDb": proc_mean,
        "maxDb": proc_max,
        "rawMeanDb": raw_mean,
        "rawMaxDb": raw_max,
        "bytes": len(proc_bytes),
        "sha256": proc_sha,
        "waveform": compute_waveform_bars(proc_path),
        "rawWaveform": compute_waveform_bars(raw_path),
    }


def build_baseline_entry() -> dict:
    dur = probe_duration(BASELINE_MP3)
    mean_db, max_db = measure_volume(BASELINE_MP3)
    raw_bytes = BASELINE_MP3.read_bytes()
    return {
        "slug": "00-current-live",
        "title": "当前线上版（基准）",
        "subtitle": "completion-20261110.mp3",
        "prompt": "Whimsical ascending marimba and soft sparkling bells (v2, prompt_influence=0.3).",
        "modelTag": "现网",
        "scenario": "legacy",
        "scenarioLabel": "基准",
        "isBaseline": True,
        "processedSrc": "../../../web/public/audio/completion-20261110.mp3",
        "rawSrc": "../../../web/public/audio/completion-20261110.mp3",
        "duration": dur,
        "rawDuration": dur,
        "meanDb": mean_db,
        "maxDb": max_db,
        "rawMeanDb": mean_db,
        "rawMaxDb": max_db,
        "bytes": len(raw_bytes),
        "sha256": hashlib.sha256(raw_bytes).hexdigest(),
        "waveform": compute_waveform_bars(BASELINE_MP3),
        "rawWaveform": compute_waveform_bars(BASELINE_MP3),
    }


def render_demo_html(tracks: list[dict]) -> Path:
    tracks_json = json.dumps(tracks, ensure_ascii=False)
    html_text = f"""<!doctype html>
<html lang="zh-CN" data-theme="light">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>EasySpeak · 打卡 / 成就 / 任务音效 ElevenLabs SFX v3 Demo</title>
  <style>
    :root {{
      color-scheme: light;
      --color-primary: #6434df;
      --color-primary-dark: #4d21bd;
      --color-bg: #fffdf5;
      --color-surface: #ffffff;
      --color-card: #f7f5fc;
      --color-hero: #f1ebff;
      --color-text-primary: #253044;
      --color-text-secondary: #59657c;
      --color-text-hint: #6d7080;
      --color-border: #cdc9d6;
      --color-outline: #252b3a;
      --color-mint: #9bf1cd;
      --color-amber: #ffd05b;
      --color-pink: #ff78c5;
      --color-success: #226747;
      --tint-success: #e9fff5;
      --color-shadow: #252b3a;
      --shadow-offset: 3px 3px 0 var(--color-shadow);
      --shadow-float: 5px 5px 0 var(--color-shadow);
      --font-sans: 'Host Grotesk', -apple-system, BlinkMacSystemFont, 'Hiragino Sans GB', 'PingFang SC', sans-serif;
      --font-mono: 'SF Mono', ui-monospace, Menlo, monospace;
    }}
    html[data-theme='dark'] {{
      color-scheme: dark;
      --color-primary: #c6aeff;
      --color-primary-dark: #d9c8ff;
      --color-bg: #121318;
      --color-surface: #1b1d23;
      --color-card: #202229;
      --color-hero: #242431;
      --color-text-primary: #f0ecf7;
      --color-text-secondary: #b9b2c5;
      --color-text-hint: #918a9e;
      --color-border: #343640;
      --color-outline: #514a5f;
      --color-success: #9bf1cd;
      --tint-success: #183029;
      --color-shadow: #07080b;
      --shadow-offset: 2px 2px 0 var(--color-shadow);
      --shadow-float: 4px 4px 0 var(--color-shadow);
    }}
    * {{ box-sizing: border-box; }}
    body {{
      margin: 0;
      padding: 24px 18px 68px;
      background: var(--color-bg);
      color: var(--color-text-primary);
      font-family: var(--font-sans);
      line-height: 1.5;
    }}
    .wrap {{ max-width: 1060px; margin: 0 auto; display: flex; flex-direction: column; gap: 20px; }}
    .topbar {{
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 14px;
      padding: 18px 20px;
      background: var(--color-hero);
      border: 2px solid var(--color-outline);
      border-radius: 12px;
      box-shadow: var(--shadow-offset);
    }}
    .brand {{ display: flex; align-items: center; gap: 12px; }}
    .brand img {{ width: 48px; height: 48px; border-radius: 10px; border: 2px solid var(--color-outline); }}
    .brand h1 {{ margin: 0; font-size: 20px; }}
    .brand p {{ margin: 2px 0 0; font-size: 13px; color: var(--color-text-secondary); }}
    .btn-row {{ display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }}
    .btn {{
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      min-height: 38px; padding: 7px 13px; border-radius: 8px;
      border: 2px solid var(--color-outline);
      background: var(--color-surface); color: var(--color-text-primary);
      font: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
      box-shadow: 2px 2px 0 var(--color-shadow);
      transition: transform 0.12s ease;
    }}
    .btn:hover {{ transform: translateY(-1px); }}
    .btn:active {{ transform: translateY(1px); box-shadow: none; }}
    .btn.is-primary {{ background: var(--color-primary); color: #fff; }}
    html[data-theme='dark'] .btn.is-primary {{ color: #211530; }}
    .btn.is-mint {{ background: var(--color-mint); color: #252b3a; }}
    .btn.is-active {{ background: var(--color-primary); color: #fff; }}
    html[data-theme='dark'] .btn.is-active {{ color: #211530; }}

    .stage {{
      position: relative; overflow: hidden;
      padding: 22px 24px;
      background: var(--color-surface);
      border: 2px solid var(--color-outline);
      border-radius: 14px;
      box-shadow: var(--shadow-float);
    }}
    .stage-grid {{
      display: grid; grid-template-columns: minmax(0, 1.12fr) minmax(0, 1fr); gap: 22px; align-items: center;
    }}
    @media (max-width: 780px) {{
      .stage-grid {{ grid-template-columns: 1fr; }}
    }}
    .ceremony-box {{
      position: relative; overflow: hidden;
      padding: 22px 20px;
      border-radius: 12px;
      background: var(--tint-success);
      border: 2px solid var(--color-outline);
      text-align: center;
    }}
    .confetti-layer {{ position: absolute; inset: 0; pointer-events: none; overflow: hidden; }}
    .confetti-layer i {{ position: absolute; top: 12%; width: 9px; height: 9px; border-radius: 2px; opacity: 0; }}
    .confetti-layer.is-bursting i {{ animation: confettiFall 1.3s ease-out forwards; }}
    @keyframes confettiFall {{
      0% {{ opacity: 0; transform: translate(0, 0) rotate(0deg) scale(0.7); }}
      18% {{ opacity: 1; }}
      100% {{ opacity: 0; transform: translate(var(--dx), 210px) rotate(var(--rot)) scale(1); }}
    }}
    .check-circle {{
      display: inline-grid; place-items: center;
      width: 62px; height: 62px; border-radius: 50%;
      background: var(--color-mint); color: #252b3a;
      border: 2px solid var(--color-outline);
      box-shadow: 2px 2px 0 var(--color-shadow);
      font-size: 28px; font-weight: 800;
    }}
    .ceremony-box.is-animating .check-circle {{ animation: popScale 0.5s cubic-bezier(0.22, 1.4, 0.36, 1) both; }}
    @keyframes popScale {{
      0% {{ transform: scale(0.55); opacity: 0.4; }}
      70% {{ transform: scale(1.12); opacity: 1; }}
      100% {{ transform: scale(1); opacity: 1; }}
    }}
    .ceremony-box h2 {{ margin: 10px 0 4px; font-size: 22px; }}
    .ceremony-box p {{ margin: 0; font-size: 13px; color: var(--color-text-secondary); }}
    .stage-badges {{ display: flex; justify-content: center; gap: 14px; margin-top: 16px; }}
    .stage-badges img {{ width: 68px; height: 68px; object-fit: contain; }}
    .ceremony-box.is-animating .stage-badges img {{ animation: badgeHop 0.56s cubic-bezier(0.22, 1.35, 0.36, 1) both; }}
    .ceremony-box.is-animating .stage-badges img:nth-child(2) {{ animation-delay: 0.08s; }}
    .ceremony-box.is-animating .stage-badges img:nth-child(3) {{ animation-delay: 0.16s; }}
    @keyframes badgeHop {{
      0% {{ transform: translateY(10px) scale(0.84); opacity: 0.2; }}
      100% {{ transform: translateY(0) scale(1); opacity: 1; }}
    }}

    .stage-controls {{ display: flex; flex-direction: column; gap: 12px; }}
    .now-playing {{
      padding: 12px 14px; border-radius: 10px;
      background: var(--color-card); border: 1.5px solid var(--color-border);
    }}
    .now-playing small {{ display: block; font-size: 11px; color: var(--color-text-hint); text-transform: uppercase; letter-spacing: 0.04em; }}
    .now-playing strong {{ display: block; font-size: 17px; margin-top: 2px; }}
    .now-playing span {{ font-size: 12px; color: var(--color-text-secondary); }}
    .vol-panel {{
      padding: 12px 14px; border-radius: 10px;
      background: var(--color-card); border: 1.5px solid var(--color-border);
    }}
    .vol-head {{ display: flex; justify-content: space-between; align-items: center; font-size: 13px; font-weight: 600; margin-bottom: 8px; }}
    .vol-head code {{ font-family: var(--font-mono); color: var(--color-primary); }}
    input[type="range"] {{ width: 100%; accent-color: var(--color-primary); cursor: pointer; }}
    .preset-row {{ display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }}
    .preset-btn {{
      padding: 4px 9px; font-size: 11.5px; border-radius: 6px; cursor: pointer;
      border: 1.5px solid var(--color-outline); background: var(--color-surface); color: var(--color-text-primary);
      font-weight: 600;
    }}
    .preset-btn.is-active {{ background: var(--color-amber); color: #252b3a; }}

    .filter-bar {{ display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }}

    .cards {{ display: grid; grid-template-columns: repeat(auto-fill, minmax(310px, 1fr)); gap: 16px; }}
    .card {{
      display: flex; flex-direction: column; gap: 10px;
      padding: 16px 16px 15px;
      background: var(--color-surface);
      border: 2px solid var(--color-outline);
      border-radius: 12px;
      box-shadow: var(--shadow-offset);
    }}
    .card.is-selected {{ background: var(--color-hero); box-shadow: var(--shadow-float); }}
    .card.is-baseline {{ background: var(--color-card); }}
    .card.is-baseline.is-selected {{ background: var(--color-hero); }}
    .card-head {{ display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }}
    .card-head h3 {{ margin: 0; font-size: 16px; }}
    .card-sub {{ font-size: 12px; color: var(--color-text-secondary); margin-top: 2px; }}
    .badges-col {{ display: flex; flex-wrap: wrap; gap: 5px; justify-content: flex-end; }}
    .pill {{
      flex: none; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700;
      border: 1.5px solid var(--color-outline);
    }}
    .pill--v3 {{ background: var(--color-mint); color: #252b3a; }}
    .pill--v2 {{ background: var(--color-card); color: var(--color-text-secondary); }}
    .pill--live {{ background: var(--color-surface); color: var(--color-text-secondary); }}
    .pill--checkin {{ background: var(--color-amber); color: #252b3a; }}
    .pill--achievement {{ background: var(--color-pink); color: #252b3a; }}
    .pill--task {{ background: var(--color-primary); color: #fff; }}
    html[data-theme='dark'] .pill--task {{ color: #211530; }}
    .pill--legacy {{ background: var(--color-surface); color: var(--color-text-secondary); }}

    .metrics {{
      display: flex; flex-wrap: wrap; gap: 8px; font-family: var(--font-mono); font-size: 11.5px; color: var(--color-text-secondary);
    }}
    .waveform {{
      display: flex; align-items: center; gap: 2px; height: 42px;
      padding: 4px 6px; border-radius: 8px;
      background: var(--color-card); border: 1px solid var(--color-border);
    }}
    .waveform i {{ flex: 1; display: block; border-radius: 2px; background: var(--color-border); transition: background-color 0.08s ease; }}
    .waveform i.is-played {{ background: var(--color-primary); }}
    .note {{ margin: 0; font-size: 12.5px; color: var(--color-text-secondary); min-height: 38px; }}
    .card-actions {{ display: flex; gap: 8px; margin-top: auto; }}
    .card-actions .btn {{ flex: 1; font-size: 12.5px; min-height: 36px; padding: 6px 10px; }}
    .status-line {{ font-size: 12px; color: var(--color-text-hint); text-align: center; margin: 0; }}
  </style>
</head>
<body>
  <div class="wrap">
    <header class="topbar">
      <div class="brand">
        <img src="../../../web/public/icons/app-20261106-180.png" alt="EasySpeak" />
        <div>
          <h1>EasySpeak · ElevenLabs SFX v3 音效试听 Demo</h1>
          <p>10 版最新 SFX v3（打卡 / 成就解锁 / 任务完成）+ 5 版 SFX v2 + 现网基准对比</p>
        </div>
      </div>
      <div class="btn-row">
        <button class="btn" id="btn-theme" type="button">切换深色 / 浅色</button>
        <button class="btn is-active" data-mode="processed" type="button">精修版（去静音+响度对齐）</button>
        <button class="btn" data-mode="raw" type="button">ElevenLabs 原声</button>
      </div>
    </header>

    <section class="stage">
      <div class="stage-grid">
        <div class="ceremony-box" id="ceremony-box">
          <div class="confetti-layer" id="confetti"></div>
          <div class="check-circle">✓</div>
          <h2 id="stage-title">今日打卡完成</h2>
          <p id="stage-sub">已连续学习 <strong>7</strong> 天 · 今天的积累也算数</p>
          <div class="stage-badges">
            <img src="../../../web/public/achievements/banana3-20261209/streak-7.webp" alt="温暖一周" />
            <img src="../../../web/public/achievements/banana3-20261209/learning-10.webp" alt="渐入佳境" />
            <img src="../../../web/public/achievements/banana3-20261209/ultimate.webp" alt="满载星光" />
          </div>
        </div>

        <div class="stage-controls">
          <div class="now-playing">
            <small>当前选中试听</small>
            <strong id="np-title">-</strong>
            <span id="np-meta">-</span>
          </div>
          <div class="btn-row">
            <button class="btn is-primary" id="btn-celebrate" type="button" style="flex:1">▶ 模拟触发（动效 + 音效）</button>
            <button class="btn is-mint" id="btn-chain" type="button">🔗 连播：答对音 → 完成音</button>
          </div>
          <div class="vol-panel">
            <div class="vol-head">
              <span>播放增益（SFX_CLIP_GAIN.completion）</span>
              <code id="vol-label">0.65</code>
            </div>
            <input id="vol-slider" type="range" min="0.10" max="1.00" step="0.01" value="0.65" />
            <div class="preset-row">
              <button class="preset-btn" data-vol="0.38" type="button">0.38（线上当前）</button>
              <button class="preset-btn is-active" data-vol="0.65" type="button">0.65（平衡推荐）</button>
              <button class="preset-btn" data-vol="0.85" type="button">0.85（高感染力）</button>
              <button class="preset-btn" data-vol="1.00" type="button">1.00（满音量）</button>
            </div>
          </div>
        </div>
      </div>
    </section>

    <div class="filter-bar" role="tablist" aria-label="音效场景筛选">
      <button class="btn is-active" data-filter="v3" type="button">✨ SFX v3 全部 (10)</button>
      <button class="btn" data-filter="checkin" type="button">✅ 每日打卡 (4)</button>
      <button class="btn" data-filter="achievement" type="button">🏆 成就解锁 (3)</button>
      <button class="btn" data-filter="task" type="button">🎯 任务完成 (3)</button>
      <button class="btn" data-filter="legacy" type="button">⚖️ 对比 v2 &amp; 现网 (6)</button>
    </div>

    <section class="cards" id="cards"></section>
    <p class="status-line" id="status-line">点击任意音效试听；打开本地文件即可直接播放。</p>
  </div>

  <script>
    const TRACKS = {tracks_json};
    const CORRECT_SRC = '../../../web/public/audio/correct-20261110.mp3';
    const CONFETTI_COLORS = ['#6434df', '#9bf1cd', '#ffd05b', '#ff78c5'];

    let mode = 'processed';
    let filter = 'v3';
    let selectedSlug = TRACKS.find((t) => t.slug === 'v3-01-morning-triumph')?.slug || TRACKS[0].slug;
    let volume = 0.65;
    let currentAudio = null;
    let rafId = 0;

    function stopPlayback() {{
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      if (currentAudio) {{
        currentAudio.pause();
        currentAudio.onended = null;
        currentAudio.onerror = null;
        currentAudio = null;
      }}
      document.querySelectorAll('.waveform i').forEach((bar) => bar.classList.remove('is-played'));
    }}

    function triggerCeremonyAnim(track) {{
      const box = document.getElementById('ceremony-box');
      const confetti = document.getElementById('confetti');
      const titleEl = document.getElementById('stage-title');
      const subEl = document.getElementById('stage-sub');
      if (track?.scenario === 'achievement') {{
        titleEl.textContent = '新成就解锁 · 满载星光';
        subEl.textContent = '每一份坚持，都汇成了你的光';
      }} else if (track?.scenario === 'task') {{
        titleEl.textContent = '本轮练习完成！';
        subEl.textContent = '已认真复习全部词条 · 稳步向前';
      }} else {{
        titleEl.textContent = '今日打卡完成';
        subEl.innerHTML = '已连续学习 <strong>7</strong> 天 · 今天的积累也算数';
      }}
      box.classList.remove('is-animating');
      confetti.classList.remove('is-bursting');
      void box.offsetWidth;
      confetti.innerHTML = '';
      for (let i = 0; i < 20; i++) {{
        const p = document.createElement('i');
        p.style.left = `${{8 + (i * 4.3) % 84}}%`;
        p.style.background = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
        p.style.setProperty('--dx', `${{(Math.random() - 0.5) * 140}}px`);
        p.style.setProperty('--rot', `${{(Math.random() - 0.5) * 520}}deg`);
        p.style.animationDelay = `${{(i % 5) * 0.04}}s`;
        confetti.appendChild(p);
      }}
      box.classList.add('is-animating');
      confetti.classList.add('is-bursting');
    }}

    function playTrack(slug, withAnim) {{
      stopPlayback();
      selectedSlug = slug;
      updateSelectedUI();
      const track = TRACKS.find((t) => t.slug === slug);
      if (withAnim) triggerCeremonyAnim(track);
      const src = mode === 'raw' ? track.rawSrc : track.processedSrc;
      const audio = new Audio(src);
      audio.volume = volume;
      currentAudio = audio;
      document.getElementById('status-line').textContent = `正在播放：${{track.title}}（${{track.modelTag}} · ${{mode === 'raw' ? '原声' : '精修版'}} · 增益 ${{volume.toFixed(2)}}）`;

      const waveEl = document.querySelector(`.card[data-slug="${{slug}}"] .waveform`);
      const bars = waveEl ? [...waveEl.querySelectorAll('i')] : [];
      const tick = () => {{
        if (!currentAudio || currentAudio !== audio) return;
        const ratio = audio.duration ? Math.min(1, audio.currentTime / audio.duration) : 0;
        const lit = Math.floor(ratio * bars.length);
        bars.forEach((b, idx) => b.classList.toggle('is-played', idx <= lit));
        if (!audio.paused && !audio.ended) rafId = requestAnimationFrame(tick);
      }};
      audio.addEventListener('play', () => {{ rafId = requestAnimationFrame(tick); }});
      audio.onended = () => {{
        bars.forEach((b) => b.classList.remove('is-played'));
        document.getElementById('status-line').textContent = `播放完成：${{track.title}}`;
      }};
      audio.onerror = () => {{
        document.getElementById('status-line').textContent = `加载音频失败：${{src}}`;
      }};
      audio.play().catch((err) => {{
        document.getElementById('status-line').textContent = `浏览器阻止了播放：${{err.message}}`;
      }});
    }}

    function playChain(slug) {{
      stopPlayback();
      selectedSlug = slug;
      updateSelectedUI();
      const correct = new Audio(CORRECT_SRC);
      correct.volume = Math.min(1, 0.22 * (volume / 0.38));
      currentAudio = correct;
      document.getElementById('status-line').textContent = '先播放答题正确音效 (correct-20261110.mp3)…';
      correct.onended = () => {{
        if (currentAudio === correct) playTrack(slug, true);
      }};
      correct.play().catch((err) => {{
        document.getElementById('status-line').textContent = `播放失败：${{err.message}}`;
      }});
    }}

    function updateSelectedUI() {{
      const t = TRACKS.find((x) => x.slug === selectedSlug) || TRACKS[0];
      const dur = mode === 'raw' ? t.rawDuration : t.duration;
      const meanDb = mode === 'raw' ? t.rawMeanDb : t.meanDb;
      document.getElementById('np-title').textContent = `[${{t.modelTag}}] ${{t.title}} · ${{t.subtitle}}`;
      document.getElementById('np-meta').textContent = `${{t.scenarioLabel}} · 时长 ${{dur.toFixed(2)}}s · 均值响度 ${{meanDb.toFixed(1)}} dB · ${{mode === 'raw' ? 'ElevenLabs 原声' : '精修去静音版'}}`;
      document.querySelectorAll('.card').forEach((el) => {{
        el.classList.toggle('is-selected', el.dataset.slug === selectedSlug);
      }});
    }}

    function visibleTracks() {{
      if (filter === 'v3') return TRACKS.filter((t) => t.modelTag === 'SFX v3');
      if (filter === 'legacy') return TRACKS.filter((t) => t.modelTag !== 'SFX v3');
      return TRACKS.filter((t) => t.scenario === filter);
    }}

    function modelPillClass(tag) {{
      if (tag === 'SFX v3') return 'pill--v3';
      if (tag === 'SFX v2') return 'pill--v2';
      return 'pill--live';
    }}

    function renderCards() {{
      const cardsEl = document.getElementById('cards');
      const list = visibleTracks();
      cardsEl.innerHTML = list.map((t) => {{
        const dur = mode === 'raw' ? t.rawDuration : t.duration;
        const meanDb = mode === 'raw' ? t.rawMeanDb : t.meanDb;
        const maxDb = mode === 'raw' ? t.rawMaxDb : t.maxDb;
        const wave = mode === 'raw' ? t.rawWaveform : t.waveform;
        return `
          <article class="card ${{t.isBaseline ? 'is-baseline' : ''}} ${{t.slug === selectedSlug ? 'is-selected' : ''}}" data-slug="${{t.slug}}">
            <div class="card-head">
              <div>
                <h3>${{t.title}}</h3>
                <div class="card-sub">${{t.subtitle}}</div>
              </div>
              <div class="badges-col">
                <span class="pill ${{modelPillClass(t.modelTag)}}">${{t.modelTag}}</span>
                <span class="pill pill--${{t.scenario}}">${{t.scenarioLabel}}</span>
              </div>
            </div>
            <div class="metrics">
              <span>${{dur.toFixed(2)}}s</span>
              <span>mean ${{meanDb.toFixed(1)}}dB</span>
              <span>peak ${{maxDb.toFixed(1)}}dB</span>
              <span>${{(t.bytes / 1024).toFixed(1)}}KB</span>
            </div>
            <div class="waveform" aria-hidden="true">
              ${{wave.map((h) => `<i style="height:${{Math.round(h * 100)}}%"></i>`).join('')}}
            </div>
            <p class="note">${{t.note || t.prompt}}</p>
            <div class="card-actions">
              <button class="btn js-audition" type="button">▶ 仅听音效</button>
              <button class="btn is-primary js-apply" type="button">✨ 模拟触发</button>
            </div>
          </article>
        `;
      }}).join('');

      cardsEl.querySelectorAll('.card').forEach((card) => {{
        const slug = card.dataset.slug;
        card.querySelector('.js-audition').addEventListener('click', () => playTrack(slug, false));
        card.querySelector('.js-apply').addEventListener('click', () => playTrack(slug, true));
      }});
      updateSelectedUI();
    }}

    document.getElementById('btn-theme').addEventListener('click', () => {{
      const h = document.documentElement;
      h.dataset.theme = h.dataset.theme === 'dark' ? 'light' : 'dark';
    }});
    document.querySelectorAll('[data-mode]').forEach((btn) => {{
      btn.addEventListener('click', () => {{
        stopPlayback();
        mode = btn.dataset.mode;
        document.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('is-active', b === btn));
        renderCards();
      }});
    }});
    document.querySelectorAll('[data-filter]').forEach((btn) => {{
      btn.addEventListener('click', () => {{
        filter = btn.dataset.filter;
        document.querySelectorAll('[data-filter]').forEach((b) => b.classList.toggle('is-active', b === btn));
        const vis = visibleTracks();
        if (vis.length && !vis.some((x) => x.slug === selectedSlug)) {{
          selectedSlug = vis[0].slug;
        }}
        renderCards();
      }});
    }});
    document.getElementById('vol-slider').addEventListener('input', (e) => {{
      volume = parseFloat(e.target.value);
      document.getElementById('vol-label').textContent = volume.toFixed(2);
      if (currentAudio) currentAudio.volume = volume;
      document.querySelectorAll('.preset-btn').forEach((b) => {{
        b.classList.toggle('is-active', Math.abs(parseFloat(b.dataset.vol) - volume) < 0.005);
      }});
    }});
    document.querySelectorAll('.preset-btn').forEach((btn) => {{
      btn.addEventListener('click', () => {{
        volume = parseFloat(btn.dataset.vol);
        document.getElementById('vol-slider').value = volume.toFixed(2);
        document.getElementById('vol-label').textContent = volume.toFixed(2);
        if (currentAudio) currentAudio.volume = volume;
        document.querySelectorAll('.preset-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
      }});
    }});
    document.getElementById('btn-celebrate').addEventListener('click', () => playTrack(selectedSlug, true));
    document.getElementById('btn-chain').addEventListener('click', () => playChain(selectedSlug));

    renderCards();
  </script>
</body>
</html>
"""
    out_path = DEMO_DIR / "demo.html"
    out_path.write_text(html_text, encoding="utf-8")
    return out_path


def main() -> None:
    notes = json.loads(NOTES_FILE.read_text(encoding="utf-8")) if NOTES_FILE.exists() else {}
    tracks: list[dict] = []

    for variant in V3_VARIANTS:
        entry = process_variant(
            variant,
            base_dir=DEMO_DIR / "v3",
            url_prefix="./v3",
            model_tag="SFX v3",
            max_duration=2.70,
            reprocess=False,
        )
        entry["note"] = notes.get(variant["slug"], "")
        tracks.append(entry)

    baseline = build_baseline_entry()
    baseline["note"] = notes.get(baseline["slug"], "现网默认版：马林巴琴与轻铃音，篇幅短且末尾衰减偏轻柔。")
    tracks.append(baseline)

    for variant in V2_VARIANTS:
        entry = process_variant(
            variant,
            base_dir=DEMO_DIR,
            url_prefix=".",
            model_tag="SFX v2",
            max_duration=2.60,
            reprocess=False,
        )
        entry["note"] = notes.get(variant["slug"], "")
        tracks.append(entry)

    meta_path = DEMO_DIR / "metadata.json"
    meta_path.write_text(json.dumps({"tracks": tracks}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    demo_path = render_demo_html(tracks)

    for t in tracks:
        print(
            f"[{t['modelTag']:6s}] {t['slug']:28s} dur={t['duration']:.3f}s (raw {t['rawDuration']:.3f}s) "
            f"mean={t['meanDb']:.1f}dB (raw {t['rawMeanDb']:.1f}dB) peak={t['maxDb']:.1f}dB bytes={t['bytes']}"
        )
    print("Built demo:", demo_path)


if __name__ == "__main__":
    main()
