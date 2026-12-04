"""Combine Playwright tour WebM clips and male-voice MP3 narrations into ClientSphere_Website_Tour.mp4."""

import json
import subprocess
from pathlib import Path

import imageio_ffmpeg

ROOT = Path(r"c:\Users\DELL\Downloads\xx5")
TMP_DIR = ROOT / ".tmp_tour"
SEG_DIR = TMP_DIR / "segments"
OUT_VIDEO = ROOT / "docs" / "ClientSphere_Website_Tour.mp4"
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()


def run_ffmpeg(args: list[str]) -> str:
    proc = subprocess.run(
        [FFMPEG, *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if proc.returncode != 0:
        raise RuntimeError(f"FFmpeg failed ({proc.returncode}): {' '.join(args)}\n{proc.stderr[-1000:]}")
    return proc.stderr


def build_segment(idx: int, item: dict) -> Path:
    clip = Path(item["clip_path"])
    audio = Path(item["audio_path"])
    dur = float(item["audio_duration"])
    target_dur = dur + 0.45  # brief 0.45s breath pause between chapters
    out_mp4 = SEG_DIR / f"seg_{idx:02d}_{item['id']}.mp4"

    # Pad frozen last frame generously (tpad) and trim cleanly to exact target_dur,
    # normalize audio with gentle apad to target_dur, 1280x720 H.264 yuv420p @ 30fps
    vf = (
        "scale=1280:720:force_original_aspect_ratio=decrease,"
        "pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=#0f172a,"
        "fps=30,format=yuv420p,"
        "tpad=stop_mode=clone:stop_duration=15"
    )
    af = f"aresample=44100,apad=whole_dur={target_dur:.3f}"
    run_ffmpeg([
        "-y",
        "-i", str(clip),
        "-i", str(audio),
        "-vf", vf,
        "-af", af,
        "-t", f"{target_dur:.3f}",
        "-c:v", "libx264",
        "-preset", "medium",
        "-crf", "20",
        "-c:a", "aac",
        "-b:a", "192k",
        "-ac", "2",
        "-movflags", "+faststart",
        str(out_mp4),
    ])
    print(f"[{idx:02d}] Muxed {out_mp4.name} ({target_dur:.2f}s)")
    return out_mp4


def main() -> None:
    manifest = json.loads((TMP_DIR / "manifest.json").read_text(encoding="utf-8"))
    SEG_DIR.mkdir(parents=True, exist_ok=True)
    OUT_VIDEO.parent.mkdir(parents=True, exist_ok=True)

    segments = []
    for idx, item in enumerate(manifest, 1):
        segments.append(build_segment(idx, item))

    concat_list = TMP_DIR / "concat.txt"
    concat_lines = [f"file '{seg.as_posix()}'" for seg in segments]
    concat_list.write_text("\n".join(concat_lines), encoding="utf-8")

    run_ffmpeg([
        "-y",
        "-f", "concat",
        "-safe", "0",
        "-i", str(concat_list),
        "-c", "copy",
        "-movflags", "+faststart",
        str(OUT_VIDEO),
    ])

    info = subprocess.run(
        [FFMPEG, "-i", str(OUT_VIDEO)],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    ).stderr
    size_mb = OUT_VIDEO.stat().st_size / (1024 * 1024)
    print(f"TOUR VIDEO VERIFIED OK: {OUT_VIDEO} ({size_mb:.2f} MB)")
    for line in info.splitlines():
        if "Duration:" in line or "Stream #" in line:
            print(" ", line.strip())


if __name__ == "__main__":
    main()
