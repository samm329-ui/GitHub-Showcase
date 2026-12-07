# ZERO & INFINITY Podcast — Implementation Plan V2.4.2

**Baseline specification:** [`SPECIFICATION_V2.4.2.md`](./SPECIFICATION_V2.4.2.md)
(locked product/architecture requirements — the full text lives there;
V2.3/V2.4 historical baselines, V2.4.1 retained previous candidate)
**Revision records:** [`CHANGELOG_V2.4.2.md`](./CHANGELOG_V2.4.2.md),
[`CHANGELOG_V2.4.1.md`](./CHANGELOG_V2.4.1.md),
[`CHANGELOG_V2.4.md`](./CHANGELOG_V2.4.md)
**Repository inspection:** [`PHASE0_INSPECTION_REPORT.md`](./PHASE0_INSPECTION_REPORT.md)
**Document status:** Implementation blueprint — pending V2.4.2 freeze approval
**Implementation status:** Not started

> The specification defines *what the system must do*; this plan defines
> *how we build and verify it inside this repository*. Locked requirements,
> thresholds, templates, rights rules, and acceptance criteria are **not**
> restated divergently here — they are in the specification and win in any
> conflict.

## 1. Authorization status (operator decision, 2026-12-06; V2.4.2 draft)

- [x] V2.3 documents saved into the repository (`docs/podcast/`).
- [x] V2.4 targeted revision drafted (`SPECIFICATION_V2.4.md`, this plan,
  `CHANGELOG_V2.4.md`) — V2.3 files unchanged.
- [x] V2.4.1 targeted amendment drafted (`SPECIFICATION_V2.4.1.md`, this
  plan, `CHANGELOG_V2.4.1.md`) — V2.4/V2.3 files unchanged.
- [x] V2.4.2 consistency amendment drafted (`SPECIFICATION_V2.4.2.md`,
  this plan, `CHANGELOG_V2.4.2.md`) — V2.4.1/V2.4/V2.3 files unchanged.
- [ ] Freeze approval (V2.4.2) — **not yet given**. Saving/drafting
  documents is not freeze approval, and the docs are not committed as
  a freeze.
- [ ] Phase 0 implementation — **not yet authorized**. No skeleton, config,
  manifest code, tests, or credential smoke call has been written.
