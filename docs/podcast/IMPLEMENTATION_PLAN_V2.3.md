# ZERO & INFINITY Podcast — Implementation Plan V2.3

**Baseline specification:** [`SPECIFICATION_V2.3.md`](./SPECIFICATION_V2.3.md)
(locked product/architecture requirements — the full text lives there)
**Repository inspection:** [`PHASE0_INSPECTION_REPORT.md`](./PHASE0_INSPECTION_REPORT.md)
**Document status:** Implementation blueprint — pending V2.3 freeze approval
**Implementation status:** Not started

> The specification defines *what the system must do*; this plan defines
> *how we build and verify it inside this repository*. Locked requirements,
> thresholds, templates, rights rules, and acceptance criteria are **not**
> restated divergently here — they are in the specification and win in any
> conflict.

## 1. Authorization status (operator decision, 2026-12-06)

- [x] V2.3 documents saved into the repository (`docs/podcast/`).
- [ ] V2.3 freeze approval — **not yet given**.
- [ ] Phase 0 implementation — **not yet authorized**. No skeleton, config,
  manifest code, tests, or credential smoke call has been written.
- [x] Repository layout decision — **TypeScript channel adaptation**
  approved (see §2). The literal Python package tree in specification §15
  is superseded by the mapping in §3.
- [ ] Phase 1+ — not authorized; each phase gate must pass before the next
  phase starts (specification §18, Rule 11).

## 2. Why the layout is adapted (not rewritten)

This repository is TypeScript/Node ESM first. Python exists only as
subprocess helpers for TTS/alignment. Building `src/podcast/*.py` literally
would duplicate working infrastructure — the Groq client
(`src/groq.ts`), batch Chatterbox synthesis (`src/voice.ts` +
`tools/python/chatterbox-tts.py`), pronunciation/text preparation
(`src/tts-text.ts`, `src/pronunciation.ts`), Python resolution
(`src/python.ts`), FFmpeg/ffprobe invocation (argument-array `execFile`
throughout `src/`), loudness measurement (`src/qa.ts`), and checkpointed
resume (`src/longform/checkpoint.ts`) — violating specification Rules 1
and 12. Specification §15 itself requires adapting placement to repository
conventions, and §15's logical structure is preserved by the mapping in §3.

## 3. Module mapping: specification §15 → this repository

| Specification §15 (Python) | This repository (TypeScript unless noted) |
|---|---|
| `adapters/base.py`, `youtube.py`, `instagram.py` | `src/channels/podcast/extract.ts` (yt-dlp via `execFile` arg array, like existing FFmpeg calls) |
| `security/url_validation.py`, `redirect_validation.py`, `destination_validation.py` | `src/channels/podcast/security.ts` |
| `extract/probe.py`, `captions.py`, `caption_quality.py`, `audio.py` | `src/channels/podcast/extract.ts`, `caption-quality.ts` |
| `transcribe/engine.py`, `chunking.py`, `benchmark.py`, `normalize.py` | `src/channels/podcast/transcribe.ts` (invocation/normalization) + **`tools/python/podcast_transcribe.py`**, **`tools/python/podcast_benchmark.py`** (Faster-Whisper runs in Python, per repo pattern) |
| `understand/prompts.py`, `argument.py`, `classify.py` | `src/channels/podcast/understand.ts` (via existing `groqChatCompletion`) |
| `script/generator.py`, `faithful.py`, `commentary.py`, `evidence.py` | `src/channels/podcast/script.ts`, `evidence.ts` |
| `voice/adapter.py`, `casting.py`, `mastering.py` | `src/channels/podcast/voice.ts` (thin adapter over existing `src/voice.ts` batch synthesis) |
| `templates/loader.py`, `waveform.py`, `music.py` | `src/channels/podcast/templates.ts`, `render.ts` |
| `render/composition.py`, `ffmpeg.py`, `export.py` | `src/channels/podcast/render.ts` |
| `validate/transcript.py`, `script.py`, `audio.py`, `video.py` | `src/channels/podcast/validate.ts` (reusing `src/qa.ts` probes where they fit) |
| `manifest/models.py`, `storage.py`, `recovery.py` | `src/channels/podcast/manifest.ts` (following `src/longform/checkpoint.ts`: SHA-256 fingerprints, atomic tmp+rename) |
| `pipeline/orchestrator.py`, `stages.py`, `errors.py` | `src/channels/podcast/pipeline.ts`, `errors.ts` |
| `cli.py` | `src/channels/podcast/index.ts` (`npm run start:podcast`; `run.bat podcast --input "URL"` dispatch) |
| `config/podcast.config.json` | same path; loaded/validated by `src/channels/podcast/config.ts` (mirroring the `config/news-sources.json` loader pattern; secrets stay in `.env`) |
| `assets/podcast-templates/<category>/` | `assets/podcast/templates/<category>/` (repo precedent: `assets/github/`, `assets/news/`, `assets/longform/` + license registry) |
| `output/podcast/BN-YYYY-NNN/`, `dataset/podcast-episodes.json` | same paths (spec §14; JSON-vs-SQLite episode log is an open decision, §6) |
| tests (pytest assumed by spec) | `tests/podcast-*.test.ts` (`node:test`, repo standard) + `tests/fixtures/podcast/`; injectable LLM/ASR/TTS/adapter interfaces for offline determinism (spec §19) |

