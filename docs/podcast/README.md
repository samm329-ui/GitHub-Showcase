# ZERO & INFINITY Podcast — Implementation Guide

Implemented system for [`SPECIFICATION_V2.4.2.md`](./SPECIFICATION_V2.4.2.md)
(build roadmap: [`IMPLEMENTATION_PLAN_V2.4.2.md`](./IMPLEMENTATION_PLAN_V2.4.2.md)).
This guide describes what the code actually does today — including what is
blocked on operator inputs. It is not a freeze record: freeze approval and
Phase 0+ authorization are recorded in the implementation plan §1.

## Run it

```powershell
# validate config/registry/Class-A without extraction (reports operator blockers)
npm run start:podcast -- --validate-only

# full run (needs every operator input below)
run.bat podcast --input "https://www.youtube.com/watch?v=..."
npm run start:podcast -- --input "URL" --script-mode faithful|commentary --category gita

# resume an interrupted episode
npm run start:podcast -- --resume BN-2026-001
```

Requires: Node ≥22.5, FFmpeg/ffprobe on PATH, `.venv` Python with
`faster-whisper` + `yt-dlp` (`pip install -r requirements.txt`), `GROQ_API_KEY`
in `.env` for the LLM stages.

## Operator inputs required before a live production run

| Input | Where | Effect if missing |
|---|---|---|
| Approved creator entries (platform channel/account IDs) | `config/podcast-sources.json` | Every live source fails closed `SOURCE_IDENTITY_UNVERIFIED` |
| Test source URLs (YouTube + Instagram) | CLI `--input` | No live extraction proof possible |
| Narrator reference + listening approval | `config/podcast.config.json` → `voice.approved`, `voice.reference_path` | Voice stage blocks `VOICE_NOT_APPROVED` |
| Category template sets (background/element/music) with rights | `assets/podcast/templates/<category>/` | Only generated `test_placeholder` renders; never `render_ready` |
| Maximum false-acceptance rate for evidence QA | `config/podcast.config.json` → `evidence.max_false_acceptance_rate` | Evaluation reports `bound_not_approved` (checker still runs per-episode) |
| Source permission / publishing rights / publication approval / music rights | Episode rights record fields (operator evidence only) | `publication_cleared` stays `false` — correctly |

## Architecture (modules under `src/channels/podcast/`)

| Module | Responsibility |
|---|---|
| `types.ts` | Contracts: Transcript, Understanding, ScriptResult, rights/readiness, manifest, registry, error codes |
| `security.ts` | URL validation, creator-registry matching, IPv4/IPv6 classification, Requirement-A CONNECT proxy (resolve→classify→pin→dial), pinned fetch, Class-A endpoint policy |
| `extract.ts` | yt-dlp probe/download (arg arrays, env-routed via proxy), Requirement-B manifest segment validation, subtitle parsing, temp-media cleanup |
| `caption-quality.ts` | §7.4 metrics (speech + duration-proxy bases, zero/invalid-VAD, translated tracks), Hinglish evidence (`hi/en/mixed/uncertain`), §8.4 chunk reconciliation |
| `transcribe.ts` + `tools/python/podcast_transcribe.py` | Faster-Whisper small/CUDA→CPU-int8 fallback (soundfile decode; DLL dirs injected for cuBLAS), chunk raw segments → TS reconciliation |
| `understand.ts`, `script.ts`, `evidence.ts` | Understanding + 9-category classification (0.60/0.12), faithful/commentary scripts with claim→segment mapping, separate evidence checker (no generator confidence; one regeneration), frozen-set evaluation with N/n counts |
| `voice.ts` | Thin adapter over existing batch Chatterbox (`synthesizeSegments`/`concatChunks`), beat splitting, loudnorm mastering, audition helpers (EQ / pitch-tempo post-processing) |
| `templates.ts`, `render.ts` | Template resolution (category→default→placeholder), alpha/coverage validation, FFmpeg composition (blurred bg, element or narration waveform, safe-zone title, −26 dB bus + sidechain ducking, loudnorm to −14 LUFS), full output validation (codecs, dims, fps, frame count, black/silence, loudness) |
| `manifest.ts` | Per-episode JSON manifest (recovery truth) + SQLite history (`db/podcast-history.db`, derived index), atomic `BN-YYYY-NNN` allocation, PID+process-start lock, stale-stage recovery, **the single `deriveReadiness`** |
| `pipeline.ts` | Orchestration with injectable deps, stage hashes, resume reuse (verified transcript), §13.1 persistence order |
| `index.ts`, `class-a.ts` | CLI (`--input/--category/--script-mode/--resume/--acknowledge-retained/--validate-only`), Class-A Groq inventory |