- [x] Repository layout decision — **TypeScript channel adaptation**
  approved (see §2). The literal Python package tree in specification §15
  is superseded by the mapping in §3. V2.4 changes no layout decisions.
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
| `security/url_validation.py`, `redirect_validation.py`, `destination_validation.py` | `src/channels/podcast/security.ts` — URL rules (spec §6.2) **plus** approved-source registry matching (§6.5, registry version/hash recorded) **plus** connection-time egress enforcement with V2.4.2 scope classes (§6.6: Class S source traffic = Requirement A pinning + Requirement B manifest-aware validation, mechanism proven in Phase 1; Class A configured services e.g. Groq = exact-origin policy, Phase 0 inventory — never a Class S bypass) |
| `extract/probe.py`, `captions.py`, `caption_quality.py`, `audio.py` | `src/channels/podcast/extract.ts`, `caption-quality.ts` — probe returns creator identity + per-track subtitle metadata (§6.3); caption-quality implements §7.4 metric definitions |
| `transcribe/engine.py`, `chunking.py`, `benchmark.py`, `normalize.py` | `src/channels/podcast/transcribe.ts` (invocation/normalization) + **`tools/python/podcast_transcribe.py`**, **`tools/python/podcast_benchmark.py`** (Faster-Whisper runs in Python, per repo pattern) |
| `understand/prompts.py`, `argument.py`, `classify.py` | `src/channels/podcast/understand.ts` (via existing `groqChatCompletion`) |
| `script/generator.py`, `faithful.py`, `commentary.py`, `evidence.py` | `src/channels/podcast/script.ts`, `evidence.ts` (evidence contract + false-acceptance evaluation per spec §10.3; single-model limitation documented) |
| `voice/adapter.py`, `casting.py`, `mastering.py` | `src/channels/podcast/voice.ts` (thin adapter over existing `src/voice.ts` batch synthesis) |
| `templates/loader.py`, `waveform.py`, `music.py` | `src/channels/podcast/templates.ts`, `render.ts` |
| `render/composition.py`, `ffmpeg.py`, `export.py` | `src/channels/podcast/render.ts` |
| `validate/transcript.py`, `script.py`, `audio.py`, `video.py` | `src/channels/podcast/validate.ts` (reusing `src/qa.ts` probes where they fit) |
| `manifest/models.py`, `storage.py`, `recovery.py` | `src/channels/podcast/manifest.ts` (following `src/longform/checkpoint.ts`: SHA-256 fingerprints, atomic tmp+rename; plus spec §14.4 run/lock (process-start identity)/stale-running/SQLite-transaction semantics, §17.8 provenance, and the **single centralized `deriveReadiness`** for `render_ready`/`publication_cleared` (§13.1) that renderer/packaging/CLI must call, never reimplement) |
| `pipeline/orchestrator.py`, `stages.py`, `errors.py` | `src/channels/podcast/pipeline.ts`, `errors.ts` |
| `cli.py` | `src/channels/podcast/index.ts` (`npm run start:podcast`; `run.bat podcast --input "URL"` dispatch) |
| `config/podcast.config.json` | same path; loaded/validated by `src/channels/podcast/config.ts` (mirroring the `config/news-sources.json` loader pattern; secrets stay in `.env`). Plus `config/podcast-sources.json` (approved-source registry, spec §6.5; empty/missing fails closed) |
| `assets/podcast-templates/<category>/` | `assets/podcast/templates/<category>/` (repo precedent: `assets/github/`, `assets/news/`, `assets/longform/` + license registry; every `template.json` carries `template_status`, spec §12) |
| `output/podcast/BN-YYYY-NNN/`, `dataset/podcast-episodes.json` | `output/podcast/BN-YYYY-NNN/` (spec §14.4 atomic allocation) + **SQLite primary** `db/podcast-history.db` with per-episode JSON manifest as portable record — resolved in V2.4 (§6 decision 3); `dataset/podcast-episodes.json` superseded, never a competing source |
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
| **0** | Inspection, skeleton, credential audit | Existing tests still pass (baseline: 593/593, type-check clean); podcast package imports; config validates; manifest tests pass (incl. §14.4 lock/stale-running contracts); source-registry + provenance schemas defined; one live Groq smoke call through existing config as **Class A** traffic (exact configured origin; Class A inventory recorded — not dependent on the Phase 1 Class S mechanism); **hard gate:** endpoint unavailable → stop, escalate, never silently add an API |
| **1** | Extraction proof: URL security, **creator-identity validation (§6.5)**, **connection-time egress Requirements A+B (§6.6)**, YouTube/Instagram adapters, captions + §7.4 quality engine, audio extraction, retry/cleanup | Both adapters return structured results; unverified creators fail closed; Requirements A and B demonstrated separately (IPv6, CONNECT, DNS-rebinding, manifest-private-segment, env/proxy-bypass, helper-egress tests; proxy-only fails B); caption decisions match §7.4; Instagram viability outcome recorded honestly (verified-only = production success; never weakened); `INSTA_ACCESS_BLOCKED` remains correct; security/retry/cleanup tests pass |
| **2** | Local Faster-Whisper (start `small` CUDA float16 + VAD); whole-file vs chunked language benchmark + §8.4 stitching; CPU int8 fallback | Valid timestamped transcripts; Hindi/Hinglish preserved, no translation; chunk-boundary sentences intact; medium promoted only if **all** §8.1 gates pass (VRAM ≤3.0 GB, RTF ≤0.5, accuracy); benchmark + Hinglish evaluation reports preserved |
| **3** | Argument understanding, 9-category classification (≥0.60, margin ≥0.12, else stop), faithful + commentary scripts, independent evidence QA | Ambiguity stops the run; every substantive claim maps to transcript segments; unsupported/uncertain fails; false-acceptance measured with counts (N/n) on evaluation set against an operator-approved maximum recorded before production use — not derived from baseline, not retrospectively adjusted (§10.3); single-model limitation documented; one regeneration only; ≤125 s |
| **4** | Thin Chatterbox adapter (existing batch TTS + `prepareTtsText`), generic-narrator casting A/B/C (narrator reference is a phase entry prerequisite), mastering | Existing TTS untouched and passing; mascot preset is **not** the podcast default; no cloning/imitation; −14 LUFS, ≤−1 dBTP, ≤125 s measured on final mix; winning profile has recorded operator listening approval. Note: Turbo has no speed/pitch control — candidate B is FFmpeg post-processing, artifact-gated |
| **5** | Category template renderer: status-aware fallback (§12.1–12.2), blurred background, element-or-waveform (from real narration audio), title safe-zones, calibrated ducking (§12.5), export + validation | 1080×1920, 30 fps, H.264 + AAC, faststart; waveform from narration; source video never appears; placeholder renders are `render_ready: false` / `publication_cleared: false` by construction via the centralized §13.1 derivation; missing template degrades with a diagnostic, never a bare crash |
| **6** | End-to-end automation: orchestrator, manifest/resume (§14.4), SQLite history, launcher + CLI (incl. `--script-mode`), concurrency lock | One URL is sufficient; no manual downloads/credentials/media URLs; failed stage stops with a stable error code; resume reuses checksum-verified stages only; complete episode package with §13/§17.8 records per run; cleanup-failed (`failed`/`acknowledged_retained`, and `pending` pre-attempt) episodes are never `render_ready`/`publication_cleared`; §13.1 persistence order enforced (core manifest + package verified → derive → final manifest → SQLite); processing/rendering success never reported as publication clearance |
| **7** | Hardening & regression | GitHub + News + Podcast suites pass; security/recovery/output validation pass; no credentials in logs; known limitations documented; implementation frozen |

