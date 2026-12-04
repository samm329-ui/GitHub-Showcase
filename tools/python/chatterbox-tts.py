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
import gc
import json
import mmap
import os
import sys
import warnings
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
from safetensors.torch import load_file
from transformers import AutoTokenizer

try:
    from chatterbox.tts_turbo import ChatterboxTurboTTS
except ImportError as exc:  # pragma: no cover - dependency problem, not logic
    raise SystemExit(
        "chatterbox-tts is not installed in this Python environment. "
        "Run install/python.bat (Windows) or install/python.sh (Linux/macOS)."
    ) from exc

MODEL_REPO = "ResembleAI/chatterbox-turbo"

# Free VRAM needed to keep the ~3 GB of weights plus activations on the GPU.
# Below this the vocoder moves to the host instead of forcing the whole model
# onto the CPU (the transformer is the expensive half).
VOC_OFFLOAD_BELOW_GB = 4.2


def _free_vram_gb() -> float:
    try:
        free, _total = torch.cuda.mem_get_info()
        return free / 2**30
    except Exception:
        return 0.0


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


def _cached_snapshot() -> str:
    """Resolve the model from the local Hugging Face cache when it is complete.

    `from_pretrained` re-checks the Hub on every load (metadata round-trip,
    hash checks, symlink warnings). Once the checkpoint is cached, that is
    pure overhead on a slow single-machine pipeline - and one more network
    failure mode. Returns "" when the cache is missing or partial so the
    caller can fall back to a real download.
    """
    try:
        from huggingface_hub import snapshot_download

        return snapshot_download(MODEL_REPO, local_files_only=True)
    except Exception:
        return ""


def _debug(message: str) -> None:
    """Cheap opt-in trace for diagnosing load failures: CHATTERBOX_DEBUG=1."""
    if os.environ.get("CHATTERBOX_DEBUG"):
        print(f"  [tts] {message}", file=sys.stderr, flush=True)


# safetensors dtype tags -> NumPy dtypes. The Turbo checkpoint only ships F32
# and I64, but the small integer/float variants cost nothing to accept.
_SHARD_DTYPES = {
    "F64": "f8",
    "F32": "f4",
    "F16": "f2",
    "I64": "i8",
    "I32": "i4",
    "I16": "i2",
    "I8": "i1",
    "U8": "u1",
    "BOOL": np.bool_,
}


def _map_shard(path: Path):
    """Expose a safetensors shard as tensors without copying the file.

    `safetensors.load_file` reads the whole shard into private memory. The T3
    shard is 1.9 GB, so that read needs 1.9 GB of commit and Windows refuses
    it with error 1455 once other applications hold the page file - even
    though the file itself fits easily in RAM. A read-only `mmap` costs no
    commit; the OS pages the file in as the model touches it.

    Returns `(state_dict, mapping)`. Keep `mapping` alive for as long as the
    tensors are in use: they are views into it. Falls back to `load_file` if
    the shard uses a dtype NumPy cannot represent.
    """
    handle = os.open(path, os.O_RDONLY)
    try:
        mapping = mmap.mmap(handle, 0, access=mmap.ACCESS_READ)
    finally:
        os.close(handle)

    header_len = int.from_bytes(mapping[:8], "little")
    header = json.loads(mapping[8 : 8 + header_len].decode("utf-8"))
    if any(
        info.get("dtype") not in _SHARD_DTYPES
        for name, info in header.items()
        if name != "__metadata__"
    ):
        mapping.close()
        return load_file(path), None

    data_start = 8 + header_len
    state = {}
    for name, info in header.items():
        if name == "__metadata__":
            continue
        dtype = np.dtype(_SHARD_DTYPES[info["dtype"]])
        begin, end = info["data_offsets"]
        array = np.frombuffer(
            mapping,
            dtype=dtype,
            count=(end - begin) // dtype.itemsize,
            offset=data_start + begin,
        )
        with warnings.catch_warnings():
            # A read-only view is exactly what we want: inference never writes
            # to the checkpoint, and a copy would defeat the whole point.
            warnings.filterwarnings(
                "ignore", message="The given NumPy array is not writable"
            )
            tensor = torch.from_numpy(array)
        state[name] = tensor.reshape(info["shape"])
    return state, mapping


