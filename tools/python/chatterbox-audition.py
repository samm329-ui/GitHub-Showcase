"""Local Chatterbox-Turbo voice audition harness.

Generates the same short script through candidate reference clips and
temperatures so the GitHub mascot's narrator can be chosen by listening rather
than by guessing. The model is loaded once, then all candidates are rendered.

    python tools/python/chatterbox-audition.py
    npm run voice:audition

To compare other voices on the identical passage:

    python tools/python/chatterbox-audition.py \
      --references samples/voice/am_fenrir_1.00.wav,samples/voice/am_michael_1.00.wav \
      --temperatures 0.7,0.8,0.9

Outputs go to `samples/chatterbox-voice/` (gitignored). Nothing is uploaded.
"""

import argparse
import json
import os
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
import torch

try:
    from chatterbox.tts_turbo import ChatterboxTurboTTS
except ImportError as exc:  # pragma: no cover - dependency problem, not logic
    raise SystemExit(
        "chatterbox-tts is not installed. Run install/python.bat or install/python.sh."
    ) from exc

SAMPLE = (
    "Ever found a GitHub project that solves a problem you didn't know you had? "
    "This one helps you run multiple promises concurrently, without writing all that extra code yourself. "
    "You can install it locally, explore the source, and start experimenting in minutes. "
    "If you build with JavaScript, this project is worth a closer look."
)
DEFAULT_REFERENCE = "assets/github/voice/mascot-reference.wav"


def load_script(path):
    if path:
        text = Path(path).read_text(encoding="utf-8")
        if not text.strip():
            raise SystemExit(f"--script-file {path} is empty.")
        return " ".join(text.split())
    return SAMPLE


def resolve_device(requested):
    if requested != "auto":
        return requested
    if torch.cuda.is_available():
        return "cuda"
    mps = getattr(torch.backends, "mps", None)
    if mps is not None and mps.is_available():
        return "mps"
    return "cpu"


def main() -> int:
    parser = argparse.ArgumentParser(description="Audition Chatterbox-Turbo voices locally.")
    parser.add_argument("--model-dir", default="", help="Local HF snapshot dir (empty = cache).")
    parser.add_argument("--device", default="auto", help="auto | cuda | cpu | mps")
    parser.add_argument(
        "--references",
        default=DEFAULT_REFERENCE if os.path.isfile(DEFAULT_REFERENCE) else "",
        help="Comma-separated reference WAVs. Empty uses the built-in voice.",
    )
    parser.add_argument("--temperatures", default="0.8")
    parser.add_argument("--out", default="samples/chatterbox-voice")
    parser.add_argument("--script-file", default=None)
    parser.add_argument("--seed", type=int, default=0)
    args = parser.parse_args()

    script = load_script(args.script_file)
    device = resolve_device(args.device)
    torch.manual_seed(args.seed)
    if device == "cuda" and torch.cuda.is_available():
        torch.cuda.manual_seed_all(args.seed)

    if args.model_dir:
        if not os.path.isdir(args.model_dir):
            raise SystemExit(f"--model-dir is not a directory: {args.model_dir}")
        model = ChatterboxTurboTTS.from_local(args.model_dir, device=device)
    else:
        model = ChatterboxTurboTTS.from_pretrained(device=device)

    references = [r.strip() for r in args.references.split(",") if r.strip()] or [""]
    temperatures = [float(t) for t in args.temperatures.split(",") if t.strip()]
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    manifest = []
    for reference in references:
        if reference and not os.path.isfile(reference):
            print(f"  reference not found: {reference}", file=sys.stderr)
            manifest.append({"reference": reference, "ok": False, "error": "file not found"})
            continue
        label = Path(reference).stem if reference else "builtin"
        for temperature in temperatures:
            try:
                kwargs = {"temperature": temperature}
                if reference:
                    kwargs["audio_prompt_path"] = reference
                wav = model.generate(script, **kwargs)
                samples = wav.squeeze(0).detach().cpu().numpy().astype(np.float32)
                sample_rate = int(model.sr)
                file = out / f"{label}_{temperature:.2f}.wav"
                sf.write(str(file), samples, sample_rate)
                duration = round(len(samples) / float(sample_rate), 2)
                print(f"  {label} @ {temperature:.2f}: {duration}s -> {file}")
                manifest.append({
                    "reference": reference or "builtin",
                    "temperature": temperature,
                    "ok": True,
                    "sampleRate": sample_rate,
                    "durationSeconds": duration,
                    "file": str(file),
                })
            except Exception as error:  # noqa: BLE001 - report and continue
                print(f"  {label} @ {temperature:.2f}: FAILED ({error})", file=sys.stderr)
                manifest.append({
                    "reference": reference or "builtin",
                    "temperature": temperature,
                    "ok": False,
                    "error": str(error),
                })

    (out / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"\nWrote {sum(m.get('ok', False) for m in manifest)} samples to {out}")
    print(
        "Listen for clarity, warmth, pacing and technical-word pronunciation. "
        "The winner becomes CHATTERBOX_VOICE (a reference clip path) or "
        "CHATTERBOX_REFERENCE; keep 'builtin' if that sounds best."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