Existing files changed only additively, and only in their phase:
`run.bat`/`run.sh`/`run.command` (menu + dispatch, Phase 6),
`package.json` (`start:podcast`, Phase 6), `requirements.txt`
(`yt-dlp`, Phase 1). `src/types.ts` (`NarrationSegment.purpose`) only if
the Phase 0 interface decision requires a new purpose value (§6).

## 4. Phase roadmap and gates

Full task lists and acceptance criteria: specification §18. No phase
starts until the previous phase's acceptance criteria pass.

| Phase | Objective | Exit gate (summary) |
|---|---|---|
| **0** | Inspection, skeleton, credential audit | Existing tests still pass (baseline: 593/593, type-check clean); podcast package imports; config validates; manifest tests pass; one live Groq smoke call through existing config; **hard gate:** endpoint unavailable → stop, escalate, never silently add an API |
| **1** | Extraction proof: URL security, YouTube/Instagram adapters, captions + quality engine, audio extraction, retry/cleanup | Both adapters return structured results; caption decisions match spec §7; Instagram never attempts auth bypass (`INSTA_ACCESS_BLOCKED` is correct); security/retry/cleanup tests pass |
| **2** | Local Faster-Whisper (start `small` CUDA float16 + VAD); whole-file vs chunked language benchmark; CPU int8 fallback | Valid timestamped transcripts; Hindi/Hinglish preserved, no translation; medium promoted only if **all** §8.1 gates pass (VRAM ≤3.0 GB, RTF ≤0.5, accuracy); benchmark report preserved |
| **3** | Argument understanding, 9-category classification (≥0.60, margin ≥0.12, else stop), faithful + commentary scripts, independent evidence QA | Ambiguity stops the run; every substantive claim maps to transcript segments; unsupported/uncertain fails; one regeneration only; ≤125 s |
| **4** | Thin Chatterbox adapter (existing batch TTS + `prepareTtsText`), generic-narrator casting A/B/C, mastering | Existing TTS untouched and passing; no cloning/imitation; −14 LUFS, ≤−1 dBTP, ≤125 s measured on final mix. Note: Turbo has no speed/pitch control — candidate B is FFmpeg post-processing, artifact-gated; A/B/C scoring needs human listening |
| **5** | Category template renderer: fallback chain, blurred background, element-or-waveform (from real narration audio), title, ducked music, export + validation | 1080×1920, 30 fps, H.264 + AAC, faststart; waveform from narration; source video never appears; missing template degrades with a diagnostic, never a bare crash |
| **6** | End-to-end automation: orchestrator, manifest/resume, launcher + CLI, concurrency lock | One URL is sufficient; no manual downloads/credentials/media URLs; failed stage stops with a stable error code; resume reuses hash-valid stages only; complete episode package per run |
| **7** | Hardening & regression | GitHub + News + Podcast suites pass; security/recovery/output validation pass; no credentials in logs; known limitations documented; implementation frozen |

