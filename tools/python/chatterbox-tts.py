"""Chatterbox-Turbo (350M) TTS wrapper used by the showcase pipeline.

Reads narration text from stdin and writes a WAV, or takes `--manifest` with a
JSON list of `{text, output, metadata?}` items and synthesizes all of them in
one process (one model load per video instead of one per segment). The engine
is the 350M English Turbo model from Resemble AI. It replaces the old 82M
Kokoro ONNX wrapper without changing anything downstream: the caller still gets
one measured PCM WAV per narration segment plus optional JSON metadata.

Voice and emotion
-----------------
Turbo does **not** support `exaggeration` / `cfg_weight` (the model warns and
ignores them). Expressive delivery comes from two supported mechanisms:

  * a reference WAV (>5 s) passed as `--reference` / `audio_prompt_path`, which
    clones the speaker's timbre and mannerisms (the repo ships the auditioned
    mascot voice at `assets/github/voice/mascot-reference.wav`); and
  * paralinguistic tags such as `[laugh]`, `[chuckle]`, `[cough]` written into
    the authored speech text. `src/tts-text.ts` preserves them.

When no reference clip is given, the checkpoint's built-in voice (`conds.pt`)
is used. `--voice` and `--speed` are accepted for backwards compatibility with
old callers; a path-like `--voice` becomes the reference clip, and `--speed`
is reported as unsupported instead of being faked.

No phoneme timings are available from this model, so metadata reports
`timingSource: "unavailable"` and the caller keeps using measured chunk
durations, exactly as before.
"""

import argparse
import json
import os
import sys

import numpy as np
import soundfile as sf
import torch

try:
    from chatterbox.tts_turbo import ChatterboxTurboTTS
except ImportError as exc:  # pragma: no cover - dependency problem, not logic
    raise SystemExit(
        "chatterbox-tts is not installed in this Python environment. "
        "Run install/python.bat (Windows) or install/python.sh (Linux/macOS)."
    ) from exc

MODEL_REPO = "ResembleAI/chatterbox-turbo"


def _force_utf8_streams() -> None:
    """Never let a legacy console code page turn a log line into a crash."""
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            reconfigure(encoding="utf-8", errors="replace")


def _resolve_device(requested: str) -> str:
    if requested != "auto":
        return requested
    if torch.cuda.is_available():
        return "cuda"
    mps = getattr(torch.backends, "mps", None)
    if mps is not None and mps.is_available():
        return "mps"
    return "cpu"


def _insufficient_memory(exc: BaseException) -> bool:
    """Windows error 1455 (paging file too small) surfaces as a plain OSError."""
    if isinstance(exc, MemoryError):
        return True
    if getattr(exc, "winerror", None) == 1455 or getattr(exc, "errno", None) == 1455:
        return True
    # safetensors raises a bare OSError without errno on some builds.
    text = str(exc).lower()
    return "paging file" in text or "out of memory" in text


def _load_model(model_dir: str, device: str) -> "ChatterboxTurboTTS":
    try:
        if model_dir:
            if not os.path.isdir(model_dir):
                raise SystemExit(
                    f"CHATTERBOX_MODEL_DIR is not a directory: {model_dir}\n"
                    "Point it at a local snapshot of ResembleAI/chatterbox-turbo "
                    "or leave it empty to use the Hugging Face cache."
                )
            return ChatterboxTurboTTS.from_local(model_dir, device=device)
        # First run downloads ~1.5 GB into the HF cache; later runs are local.
        return ChatterboxTurboTTS.from_pretrained(device=device)
    except (OSError, MemoryError) as exc:
        if not _insufficient_memory(exc):
            raise
        raise SystemExit(
            "Not enough free memory to load Chatterbox-Turbo "
            "(350M, about 3 GB of weights).\n"
            "On Windows, error 1455 means the page file is too small for the load.\n"
            "Close memory-heavy applications and/or raise the system page file, "
            "then retry.\n"
            f"Original error: {exc}"
        ) from exc


def _generate(model, text: str, args, reference: str):
    """Synthesize one chunk and return (samples, sample_rate)."""
    generate_kwargs = {
        "temperature": args.temperature,
        "top_p": args.top_p,
        "repetition_penalty": args.repetition_penalty,
    }
    if reference:
        generate_kwargs["audio_prompt_path"] = reference
    wav = model.generate(text, **generate_kwargs)
    samples = wav.squeeze(0).detach().cpu().numpy().astype(np.float32)
    return samples, int(model.sr)


def _write_metadata(
    path: str, args, device: str, reference: str, sample_rate: int, samples, text: str
) -> None:
    payload = {
        "engine": "chatterbox-turbo",
        "model": args.model_dir or MODEL_REPO,
        "device": device,
        "voice": reference or "builtin",
        "speed": args.speed,
        "speedSupported": False,
        "lang": args.lang,
        "temperature": args.temperature,
        "topP": args.top_p,
        "repetitionPenalty": args.repetition_penalty,
        "seed": args.seed,
        "sampleRate": sample_rate,
        "channels": 1,
        "durationMs": round(len(samples) / float(sample_rate) * 1000.0, 2),
        "phonemeTimings": 0,
        "timingSource": "unavailable",
        "characters": len(text),
    }
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, indent=2)


