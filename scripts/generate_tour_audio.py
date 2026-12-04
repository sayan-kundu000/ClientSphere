"""Synthesize male neural voice audio clips for each tour chapter using edge-tts."""

import asyncio
import json
import subprocess
from pathlib import Path

import edge_tts
import imageio_ffmpeg

from tour_chapters import CHAPTERS

ROOT = Path(r"c:\Users\DELL\Downloads\xx5")
TMP_DIR = ROOT / ".tmp_tour"
AUDIO_DIR = TMP_DIR / "audio"
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
VOICE = "en-US-AndrewNeural"  # Crisp, warm studio male neural voice
RATE = "+7%"


def probe_duration_seconds(media_path: Path) -> float:
    """Parse exact duration via ffmpeg -i since ffprobe is bundled/optional."""
    proc = subprocess.run(
        [FFMPEG, "-i", str(media_path)],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    for line in proc.stderr.splitlines():
        if "Duration:" in line:
            part = line.split("Duration:")[1].split(",")[0].strip()
            h, m, s = part.split(":")
            return int(h) * 3600 + int(m) * 60 + float(s)
    raise RuntimeError(f"Could not read duration for {media_path}: {proc.stderr[-300:]}")


async def synth_one(idx: int, ch: dict) -> dict:
    out_mp3 = AUDIO_DIR / f"{ch['id']}.mp3"
    comm = edge_tts.Communicate(ch["narration"], VOICE, rate=RATE)
    await comm.save(str(out_mp3))
    dur = probe_duration_seconds(out_mp3)
    print(f"[{idx:02d}/{len(CHAPTERS)}] {ch['id']} -> {dur:.2f}s ({out_mp3.stat().st_size} bytes)")
    return {
        "id": ch["id"],
        "kind": ch["kind"],
        "slide_id": ch.get("slide_id"),
        "path": ch.get("path"),
        "action": ch.get("action"),
        "title": ch["title"],
        "audio_path": str(out_mp3),
        "audio_duration": round(dur, 3),
    }


async def main() -> None:
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    manifest = []
    for idx, ch in enumerate(CHAPTERS, 1):
        manifest.append(await synth_one(idx, ch))
    total = sum(m["audio_duration"] for m in manifest)
    manifest_path = TMP_DIR / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"AUDIO READY: {len(manifest)} chapters, total narration={total:.2f}s -> {manifest_path}")


if __name__ == "__main__":
    asyncio.run(main())