Definition of done: specification §23 (all checkboxes). Nothing in this
plan relaxes it.

## 5. Exact Phase 0 deliverables (when freeze is approved)

1. This document set already saved (specification + plan + inspection
   report) — done 2026-12-06, before freeze.
2. `src/channels/podcast/` skeleton: `types.ts` (Transcript / Understanding
   / ScriptResult contracts, spec §17), `errors.ts` (stable codes, §17.7),
   `categories.ts` (nine categories + thresholds), `config.ts` +
   `config/podcast.config.json` (validated, non-secret), `manifest.ts`
   (stage states §14.3, atomic persistence, hash-based skip/invalidate).
3. Deterministic offline tests: config validation, category
   threshold/margin logic, manifest fingerprint/resume/invalidation,
   error shape. No network.
4. Credential audit artifact: present/missing booleans only (already
   inventoried in the inspection report: `GROQ_API_KEY` present; no values
   read) **plus one minimal live smoke call** via `groqChatCompletion()`.
5. Re-run `npm run check` + `npm test` against the 593-test baseline;
   report; **stop before Phase 1**.

## 6. Open decisions and operator-supplied items

| # | Item | Needed by | Status |
|---|---|---|---|
| 1 | V2.3 freeze + Phase 0 authorization | Before any code | **Pending** (operator chose "save docs only" on 2026-12-06) |
| 2 | `NarrationSegment.purpose`: add a podcast purpose or map onto existing values. `purpose` is a GitHub-specific union (`src/types.ts:273`); exhaustive switches will surface breakage at type-check | Phase 0 interfaces / Phase 4 adapter | Open — resolve in Phase 0 design |
| 3 | Episode log: spec JSON (`dataset/podcast-episodes.json`) vs repo SQLite precedent (`db/*-history.db`) | Phase 0 manifest / Phase 6 packaging | Open |
| 4 | Evidence-checker independence with a single LLM: separate call + judging contract on the same Groq model; pipeline code enforces fail-on-uncertain regardless of generator confidence | Phase 3 | Open design point (inspection §4.5) |
| 5 | One public Acharya Prashant YouTube URL + one public Instagram Reel URL for real extraction proof | Phase 1 | Not yet supplied |
| 6 | `yt-dlp` install route: pip package into `.venv` (add to `requirements.txt`) vs standalone binary | Phase 1 | Open; needs `yt-dlp` — currently absent (PATH and `.venv` checked) |
| 7 | Generic wise-narrator reference clip(s) for A/B/C audition (existing committed clips are GitHub mascot + News commentator) | Phase 4 | Open; scoring requires operator listening |
| 8 | Nine category template sets (background ≥1080×1920, element, music) with confirmed usage rights | Phase 5 | Not yet supplied; generated placeholder may unblock renderer tests only |
| 9 | Hindi/Hinglish sample recordings (or suitable-caption fixtures) for the Phase 2 chunking/model benchmark | Phase 2 | Not yet supplied |

## 7. Baseline facts this plan rests on (2026-12-06)

From [`PHASE0_INSPECTION_REPORT.md`](./PHASE0_INSPECTION_REPORT.md):
clean tree at `aba03be`; `npm run check` PASS; `npm test` 593 pass /
0 fail; Node v24.12.0; FFmpeg/ffprobe 8.1.2; GTX 1650 4 GB (the spec's
benchmark target); `.venv` Python 3.12.10 with `faster_whisper` already
installed (currently used only as CPU-int8 `base.en` alignment fallback in
`tools/python/align_audio.py` — the Hindi transcription path is new work);
`GROQ_API_KEY` present, value never read; no `yt-dlp`, no podcast code,
no podcast assets anywhere in the repository.

## 8. Immediate next step

Freeze V2.3 and authorize Phase 0 (§5), or hold at documentation. Phase 1
(real URL extraction proof) additionally needs the operator URLs in §6.5.
Do not implement the pipeline in one pass (specification §22).
