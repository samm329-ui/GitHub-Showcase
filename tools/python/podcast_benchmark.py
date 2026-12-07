#!/usr/bin/env python3
"""Podcast transcription benchmark (Spec §8.1/§8.2, Phase 2).

Runs candidate configurations over operator-supplied samples, measures
cold load, RTF and peak VRAM, spot-checks word accuracy against a
reference transcript per sample, and evaluates the §8.1 promotion gates
for `medium` (all must pass; quality over speed).

Usage:
  python podcast_benchmark.py --samples samples.json --out report.json
  python podcast_benchmark.py --selftest

samples.json: [{"id": "...", "audio": "path.wav",
                "referenceText": "...", "glossary": ["..."]}]
Missing sample files produce a blocked report (exit 2), never a fake pass.
"""
import argparse
import json
import os
import re
import sys
import time

GATES = {
    "max_vram_gb": 3.0,
    "max_rtf": 0.5,
    "min_accuracy_gain": 0.02,  # material improvement over small
}

CONFIGS = [
    {"id": "small-cuda-float16", "model": "small", "device": "cuda", "compute": "float16"},
    {"id": "medium-cuda-int8_float16", "model": "medium", "device": "cuda", "compute": "int8_float16"},
    {"id": "medium-cuda-float16", "model": "medium", "device": "cuda", "compute": "float16"},
    {"id": "small-cpu-int8", "model": "small", "device": "cpu", "compute": "int8"},
]


def tokens(text: str):
    return re.findall(r"[^\W_]+", text.lower(), flags=re.UNICODE)


def word_accuracy(reference: str, hypothesis: str) -> float:
    ref, hyp = tokens(reference), tokens(hypothesis)
    if not ref:
        return 0.0
    hyp_set = {}
    for t in hyp:
        hyp_set[t] = hyp_set.get(t, 0) + 1
    hits = 0
    for t in ref:
        if hyp_set.get(t, 0) > 0:
            hits += 1
            hyp_set[t] -= 1
    return hits / len(ref)


def evaluate_gates(results):
    """results: {config_id: {vramGb, rtf, accuracy}} -> promotion verdicts."""
    small = results.get("small-cuda-float16", {})
    verdicts = {}
    for cid in ("medium-cuda-int8_float16", "medium-cuda-float16"):
        r = results.get(cid, {})
        checks = {
            "vram_within_limit": r.get("vramGb") is not None and r["vramGb"] <= GATES["max_vram_gb"],
            "rtf_within_limit": r.get("rtf") is not None and r["rtf"] <= GATES["max_rtf"],
            "accuracy_materially_better": (
                r.get("accuracy") is not None
                and small.get("accuracy") is not None
                and r["accuracy"] >= small["accuracy"] + GATES["min_accuracy_gain"]
            ),
        }
        verdicts[cid] = {"promote": all(checks.values()), "checks": checks}
    return verdicts


def selftest() -> int:
    assert word_accuracy("hello world test", "hello test") == 2 / 3
    assert word_accuracy("", "anything") == 0.0
    verdicts = evaluate_gates(
        {
            "small-cuda-float16": {"vramGb": 1.5, "rtf": 0.2, "accuracy": 0.80},
            "medium-cuda-int8_float16": {"vramGb": 3.4, "rtf": 0.3, "accuracy": 0.90},
            "medium-cuda-float16": {"vramGb": 2.9, "rtf": 0.4, "accuracy": 0.95},
        }
    )
    assert verdicts["medium-cuda-float16"]["promote"] is True, verdicts
    assert verdicts["medium-cuda-int8_float16"]["promote"] is False, verdicts  # VRAM gate
    print(json.dumps({"selftest": "ok", "gates": GATES}))
    return 0


def peak_vram_gb() -> float | None:
    try:
        import torch

        if torch.cuda.is_available():
            return torch.cuda.max_memory_allocated() / (1024**3)
    except Exception:
        return None
    return None


def run_benchmark(samples_path: str, out_path: str) -> int:
    if not os.path.exists(samples_path):
        report = {
            "status": "blocked_missing_samples",
            "missing": [samples_path],
            "note": "operator-supplied Hindi/Hinglish samples required; no benchmark was run",
            "gates": GATES,
        }
        with open(out_path, "w", encoding="utf-8") as fh:
            json.dump(report, fh, indent=2)
        return 2
    with open(samples_path, encoding="utf-8") as fh:
        samples = json.load(fh)
    missing = [s.get("id", "?") for s in samples if not os.path.exists(s.get("audio", ""))]
    if missing or not samples:
        report = {
            "status": "blocked_missing_samples",
            "missing": missing,
            "note": "operator-supplied Hindi/Hinglish samples required; no benchmark was run",
            "gates": GATES,
        }
        with open(out_path, "w", encoding="utf-8") as fh:
            json.dump(report, fh, indent=2)
        return 2

    from faster_whisper import WhisperModel

    results = {}
    for cfg in CONFIGS:
        t0 = time.time()
        try:
            model = WhisperModel(cfg["model"], device=cfg["device"], compute_type=cfg["compute"])
        except Exception as exc:
            results[cfg["id"]] = {"error": f"load failed: {exc}"}
            continue
        load_s = time.time() - t0
        try:
            import torch

            if torch.cuda.is_available():
                torch.cuda.reset_peak_memory_stats()
        except Exception:
            pass
        accuracies = []
        total_audio = 0.0
        t1 = time.time()
        for s in samples:
            segs, info = model.transcribe(s["audio"], vad_filter=True)
            text = " ".join(seg.text for seg in segs)
            accuracies.append(word_accuracy(s.get("referenceText", ""), text))
            total_audio += float(getattr(info, "duration", 0) or 0)
        elapsed = time.time() - t1
        results[cfg["id"]] = {
            "coldLoadSeconds": round(load_s, 3),
            "transcribeSeconds": round(elapsed, 3),
            "rtf": round(elapsed / total_audio, 4) if total_audio else None,
            "vramGb": (round(peak_vram_gb(), 3) if peak_vram_gb() is not None else None),
            "accuracy": round(sum(accuracies) / len(accuracies), 4) if accuracies else None,
            "perSampleAccuracy": [round(a, 4) for a in accuracies],
        }
    report = {
        "status": "ok",
        "samples": [s.get("id") for s in samples],
        "configs": results,
        "promotion": evaluate_gates(results),
        "gates": GATES,
    }
    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(report, fh, indent=2)
    return 0


def main() -> int:
    p = argparse.ArgumentParser(description="Podcast Whisper benchmark")
    p.add_argument("--samples")
    p.add_argument("--out")
    p.add_argument("--selftest", action="store_true")
    args = p.parse_args()
    if args.selftest:
        return selftest()
    if not args.samples or not args.out:
        p.error("--samples and --out are required (or use --selftest)")
    return run_benchmark(args.samples, args.out)


if __name__ == "__main__":
    sys.exit(main())
