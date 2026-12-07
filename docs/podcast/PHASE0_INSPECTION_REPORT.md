# ZERO & INFINITY Podcast — Phase 0 Repository Inspection Report

**Specification baseline:** V2.3 (pending freeze approval)
**Inspection date:** 2026-12-06
**Repository HEAD:** `aba03be` (clean working tree at inspection time)
**Scope of this report:** Inspection only. No production code was written,
no pipeline phase was started, and no credential value was read or printed.

---

## 1. Verdict

The existing repository **can** support the podcast module as an additive
extension, without a rewrite and without new paid services or credentials —
**provided** the spec's proposed Python package layout (§15) is adapted to
this repository's actual conventions, as §15 itself instructs
("adapt naming and module placement to its conventions").

The one hard gate that is **not yet proven** is the live LLM smoke call
(§18 Phase 0, task 17). Configuration and key presence are confirmed;
the smoke call itself was deliberately not performed during an
inspection-only pass. It is the first task of an authorized Phase 0.

## 2. Baseline regression results (recorded 2026-12-06)

| Check | Result |
|---|---|
| `git status` | clean |
| `npm run check` (tsc, src+tests+tools) | **PASS** |
| `npm test` (`node --import tsx --test tests/**/*.test.ts`) | **593 pass / 0 fail / 130 suites** (~13 s) |
| Node | v24.12.0 (repo requires ≥22.5) |
| FFmpeg / FFprobe | 8.1.2 on PATH |
| GPU | NVIDIA GeForce GTX 1650, 4096 MiB — matches the spec's Phase 2 target hardware |
| Python `.venv` | 3.12.10; `torch`, `chatterbox`, `soundfile`, `faster_whisper`, `numpy`, `scipy`, `PIL` importable; `yt_dlp` **absent** |

## 3. What exists today, mapped to the spec

### 3.1 Application shape

This is a **TypeScript/Node ESM** application (`"type": "module"`, tsx).
Python is used only as a subprocess helper for TTS and audio alignment
(`tools/python/*.py`, invoked via `execFile` argument arrays in
`src/voice.ts`, never through a shell). There is no pytest infrastructure;
tests are `node:test` files in `tests/*.test.ts` (46 files).

Channels today:

| Channel | Entry point | Config pattern |
|---|---|---|
| GitHub Showcase (9:16) | `src/index.ts` (`npm run start`) | `src/config.ts` constants + env |
| Lazy News (9:16) | `src/channels/news/index.ts` (`npm run start:news`) | `config/news-sources.json` registry + types |
| Octavia Long-form (16:9) | `src/longform/index.ts` (`npm run start:longform`) | `src/longform/config.ts` profile object + env overrides |

Launcher: `run.bat` / `run.sh` / `run.command` — menu `[1] GitHub`,
`[2] News`, `[R] Rate`, `[0] Exit`; direct dispatch `github`, `news`,
`longform`. `run.bat` preflights Chrome/FFmpeg/FFprobe/Python before
anything runs.

### 3.2 LLM (spec §5, §10, §17 — reuse: CONFIRMED)

- Client: `groqChatCompletion()` in `src/groq.ts` — one HTTP request per
  call, JSON-object response format by default, injectable `fetchImpl`/
  `sleep` for tests, token-usage logging, `Retry-After`-honouring backoff,
  key rotation via `GROQ_API_KEYS`.
- Configuration: `src/config.ts` — `GROQ_MODEL` (default
  `openai/gpt-oss-120b`), `GROQ_BASE_URL`, timeouts/retries/token caps.
- Credential audit (names/presence only, values never read):
  `GROQ_API_KEY` **present**, `GITHUB_TOKEN` **present**,
  `GROQ_MODEL` unset (default applies), `GUARDIAN_API_KEY` absent.
- Precedent for podcast Phase 3: `src/llm-script.ts` already does
  one-Groq-call → sanitized JSON segments → at most one "shorten" retry
  when over the duration ceiling, failing loudly on unrecoverable drafts.
  The podcast script stage (target 110 s / max 125 s, one tighten retry)
  is the same shape with different numbers.
- Precedent for evidence QA: Lazy News verifies claims deterministically
  against an evidence ledger (`src/channels/news/claims.ts`,
  `ledger.ts`). The podcast checker is different (independent LLM call
  judging support classes against transcript segments) — see §4.5.

### 3.3 TTS / voice (spec §11 — reuse: CONFIRMED, with two frictions)

- Batch synthesis: `synthesizeSegments()` in `src/voice.ts` loads the
  model once per video via `tools/python/chatterbox-tts.py --manifest`,
  retries the batch, falls back per-segment, and returns **measured**
  chunk durations. `concatChunks()` joins with the shared pause schedule.