Definition of done: specification §23 (all checkboxes). Nothing in this
plan relaxes it.

## 5. Exact Phase 0 deliverables (when freeze is approved)

1. This document set already saved (specification + plan + inspection
   report) — done 2026-12-06, before freeze.
2. `src/channels/podcast/` skeleton: `types.ts` (Transcript / Understanding
   / ScriptResult contracts, spec §17 incl. §17.8 provenance), `errors.ts`
   (stable codes, §17.7 incl. identity/egress/lock codes), `categories.ts`
   (nine categories + thresholds), `config.ts` +
   `config/podcast.config.json` (validated, non-secret) +
   `config/podcast-sources.json` registry schema (empty fails closed),
   `manifest.ts` (stage states §14.3, atomic persistence, hash-based
   skip/invalidate, §14.4 run/lock with process-start identity +
   stale-running + SQLite transaction boundaries, atomic
   `BN-YYYY-NNN` allocation, centralized `deriveReadiness` §13.1).
3. Deterministic offline tests: config validation (incl. empty-registry
   fail-closed, `max_retry_wait_seconds`), category threshold/margin
   logic, manifest fingerprint/resume/invalidation/stale-running
   recovery, PID-reuse lock test, readiness-derivation matrix
   (every §13.1 condition incl. `pending` cleanup and
   `manifest_persisted`/`package_complete` inputs), episode-ID
   uniqueness under simulated contention, error shape. No network.
4. Credential audit artifact: present/missing booleans only (already
   inventoried in the inspection report: `GROQ_API_KEY` present; no values
   read) **plus one minimal live smoke call** via `groqChatCompletion()`
   as Class A traffic (§6.6 scope), with the Class A inventory
   (configured origin, TLS/redirect behaviour) recorded.
5. Re-run `npm run check` + `npm test` against the 593-test baseline;
   report; **stop before Phase 1**.

## 6. Open decisions and operator-supplied items