def _run_batch(model, items, args, device: str, reference: str) -> None:
    """Synthesize every manifest item with a single loaded model.

    Progress goes to stdout as `PROGRESS <done> <total>` so the Node caller can
    report it without buffering the whole run. A failing item aborts the batch;
    the caller probes the files that already exist and retries only the rest.
    """
    total = len(items)
    for index, item in enumerate(items, start=1):
        text = str(item.get("text") or "").strip()
        output = str(item.get("output") or "")
        if not text:
            raise SystemExit(f"Batch item {index} has no text.")
        if not output:
            raise SystemExit(f"Batch item {index} has no output path.")
        os.makedirs(os.path.dirname(os.path.abspath(output)), exist_ok=True)
        samples, sample_rate = _generate(model, text, args, reference)
        sf.write(output, samples, sample_rate)
        metadata = item.get("metadata")
        if metadata:
            _write_metadata(metadata, args, device, reference, sample_rate, samples, text)
        print(f"PROGRESS {index} {total}", flush=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Synthesize narration chunks with Chatterbox-Turbo.")
    parser.add_argument(
        "--model-dir",
        default="",
        help="Local HF snapshot dir. Empty = from_pretrained (download/cache).",
    )
    parser.add_argument("--device", default="auto", help="auto | cuda | cpu | mps")
    parser.add_argument(
        "--reference",
        default="",
        help=">5s reference WAV for voice/emotion cloning.",
    )
    parser.add_argument(
        "--voice",
        default="",
        help="Legacy voice field. A file path is treated as a reference clip.",
    )
    parser.add_argument(
        "--speed",
        type=float,
        default=1.0,
        help="Accepted for compatibility; Chatterbox-Turbo has no speed control.",
    )
    parser.add_argument("--lang", default="en-us", help="Turbo is English-only.")
    parser.add_argument("--temperature", type=float, default=0.8)
    parser.add_argument("--top-p", type=float, default=0.95)
    parser.add_argument("--repetition-penalty", type=float, default=1.2)
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--output", default=None)
    parser.add_argument(
        "--metadata",
        default=None,
        help="Optional path for a JSON description of the generated audio.",
    )
    parser.add_argument(
        "--manifest",
        default=None,
        help=(
            "JSON file with {items: [{text, output, metadata?}]}. The model is "
            "loaded once and every item is synthesized in this process."
        ),
    )
    args = parser.parse_args()
    _force_utf8_streams()

    batch_items = None
    if args.manifest:
        try:
            # utf-8-sig tolerates a BOM, which PowerShell's Set-Content adds.
            with open(args.manifest, "r", encoding="utf-8-sig") as handle:
                batch_items = json.load(handle).get("items") or []
        except (OSError, json.JSONDecodeError) as exc:
            raise SystemExit(f"Could not read the batch manifest: {exc}")
        if not batch_items:
            raise SystemExit("Batch manifest contains no items.")
    else:
        text = sys.stdin.read().strip()
        if not text:
            raise SystemExit("No narration text was provided.")
        if not args.output:
            raise SystemExit("--output is required unless --manifest is used.")

    if args.lang not in ("en", "en-us", "en_US", "en-US"):
        print(
            f"note: Chatterbox-Turbo is English-only; ignoring --lang {args.lang!r}.",
            file=sys.stderr,
        )
    if abs(args.speed - 1.0) > 1e-6:
        print(
            "note: Chatterbox-Turbo has no speed control; --speed is ignored "
            "(use a reference clip or the script's rhythm for pacing).",
            file=sys.stderr,
        )

    # `voice` was a Kokoro id; keep old configs working when they hold a path.
    reference = args.reference or (args.voice if os.path.isfile(args.voice) else "")
    if reference and not os.path.isfile(reference):
        raise SystemExit(f"Reference voice clip was not found: {reference}")

    device = _resolve_device(args.device)
    torch.manual_seed(args.seed)
    if device == "cuda" and torch.cuda.is_available():
        torch.cuda.manual_seed_all(args.seed)

    model = _load_model(args.model_dir, device)
    builtin_voice = getattr(model, "conds", None) is not None
    if not reference and not builtin_voice:
        raise SystemExit(
            "This checkpoint has no built-in voice. Pass --reference with a WAV "
            "longer than 5 seconds (or set CHATTERBOX_REFERENCE)."
        )

    if batch_items is not None:
        _run_batch(model, batch_items, args, device, reference)
        return

    samples, sample_rate = _generate(model, text, args, reference)
    sf.write(args.output, samples, sample_rate)
    if args.metadata:
        _write_metadata(args.metadata, args, device, reference, sample_rate, samples, text)


if __name__ == "__main__":
    main()
