#!/usr/bin/env python3
"""Podcast transcription helper (Spec §8).

Runs Faster-Whisper locally (small/CUDA/float16 first, CPU int8 fallback),
whole-file or chunked language handling. Emits JSON with *raw* segments
tagged by chunk so the TypeScript side performs §8.4 overlap
reconciliation deterministically (testable without a GPU/model load).

Usage:
  python podcast_transcribe.py --audio in.wav --out transcript-raw.json \
      [--model small] [--device cuda] [--compute float16] \
      [--chunk-seconds 45] [--overlap-seconds 3] [--vad]
  python podcast_transcribe.py --selftest
"""
import argparse
import json
import os
import sys
import time


def _add_dll_dirs() -> None:
    """Windows: ctranslate2 needs cuBLAS/cuDNN DLLs discoverable; they ship
    inside the torch/ctranslate2 package dirs but are not on PATH by default."""
    if os.name != "nt" or not hasattr(os, "add_dll_directory"):
        return
    for base in sys.path:
        for pkg in ("torch", "ctranslate2"):
            for sub in ("lib", ""):
                d = os.path.join(base, pkg, sub) if sub else os.path.join(base, pkg)
                if sub == "" and pkg == "torch":
                    continue  # torch package root has no DLLs; lib/ handled above
                if os.path.isdir(d):
                    try:
                        os.add_dll_directory(d)
                    except OSError:
                        pass


_add_dll_dirs()


def chunk_ranges(duration: float, chunk_seconds: float, overlap: float):
    """Yield (start, end) windows covering [0, duration] with overlap."""
    if chunk_seconds <= 0 or duration <= chunk_seconds:
        yield (0.0, duration)
        return
    step = max(1.0, chunk_seconds - overlap)
    start = 0.0
    while start < duration:
        end = min(duration, start + chunk_seconds)
        yield (start, end)
        if end >= duration:
            break
        start += step


def selftest() -> int:
    # Chunk-range arithmetic + JSON shape, no model load.
    ranges = list(chunk_ranges(100.0, 45.0, 3.0))
    assert ranges[0] == (0.0, 45.0), ranges
    assert ranges[-1][1] == 100.0, ranges
    assert all(ranges[i + 1][0] < ranges[i][1] for i in range(len(ranges) - 1)), ranges
    assert list(chunk_ranges(10.0, 45.0, 3.0)) == [(0.0, 10.0)]
    import importlib.util
    assert importlib.util.find_spec("faster_whisper") is not None, "faster_whisper missing"
    print(json.dumps({"selftest": "ok", "ranges": ranges}))
    return 0


def load_audio(path: str):
    """Decode to mono float32 @16kHz via soundfile.

    Passing a numpy array to faster-whisper (like align_audio.py does)
    avoids its PyAV decode path, which is version-fragile."""
    import numpy as np
    import soundfile as sf

    data, rate = sf.read(path, dtype="float32", always_2d=False)
    if data.ndim > 1:
        data = data.mean(axis=1)
    if rate != 16000:
        from math import gcd

        from scipy.signal import resample_poly

        g = gcd(int(rate), 16000)
        data = resample_poly(data, 16000 // g, int(rate) // g).astype("float32")
        rate = 16000
    return np.ascontiguousarray(data, dtype="float32"), rate


def transcribe(args) -> int:
    from faster_whisper import WhisperModel  # noqa: PLC0415

    started = time.time()
    warnings = []
    device = args.device
    compute = args.compute

    def load_model(dev, comp):
        return WhisperModel(
            args.model,
            device=dev,
            compute_type=comp,
            cpu_threads=args.cpu_threads or 0,
        )

    data, rate = load_audio(args.audio)
    duration = len(data) / float(rate) if rate else 0.0
    ranges = list(chunk_ranges(duration, args.chunk_seconds, args.overlap_seconds)) if args.chunk_seconds > 0 else [(0.0, duration)]

    def run_ranges(model):
        raw_segments = []
        languages = []
        for idx, (start_s, end_s) in enumerate(ranges):
            a = int(start_s * rate)
            b = int(end_s * rate)
            chunk_audio = data[a:b] if len(ranges) > 1 else data
            segments, info = model.transcribe(
                chunk_audio,
                vad_filter=bool(args.vad),
                language=args.language or None,
                beam_size=5,
            )
            lang = getattr(info, "language", None)
            if lang:
                languages.append({"chunk": idx, "language": lang, "probability": getattr(info, "language_probability", None)})
            for seg in segments:
                raw_segments.append(
                    {
                        "start": round(start_s + float(seg.start), 3),
                        "end": round(start_s + float(seg.end), 3),
                        "text": seg.text.strip(),
                        "chunkIndex": idx,
                        "chunkStart": round(start_s, 3),
                        "chunkEnd": round(end_s, 3),
                    }
                )
        return raw_segments, languages

    try:
        model = load_model(device, compute)
        raw_segments, languages = run_ranges(model)
    except Exception as exc:  # CUDA unavailable/OOM/missing DLLs -> CPU int8 fallback (Spec §8.1)
        if device == "cpu":
            raise
        warnings.append(f"primary ({device}/{compute}) failed: {exc}; falling back to cpu/int8")
        device, compute = "cpu", "int8"
        model = load_model(device, compute)
        raw_segments, languages = run_ranges(model)

    out = {
        "segments": [s for s in raw_segments if s["text"]],
        "durationSeconds": round(duration, 3),
        "languages": languages,
        "model": args.model,
        "deviceUsed": device,
        "computeUsed": compute,
        "chunkSeconds": args.chunk_seconds,
        "overlapSeconds": args.overlap_seconds,
        "vad": bool(args.vad),
        "elapsedSeconds": round(time.time() - started, 3),
        "warnings": warnings,
    }
    with open(args.out, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, indent=2)
    return 0


def main() -> int:
    p = argparse.ArgumentParser(description="Podcast Faster-Whisper transcription helper")
    p.add_argument("--audio")
    p.add_argument("--out")
    p.add_argument("--model", default="small")
    p.add_argument("--device", default="cuda")
    p.add_argument("--compute", default="float16")
    p.add_argument("--language", default="")
    p.add_argument("--chunk-seconds", type=float, default=45)
    p.add_argument("--overlap-seconds", type=float, default=3)
    p.add_argument("--vad", action="store_true", default=True)
    p.add_argument("--no-vad", dest="vad", action="store_false")
    p.add_argument("--cpu-threads", type=int, default=0)
    p.add_argument("--selftest", action="store_true")
    args = p.parse_args()
    if args.selftest:
        return selftest()
    if not args.audio or not args.out:
        p.error("--audio and --out are required (or use --selftest)")
    return transcribe(args)


if __name__ == "__main__":
    sys.exit(main())