- Text preparation: `prepareTtsText()` in `src/tts-text.ts` (Markdown/code/
  URL stripping, number/acronym expansion, pronunciation dictionary from
  `src/pronunciation.ts`) is applied inside `voice.ts` automatically.
- Voice selection: `VOICE_PRESET` in `src/config.ts` currently resolves to
  the GitHub mascot clip (`assets/github/voice/mascot-reference.wav`) via
  `CHATTERBOX_VOICE`/`CHATTERBOX_REFERENCE`. Lazy News uses its own
  commentator clip (`assets/news/voice/`). A podcast preset must be a
  **separate** reference choice — see frictions below.
- Python resolution: `src/python.ts` (`PYTHON` env → repo `.venv` → PATH,
  `find_spec` probe) and `tools/run-python.mjs` for npm scripts. Any new
  Python helper must go through these, not a new resolver.

Frictions:
1. **No speed/pitch control exists.** Chatterbox-Turbo has no `speed`,
   `exaggeration`, or `cfg_weight` (documented in `src/config.ts` and
   `tools/python/chatterbox-tts.py`). Spec Phase 4 candidate B
   ("pitch/tempo variation") can therefore only be an FFmpeg
   post-process (`atempo`/pitch shift) on synthesized audio, gated on
   artifact-freedom — it cannot be a TTS setting.
2. **`NarrationSegment.purpose` is GitHub-specific** (`src/types.ts:273`,
   a `SegmentPurpose` union of repo-specific values). The podcast voice
   adapter (Phase 4) must either add a purpose value (exhaustive switches
   elsewhere will catch breakage via `npm run check`) or map beats onto
   existing values. This is a Phase 0 interface decision, not an afterthought.
3. Voice casting A/B/C scoring (naturalness, warmth, fatigue…) includes
   human listening judgements. Code can generate candidates; the operator
   must score them. The candidate reference clips to audition do not yet
   include a designated "generic wise narrator" — an operator decision.

### 3.4 Transcription (spec §8 — dependency present, pipeline absent)

- `faster-whisper>=1.0` is already in `requirements.txt` and importable
  in `.venv`. Its only current use is `tools/python/align_audio.py`:
  **CPU int8, `base.en`, English-forced** alignment fallback for Lazy News.
- There is **no** Hindi/Hinglish transcription path today. Phase 2's
  `small + CUDA + float16 + VAD`, chunked language detection, and the
  small-vs-medium benchmark (GTX 1650 / 4 GB is the confirmed local GPU)
  are entirely new work, following the `tools/python/*.py` helper pattern
  with a `--selftest` mode like `align_audio.py`'s.

### 3.5 Extraction (spec §6 — does not exist yet)

- No `yt-dlp` anywhere: not on PATH, not in `.venv`, not in
  `requirements.txt`. No YouTube/Instagram adapter, URL allowlist
  validator, redirect/destination SSRF checks, or caption parser exists
  in `src/` or `tools/`. (A vendored, retired Fortress-Reach YouTube
  transcript tool exists under `vendor/`; it is not part of the active
  pipelines and must not become a dependency.)
- Process-spawning convention to reuse: `execFile` with argument arrays
  (`src/voice.ts`, `src/render.ts`) — already shell-free.
- Honest expectation for Instagram: anonymous `yt-dlp` extraction of
  Reels frequently hits login walls. Under the spec that is a correct
  `INSTA_ACCESS_BLOCKED` outcome, not a bug — but it may mean the
  Instagram path works only for a minority of Reels in practice.

### 3.6 Rendering / mastering (spec §12 — patterns exist, templates don't)

- FFmpeg is invoked via argument arrays; output probing via ffprobe
  (`probeAudio()` in `src/voice.ts`, `probeMedia` in `src/qa.ts`).
- Loudness: `measureLoudness()` in `src/qa.ts`; loudnorm filters in
  `src/render.ts`, `src/channels/news/render-news.ts`, and a configurable
  target signer in `src/longform/audio-mixer.ts` (which also does
  ducked BGM mixing — the closest precedent for spec §12.5 music ducking).
  Podcast target is −14 LUFS / ≤ −1 dBTP (§11.3), not the short-form −16.
- **No waveform visualizer exists** (`showwaves` appears nowhere in
  `src/`). Spec §12.4's narration-derived waveform is new FFmpeg work.