| # | Item | Needed by | Status |
|---|---|---|---|
| 1 | V2.4.2 freeze + Phase 0 authorization (separate decisions) | Before any code | **Pending** (docs-only revisions so far, still unfrozen; docs not committed as a freeze) |
| 2 | `NarrationSegment.purpose`: add a podcast purpose or map onto existing values. `purpose` is a GitHub-specific union (`src/types.ts:273`); exhaustive switches will surface breakage at type-check | Phase 0 interfaces / Phase 4 adapter | Open — resolve in Phase 0 design |
| 3 | Episode log storage | Phase 0 manifest / Phase 6 packaging | **Resolved in V2.4:** SQLite primary (`db/podcast-history.db`, repo precedent) + per-episode JSON manifest; spec JSON log superseded (spec §14) |
| 4 | Evidence-checker independence with a single LLM | Phase 3 | **Strengthened in V2.4, acceptance rule fixed in V2.4.1, limitation stands:** separate call + judging contract, checker cites its own evidence, pipeline rejects unsupported/uncertain regardless of confidence; honestly labelled model-assisted; gated by false-acceptance evaluation with N/n counts against an **operator-approved maximum recorded before production use** — never derived from the baseline or adjusted retrospectively (spec §10.3) |
| 5 | One public Acharya Prashant YouTube URL + one public Instagram Reel URL for real extraction proof | Phase 1 | Not yet supplied |
| 6 | `yt-dlp` install route: pip package into `.venv` (add to `requirements.txt`) vs standalone binary; pin + record tested version | Phase 1 | Open; needs `yt-dlp` — currently absent (PATH and `.venv` checked, re-verified 2026-12-06) |
| 7 | Generic wise-narrator reference clip(s) for A/B/C audition (existing committed clips are GitHub mascot + News commentator — neither is the podcast default) | Phase 4 entry | Open; prerequisite, and scoring requires operator listening |
| 8 | Nine category template sets (background ≥1080×1920, element, music) with confirmed usage rights | Phase 5 | Not yet supplied; generated placeholder may unblock renderer tests only (`render_ready: false`) |
| 9 | Hindi/Hinglish sample recordings (or suitable-caption fixtures) for the Phase 1 caption/Hinglish evaluation, Phase 2 chunking/model benchmark, and §7 threshold calibration | Phases 1–2 | Not yet supplied |
| 10 | Approved-source registry entries: Acharya Prashant channel/account IDs per platform (spec §6.5) | Phase 1 (schema: Phase 0) | Not yet supplied; empty registry fails closed by design |
| 11 | Connection-time egress mechanism incl. CDN-destination handling | Phase 1 | Open design decision, scoped in V2.4.2: Class S source traffic needs Requirement A (pinning; CONNECT proxy can satisfy) **and** Requirement B (manifest-aware validation; CONNECT proxy alone cannot), each demonstrated, limitations documented, unenforced fallback prohibited; Class A configured services (Groq) follow exact-origin policy and are inventoried in Phase 0 (spec §6.6 scope) |
| 12 | Caption/Hinglish/chunking thresholds | Phases 1–2 | Provisional in spec (§7.4 incl. translated-track and zero/invalid-VAD rules; §8.4 dedup token-F1 candidate); freeze numbers only from measured evaluations — no invented constants |
| 13 | Instagram anonymous metadata: does it expose a stable account ID? | Phase 1 | Unknown until measured; record viability outcome verified / extracted-but-unverifiable / blocked (spec §6.4). Only verified is production success — identity checks are not weakened to manufacture a pass |
| 14 | Operator-approved maximum false-acceptance rate (evidence QA) | Phase 3 (decision before production use) | Not yet set — deliberately not derived from any baseline (none measured yet); operator decision recorded with the evaluation report (spec §10.3) |

## 7. Baseline facts this plan rests on (2026-12-06)

**Re-verified independently for V2.4 (2026-12-06):** `npm run check`
PASS; `npm test` 593 pass / 0 fail / 130 suites; Node v24.12.0;
FFmpeg/ffprobe 8.1.2; GTX 1650 4096 MiB; `.venv` `faster_whisper` 1.2.1
importable, `yt_dlp` absent (module and PATH); referenced integration
files present (`src/groq.ts`, `src/voice.ts`,
`tools/python/chatterbox-tts.py`, `src/tts-text.ts`,
`src/pronunciation.ts`, `src/python.ts`, `src/longform/checkpoint.ts`,
`src/qa.ts`); no `showwaves` in `src/`. Working tree note: `docs/podcast/`
itself is currently untracked — committing it is part of the freeze step,
not automatic.

From [`PHASE0_INSPECTION_REPORT.md`](./PHASE0_INSPECTION_REPORT.md):
clean tree at `aba03be`; `npm run check` PASS; `npm test` 593 pass /
0 fail; Node v24.12.0; FFmpeg/ffprobe 8.1.2; GTX 1650 4 GB (the spec's
benchmark target); `.venv` Python 3.12.10 with `faster_whisper` already
installed (currently used only as CPU-int8 `base.en` alignment fallback in
`tools/python/align_audio.py` — the Hindi transcription path is new work);
`GROQ_API_KEY` present, value never read; no `yt-dlp`, no podcast code,
no podcast assets anywhere in the repository.

## 8. Immediate next step

Conduct the targeted recheck of V2.4.2 (`CHANGELOG_V2.4.2.md` maps
every amendment to its review issue; earlier layers in
`CHANGELOG_V2.4.1.md` / `CHANGELOG_V2.4.md`), then decide —
separately — freeze approval (V2.4.2) and Phase 0 authorization
(§5 of this plan), or hold at documentation. Phase 1 (real URL
extraction proof) additionally needs: operator URLs
(**Implementation Plan §6, decision #5**; technical requirement Spec
§6.4/§18 Phase 1), approved-source registry entries (**Implementation
Plan §6, decision #10**; Spec §6.5), the Instagram viability outcome
(**Implementation Plan §6, decision #13**; Spec §6.4), and Requirement
A+B egress proof for Class S traffic (**Implementation Plan §6,
decision #11**; Spec §6.6). Do not implement the pipeline in one pass
(Specification §22). No production code is authorized by the V2.4.2
draft itself.