Python helpers: `tools/python/podcast_transcribe.py` (`--selftest` = chunk
arithmetic + import check, no model load), `tools/python/podcast_benchmark.py`
(Spec §8.1 gates; missing samples ⇒ blocked report exit 2, never a fake pass).

## Security boundaries (honest status)

- **Class S Requirement A** — implemented + tested: CONNECT proxy resolves,
  classifies every answer, dials the pinned IP; private/loopback/link-local/
  multicast/reserved (v4+v6, incl. v4-mapped) rejected; rebinding rejected.
- **Class S Requirement B** — implemented + tested: probe-first flow validates
  every discovered format/manifest/subtitle URL, then fetches manifests
  through the pinned proxy and validates segment URLs *before* any media
  download. A CONNECT proxy alone cannot do this; we don't claim it does.
  Limitation: enforcement is a configured subprocess route, not an OS
  firewall — a hostile local process bypassing our env is out of model.
- **Class A** — Groq endpoint validated as exact configured HTTPS origin;
  live smoke call verified 2026-12-06 (model `openai/gpt-oss-120b`).
- Secrets: `.env` only, never logged; registry/config hold no credentials.

## Recovery, readiness, rights

Manifest is truth, SQLite is index (repaired from manifest on mismatch).
Resume reuses only hash-verified stage outputs; interrupted `running`
stages invalidate as `STAGE_INTERRUPTED`. `render_ready` and
`publication_cleared` come only from `deriveReadiness` after the §13.1
persistence order (validate → package → core manifest → flags → derive →
final manifest → SQLite). Source identity is machine evidence (§6.5
registry record); permission/rights/approval/music are operator evidence —
never conflated, never auto-granted. Publishing is always manual.

## Tests

```powershell
npm run check
npm test                      # includes tests/podcast-*.test.ts (offline, deterministic)
python tools/python/podcast_transcribe.py --selftest
python tools/python/podcast_benchmark.py --selftest
npm run podcast:benchmark -- --samples samples.json --out report.json
```

Podcast tests stub the LLM/extractor/TTS where external services would be
required and say so; rendering, loudness, manifest/SQLite/lock, proxy and
manifest-validation tests exercise real local sockets/FFmpeg. Live
YouTube/Instagram extraction is **not** covered by tests (needs operator
URLs + registry entries) and is reported as unverified, not passing.

## Known limitations

- Live extraction unverified until operator supplies URLs + registry IDs.
- GPU transcription works in this venv only because the TS spawner puts
  torch/ctranslate2 DLL dirs on the child PATH (cuBLAS); CPU int8 fallback
  is proven. Medium model not promoted (no Hindi benchmark samples yet).
- Evidence checker is same-model (Groq) assistance, not factual proof;
  production use needs the operator-approved false-acceptance bound.
- Instagram anonymous viability (stable account ID availability) is
  unmeasured until a real Reel probe; outcome may be "extracted but
  unverifiable" — recorded honestly, never weakened around.
- Template sets, narrator approval, and all rights fields are operator
  inputs; placeholders render for tests but are never `render_ready`.