- No podcast template assets exist. Precedent for asset licensing:
  `assets/longform/asset-licenses.json` + the
  `LONGFORM_ALLOW_UNVERIFIED_ASSETS` gate. The nine category
  backgrounds/elements/music are operator-supplied (with rights) or a
  generated placeholder for tests.

### 3.7 Manifest / recovery (spec §14 — strong precedent, adapt it)

- `CheckpointStore` in `src/longform/checkpoint.ts`: per-stage SHA-256
  fingerprints next to outputs, atomic tmp+rename writes, recompute only
  on fingerprint mismatch. This is the pattern the podcast manifest
  should follow (with the spec's full stage-state model layered on top:
  pending/running/success/failed/skipped/invalidated, input/output
  hashes, config hash).
- News gate approvals (`src/channels/news/approvals.ts`) SHA-256 the
  exact payload shown to the operator — same atomicity discipline.
- History: SQLite per pipeline (`db/*.db`, `node:sqlite`) for GitHub/
  News/Long-form. The spec's `dataset/podcast-episodes.json` log is a
  deviation from that pattern; either is defensible, but it is a
  decision to record, not to drift into.

### 3.8 Configuration (spec §16 — adapt the vehicle)

No `config/podcast.config.json` exists. Precedents: env-driven constants
in `src/config.ts`, per-channel profile objects (`src/longform/config.ts`),
and one JSON registry (`config/news-sources.json` with a validating
loader). Recommendation: `config/podcast.config.json` (non-secret, per
spec) loaded and validated by `src/channels/podcast/config.ts`, mirroring
the news-sources loader. Secrets stay in `.env` exactly as today.

## 4. Conflicts and decisions Phase 0 must resolve

1. **Language/layout (spec §15 vs repo reality).** Literal
   `src/podcast/*.py` would duplicate the LLM client, TTS batching,
   FFmpeg invocation, Python resolution, and manifest logic — violating
   spec Rules 1 and 12. **Recommended adaptation:**
   `src/channels/podcast/` (TypeScript: security, extract, understand,
   script, voice adapter, templates, render, validate, manifest,
   pipeline, cli) + `tools/python/podcast_transcribe.py` (Phase 2) +
   `tools/python/podcast_benchmark.py` (Phase 2). yt-dlp is called from
   TypeScript via `execFile` argument arrays, like FFmpeg today.
2. **Tests.** No pytest exists. Offline determinism comes from injectable
   interfaces — `groqChatCompletion` already accepts `fetchImpl`/`sleep`;
   podcast adapters must be designed the same way, with fixtures under
   `tests/fixtures/` and tests named `tests/podcast-*.test.ts`.
3. **Voice identity.** Podcast needs its own reference clip (not the GitHub
   mascot). Phase 4 candidate B (pitch/tempo) is post-processing only.
   A/B/C scoring requires human listening; undecided until Phase 4.
4. **Episode log storage.** Spec JSON log vs repo SQLite precedent (§3.7).
5. **Evidence checker independence.** Spec §10 requires a checker separate
   from the generator. With one available LLM (Groq), independence means
   a separate call with a separate prompt/judging contract on the same
   model — the generator's confidence still cannot override a fail, which
   the pipeline enforces in code. Flagged so this is a chosen design, not
   an accidental one.
6. **Instagram viability.** Anonymous extraction may usually return
   `INSTA_ACCESS_BLOCKED` (correct per spec). Phase 1 proof needs at
   least one real public Reel URL to measure against.
7. **Template assets.** Nine categories × (background, element, music)
   are operator-supplied with confirmed rights. A generated placeholder
   can unblock renderer tests (Phase 5) but is not publishable art.

## 5. Proposed adapted structure (for freeze approval)

```text
src/channels/podcast/
  index.ts            CLI entry (npm run start:podcast)
  config.ts           podcast.config.json loader + validation
  categories.ts       the nine categories + classification thresholds
  errors.ts           stable error codes (spec §17.7)
  types.ts            Transcript / Understanding / ScriptResult contracts
  security.ts         URL allowlist, redirect & destination validation
  extract.ts          yt-dlp probe, captions, audio extraction, retry
  caption-quality.ts  spec §7 scoring + Hinglish language evidence
  transcribe.ts       Faster-Whisper helper invocation + normalization
  understand.ts       argument understanding + classification prompts
  script.ts           faithful/commentary generation + claim mapping
  evidence.ts         independent checker + support classifications
  voice.ts            thin adapter over src/voice.ts + mastering
  templates.ts        template discovery/fallback (assets/podcast/)
  render.ts           composition + waveform + music ducking + export
  validate.ts         transcript/script/audio/video validators
  manifest.ts         stage manifest (CheckpointStore pattern) + resume
  pipeline.ts         orchestrator + concurrency lock

tools/python/
  podcast_transcribe.py    Phase 2 (small/CUDA/VAD, chunked language)
  podcast_benchmark.py     Phase 2 (small vs medium gates, CPU fallback)

config/podcast.config.json
assets/podcast/templates/<category>/{background,element,music,template.json}
output/podcast/BN-YYYY-NNN/          (per spec §14)
dataset/podcast-episodes.json        (per spec §14; see decision 4)
docs/podcast/SPECIFICATION_V2.3.md   (locked spec — to be saved verbatim)
docs/podcast/IMPLEMENTATION_PLAN_V2.3.md
tests/podcast-*.test.ts + tests/fixtures/podcast/
```