def _offload_vocoder(model) -> None:
    """Keep the vocoder on the CPU and feed it host tensors.

    The S3Gen vocoder derives its own device from its parameters and moves the
    reference embeddings across, so the only change needed is to hand it a
    CPU speech-token tensor. Its waveform output stays on the host, which is
    where `generate` reads it anyway.
    """
    model.s3gen.to("cpu").eval()
    original = model.s3gen.inference
    original_embed = model.s3gen.embed_ref

    def inference(speech_tokens, *args, **kwargs):
        if torch.is_tensor(speech_tokens):
            speech_tokens = speech_tokens.cpu()
        return original(speech_tokens, *args, **kwargs)

    def embed_ref(ref_wav, ref_sr, device=None, **kwargs):
        # The turbo wrapper asks for the model device; the vocoder now lives
        # on the host, so embed the reference there as well.
        return original_embed(ref_wav, ref_sr, device="cpu", **kwargs)

    model.s3gen.inference = inference
    model.s3gen.embed_ref = embed_ref


def _materialize_derived(module) -> None:
    """Give construction-time tensors real storage after a meta build.

    A meta device module has shapes but no storage. Checkpoint assignment
    fills the learned weights, but launch code also computes small tensors
    directly in `__init__` -- the vocoder fade window, the tokenizer's rotary
    table and the transformer's sinusoidal positions. No checkpoint carries
    them, so they are recomputed here exactly as upstream builds them.
    """
    try:
        from s3tokenizer.model_v2 import precompute_freqs_cis
    except Exception:  # pragma: no cover - older s3tokenizer layout
        precompute_freqs_cis = None

    for sub in module.modules():
        pe = getattr(sub, "pe", None)
        if isinstance(pe, torch.Tensor) and pe.is_meta:
            if hasattr(sub, "max_len"):
                # PositionalEncoding and friends derive `pe` from these three
                # constructor arguments; rebuilding one costs ~20 MB.
                fresh = type(sub)(sub.d_model, sub.dropout.p, sub.max_len)
                sub.pe = fresh.pe
            else:
                # EspnetRelPositionalEncoding stores no length: `pe` is
                # (2 * max_len - 1) wide and rebuilt through extend_pe.
                sub.pe = None
                sub.extend_pe(torch.zeros(1, (pe.size(1) + 1) // 2))
        freqs = getattr(sub, "freqs_cis", None)
        if isinstance(freqs, torch.Tensor) and freqs.is_meta:
            if precompute_freqs_cis is None:
                raise RuntimeError("cannot rebuild the speech tokenizer rotary table")
            sub.freqs_cis = precompute_freqs_cis(64, 1024 * 2)
        fade = getattr(sub, "trim_fade", None)
        if isinstance(fade, torch.Tensor) and fade.is_meta:
            half = fade.shape[0] // 2
            rebuilt = torch.zeros(fade.shape[0], dtype=fade.dtype)
            rebuilt[half:] = (torch.cos(torch.linspace(torch.pi, 0, half)) + 1) / 2
            sub.trim_fade = rebuilt


def _load_local_lean(model_dir: str, device: str) -> "ChatterboxTurboTTS":
    """Build the Turbo model from a local snapshot with a much lower peak.

    Two things differ from upstream `from_local`. First, each shard is exposed
    through a read-only file mapping and applied with `assign=True`, so the
    module parameters are views into the checkpoint rather than a second
    private copy of every weight. Second, T3 is created on the meta device, so
    no random initialisation of the 1.4 GB transformer is ever allocated. The
    model and its output are identical; only the loading sequence differs, and
    it lets the 350M checkpoint load without 1.9 GB of extra commit - which
    Windows otherwise refuses with error 1455 on a busy machine.

    Returns through the public loader if this chatterbox build exposes an
    unexpected API, so a future version still works.
    """
    try:
        import chatterbox.tts_turbo as turbo

        VoiceEncoder = turbo.VoiceEncoder
        T3 = turbo.T3
        T3Config = turbo.T3Config
        S3Gen = turbo.S3Gen
        Conditionals = turbo.Conditionals
        ChatterboxTTS = turbo.ChatterboxTurboTTS
    except AttributeError:
        print(
            "note: this chatterbox build has no memory-lean loader; "
            "using the standard one.",
            file=sys.stderr,
        )
        return ChatterboxTurboTTS.from_local(model_dir, device=device)

    ckpt = Path(model_dir)
    map_location = torch.device("cpu") if device in ("cpu", "mps") else None
    on_cuda = device.startswith("cuda")
    _debug(f"loading from {ckpt} on {device}")

    mappings = []

    def shard(name: str):
        """Map a checkpoint shard; `assign=True` below adopts the views."""
        state, mapping = _map_shard(ckpt / name)
        if mapping is not None:
            mappings.append(mapping)
        return state

    ve = VoiceEncoder()
    ve.load_state_dict(shard("ve.safetensors"), assign=True)
    ve.to(device).eval()
    _debug("voice encoder ready")

    # Turbo-specific hyper-parameters (mirrors upstream from_local).
    hp = T3Config(text_tokens_dict_size=50276)
    hp.llama_config_name = "GPT2_medium"
    hp.speech_tokens_dict_size = 6563
    hp.input_pos_emb = None
    hp.speech_cond_prompt_len = 375
    hp.use_perceiver_resampler = False
    hp.emotion_adv = False

    # T3 is 1.4 GB of parameters. Building it normally allocates a random
    # copy of every weight that is thrown away moments later by the
    # assignment below, and that transient copy is what the OS refuses when
    # the machine is busy. Meta tensors have shapes but no storage, so the
    # parameters can be assigned straight from the checkpoint with no peak.
    try:
        with torch.device("meta"):
            t3 = T3(hp)
        _debug("t3 allocated (meta)")
    except Exception:
        t3 = T3(hp)
        _debug("t3 allocated")

    state = shard("t3_turbo_v1.safetensors")
    _debug(f"t3 weights read ({len(state)} entries)")
    if "model" in state.keys():
        state = state["model"][0]
    t3.load_state_dict(state, assign=True)
    _debug("t3 weights applied")

    # A parameter or buffer that is still meta was not covered by the
    # checkpoint. Rebuild with real storage rather than run on empty memory.
    missing = [name for name, value in t3.named_parameters() if value.is_meta]
    missing += [name for name, value in t3.named_buffers() if value.is_meta]
    if missing:
        print(
            f"note: {len(missing)} T3 tensors were missing from the checkpoint; "
            "rebuilding with standard allocation.",
            file=sys.stderr,
        )
        t3 = T3(hp)
        t3.load_state_dict(state, assign=True)
        _debug("t3 rebuilt with real storage")
    del state
    gc.collect()
    del t3.tfmr.wte
    t3.to(device).eval()
    if on_cuda:
        # Every T3 parameter now lives on the card, so no CPU tensor points at
        # the checkpoint any more. Release the mapping before the next shard is
        # read: safetensors' own loader faults on this build while another
        # read-only mapping is alive in the same process.
        remaining = []
        for mapping in mappings:
            try:
                mapping.close()
            except BufferError:  # a view outlived the parameters
                remaining.append(mapping)
        mappings[:] = remaining
        _debug(f"t3 mapping released ({len(remaining)} still open)")

    # The vocoder is 1 GB and, like T3, is built normally only to have every
    # weight replaced by the checkpoint. On this machine that transient
    # allocation is what pushes the process over the commit limit, and the
    # safetensors read that follows then faults natively. Building it on the
    # meta device keeps the peak flat: shapes only, no storage.
    try:
        with torch.device("meta"):
            s3gen = S3Gen(meanflow=True)
        _debug("s3gen allocated (meta)")
    except Exception:
        s3gen = S3Gen(meanflow=True)
        _debug("s3gen allocated")
    # The transformer runs once per speech token and belongs on the GPU. The
    # vocoder runs once per clip, so on a card too small for both it stays on
    # the host and frees about 1 GB of VRAM at no meaningful cost.
    vocoder_device = device
    if on_cuda and _free_vram_gb() < VOC_OFFLOAD_BELOW_GB:
        vocoder_device = "cpu"
    # The CPU vocoder reads its weights in a different pattern than the
    # transformer; on the host it is loaded into normal memory (T3's mapping
    # already removed the 1.9 GB that used to make this read fail), while on
    # the GPU the mapped shard is copied once by `to()`.
    weights = (
        load_file(ckpt / "s3gen_meanflow.safetensors")
        if vocoder_device == "cpu"
        else shard("s3gen_meanflow.safetensors")
    )
    _debug("s3gen weights read")
    s3gen.load_state_dict(weights, strict=True, assign=True)
    _debug("s3gen weights applied")

    # Shapes came from the meta device; only checkpoint entries gained
    # storage. A meta parameter means the checkpoint does not match this build,
    # so fail loudly instead of generating noise from empty memory.
    meta_params = [name for name, value in s3gen.named_parameters() if value.is_meta]
    if meta_params:
        raise RuntimeError(
            "vocoder checkpoint is missing parameters: " + ", ".join(meta_params[:5])
        )
    _materialize_derived(s3gen)
    _debug("s3gen derived tensors materialized")

    del weights
    gc.collect()
    s3gen.to(vocoder_device).eval()

    tokenizer = AutoTokenizer.from_pretrained(ckpt)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token
    if len(tokenizer) != 50276:
        print(f"WARNING: Tokenizer len {len(tokenizer)} != 50276")

    conds = None
    builtin_voice = ckpt / "conds.pt"
    if builtin_voice.exists():
        conds = Conditionals.load(builtin_voice, map_location=map_location).to(device)
    _debug("model ready")

    model = ChatterboxTTS(t3, s3gen, ve, tokenizer, device, conds=conds)
    # The parameters are read-only views into those mappings, so the mappings
    # must outlive the model. Hang them off the transformer it already holds.
    t3._checkpoint_mappings = mappings
    if vocoder_device == "cpu":
        _offload_vocoder(model)
        _debug("vocoder kept on the CPU")
    return model


def _load_model(model_dir: str, device: str) -> "ChatterboxTurboTTS":
    resolved = model_dir or _cached_snapshot()
    try:
        if resolved:
            if not os.path.isdir(resolved):
                raise SystemExit(
                    f"CHATTERBOX_MODEL_DIR is not a directory: {resolved}\n"
                    "Point it at a local snapshot of ResembleAI/chatterbox-turbo "
                    "or leave it empty to use the Hugging Face cache."
                )
            return _load_local_lean(resolved, device)
        # First run downloads ~1.5 GB into the HF cache; later runs are local.
        return ChatterboxTurboTTS.from_pretrained(device=device)
    except (OSError, MemoryError, RuntimeError) as exc:
        if device != "cpu" and _insufficient_memory(exc):
            # The card could not hold the model. It still fits in system RAM,
            # so finish the run there instead of failing the pipeline.
            print(
                "note: the GPU did not have room for the voice model; "
                "continuing on the CPU.",
                file=sys.stderr,
            )
            gc.collect()
            try:
                torch.cuda.empty_cache()
            except Exception:
                pass
            if resolved:
                return _load_local_lean(resolved, "cpu")
            return ChatterboxTurboTTS.from_pretrained(device="cpu")
        if not _insufficient_memory(exc):
            raise
        raise SystemExit(
            "Not enough free memory to load the Chatterbox-Turbo voice model.\n"
            "Close a couple of memory-heavy applications, then retry.\n"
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
    active = next(model.t3.parameters()).device
    if active.type == "cuda":
        print(
            f"  voice device: cuda ({torch.cuda.get_device_name(active)})",
            file=sys.stderr,
            flush=True,
        )
    else:
        print(f"  voice device: {active.type}", file=sys.stderr, flush=True)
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