Existing files that Phase 0+ would touch (additively only):
`run.bat`, `run.sh`, `run.command` (menu `[3]` + `podcast` dispatch),
`package.json` (`start:podcast` script), `requirements.txt` (Phase 1:
`yt-dlp`) — and, only if the `NarrationSegmentPurpose` decision requires
it, `src/types.ts`. Nothing in the GitHub/News/Long-form pipelines changes.

## 6. Exact Phase 0 deliverables if authorized (no Phase 1 work)

1. `docs/podcast/SPECIFICATION_V2.3.md` + `IMPLEMENTATION_PLAN_V2.3.md`
   saved into the repo.
2. `src/channels/podcast/` skeleton: `types.ts`, `errors.ts`,
   `categories.ts`, `config.ts` + `config/podcast.config.json` (validated),
   `manifest.ts` (stage model + atomic persistence + hash-skip logic).
3. Offline unit tests: config validation, category thresholds
   (0.60 / margin 0.12), manifest fingerprint/resume/invalidation,
   error-code shape. All deterministic, no network.
4. Credential audit: present/missing inventory (done above, re-recorded
   in the audit artifact) + **one minimal live smoke call** through
   `groqChatCompletion()` to prove the existing endpoint works.
5. Re-run `npm run check` + `npm test`; report results; **stop**.

Phase 0 acceptance (spec §18): existing imports/tests still pass (593
baseline above), podcast package imports, config validates, manifest
tests pass, credential audit passes, no new credentials/payments.
**Hard gate:** if the smoke call fails, stop and escalate — do not
introduce a new API.

## 7. What was NOT done in this inspection

- No live Groq smoke call (quota-spending; awaits Phase 0 authorization).
- No real YouTube/Instagram URL tested (Phase 1, needs operator URLs).
- No `yt-dlp` installed (Phase 1 dependency decision).
- The full V2.3 text was **not** copied into the repo yet — it exists in
  the operator's pasted document; saving it verbatim is deliverable 1
  of an authorized Phase 0, or can be done standalone on request.
- No voice audition, template assets, or whisper benchmark attempted.

## 8. Needed from the operator before Phase 0 starts

1. **Freeze decision:** approve V2.3 freeze and authorize Phase 0 only
   (deliverables in §6), or hold at inspection.
2. **Layout decision:** approve the TypeScript-channel adaptation (§4.1,
   §5) or require the literal Python package from spec §15.
3. **Later, for Phase 1:** one public Acharya Prashant YouTube URL and
   one public Instagram Reel URL for extraction proof.
4. **Later, for Phases 4–5:** voice reference preference (or defer to
   audition), and category template artwork/music with usage rights
   (or defer behind generated placeholders for tests).

## 9. Operator decisions recorded 2026-12-06

1. **Save the spec docs only** — V2.3 freeze approval and Phase 0
   implementation were **not** authorized at this time. No skeleton,
   config, manifest code, tests, or live smoke call was written.
   - `docs/podcast/SPECIFICATION_V2.3.md` — full recovered V2.3 text.
   - `docs/podcast/IMPLEMENTATION_PLAN_V2.3.md` — build/verify roadmap,
     adapted structure mapping, phase gates, and open decisions.
   - This report remains the Phase 0 inspection record. §7 above is
     therefore partially superseded: the spec docs are now saved, but
     Phase 0 deliverables 2–5 (skeleton, config, tests, smoke call,
     re-run) remain outstanding pending freeze.
2. **Layout: TypeScript channel adaptation approved** —
   `src/channels/podcast/` + `tools/python/podcast_*.py` helpers,
   per §4.1/§5 of this report and §3 of the implementation plan.
   The literal Python package tree (specification §15) is superseded.
3. Still needed later: operator URLs for Phase 1, voice reference for
   Phase 4, template artwork/music rights for Phase 5 (see §8.3–8.4).
