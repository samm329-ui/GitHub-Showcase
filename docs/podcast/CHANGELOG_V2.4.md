# ZERO & INFINITY Podcast — Specification V2.4 Changelog

**Baseline:** V2.3 (`SPECIFICATION_V2.3.md`, `IMPLEMENTATION_PLAN_V2.3.md`,
`PHASE0_INSPECTION_REPORT.md`) — all retained unchanged.
**This revision:** `SPECIFICATION_V2.4.md`, `IMPLEMENTATION_PLAN_V2.4.md`
(targeted amendments only; architecture unchanged).
**Status:** Draft for operator review. **Not frozen.** Freeze approval and
Phase 0 authorization remain separate, ungranted decisions. No production
code is authorized by this changelog.

## How the review was verified

The external review's claims were checked against the V2.3 texts and,
where they concern the repository, re-run independently on 2026-12-06:

- Spec is 2,012 lines; searched for the allegedly missing concepts
  (`SOURCE_IDENTITY`, egress/proxy, DNS-rebinding, `publishable`,
  `template_status`, chunk overlap/stitching, false acceptance,
  `source_permission_status`, …) — absent from V2.3, as the review states
  (`egress` substring hits are only inside "regression").
- `npm run check` PASS; `npm test` **593 pass / 0 fail / 130 suites**.
- Node v24.12.0; FFmpeg/ffprobe 8.1.2; GTX 1650 4096 MiB;
  `faster_whisper` 1.2.1 importable; `yt_dlp` absent (module + PATH).
- Referenced integration files all present; `showwaves` absent from `src/`.
- `docs/podcast/` is currently untracked in git; HEAD `aba03be` matches
  the inspection report.

Verdict: the review is substantially accurate. Three places where V2.3
was stronger than the review credited are recorded in the disposition
table (§10 already fails on `uncertain`; §13 already defaults rights to
unverified; §16 already defines `default_mode: faithful`) — V2.4 keeps
those and closes only the genuine gaps.

## Issue disposition

### P0 — required before freeze

| Review issue | Disposition | V2.4 amendment |
|---|---|---|
| 1. No creator-identity verification | **Valid, critical** | New §6.5: operator `config/podcast-sources.json` registry (platform channel/account IDs primary), after probe, before captions/audio; title-only never matches; fail-closed `SOURCE_IDENTITY_UNVERIFIED`; rules in §21 Rule 13, §23. Schema is Phase 0; entries operator-supplied (plan §6.10) |
| 2. SSRF only checked at URL level | **Valid, critical** | New §6.6: validate every discovered URL/redirect/manifest/segment; resolve + classify at connection time; reject non-public ranges; pinned-address/no-TOCTOU; subprocess traffic cannot bypass; CDN hosts handled by validated-destination policy, not a hard-coded hostname list; fail-closed if unenforceable. Mechanism (local proxy vs equivalent) is a Phase 1 decision with proof tests. New error `DESTINATION_REJECTED`, Rule 14 |
| 3. Caption metrics undefined | **Valid, critical** | New §7.4: formal definitions (speech coverage from VAD intervals, run-based continuity, opening/ending vs speech span, language match incl. `mixed`/`uncertain`, non-duplication), union-overlap handling, clamping, and an explicit duration-proxy basis for caption-first runs (recorded as `metrics_basis`, falls through to transcription instead of rejecting the source). Weights/thresholds retained but **provisional** until benchmarked |
| 4. Evidence checker not independent | **Valid with nuance** — V2.3 already failed on `uncertain` and barred generator-confidence override; the real gaps were single-model correlation, no evaluation set, no false-acceptance metric | §10.3 strengthened: checker cites its own supporting segment IDs/anchors, must return `uncertain` rather than guess, pipeline rejects regardless of confidence; limitation stated honestly ("model-assisted check, not proof"); Phase 3 gate requires a manual evaluation set and separately reported **false-acceptance rate** |
| 5. Identity ≠ rights clearance | **Valid generally; V2.3 already had** attribution≠permission and `publishing_rights_verified: false` default | §13 rewritten around four distinct facts (identity / permission / script mode / publication) with the full rights record (`source_permission_status: unknown`, `publication_approved: false`, `music_rights_status`, `template_status`, `publishable`); faithful mode explicitly called a derivative adaptation — re-narration alone clears nothing |

### P1 — required before the named phase

| Review issue | Disposition | V2.4 amendment |
|---|---|---|
| 6. Retry schedule contradiction | **Valid** (V2.3 §9.1 listed a 4 s allowance three attempts cannot consume) | §9.1: exactly 3 attempts (immediate, +1 s, +2 s, then fail), per-operation-class table (extraction/HTTP, FFmpeg, LLM via existing Groq client, TTS via existing `voice.ts` behaviour) |
| 7. Subtitle track provenance | **Valid** (`hi.*,en.*` requests but does not identify tracks) | §6.3: record track ID/language/kind (`manual|automatic|translated|unknown`) + preference order; translated tracks get `captions-translated` provenance and never count as spoken-language evidence; §17.2 contract |
| 8. Hinglish evaluation set | **Valid** | §7.3: detector may return `hi|en|mixed|uncertain`; labelled evaluation set required (Devanagari, Romanized, code-switching, embedded English, names/Sanskrit, short segments) with false-Hi/false-En reported separately; thresholds provisional |
| 9. Whisper chunking under-specified | **Valid** | New §8.4 contract: VAD-first speech-aware segmentation, benchmarked 2–5 s overlap candidate, per-chunk language, timestamp restoration, overlap dedup keeping least-boundary-degraded copy, cross-boundary sentences emitted once complete |
| 10. Chatterbox voice dependencies | **Valid** (inspection report already flagged mascot preset + no speed/pitch control) | §11.1: generic-wise-narrator reference is an explicit Phase 4 entry prerequisite; mascot/News presets excluded as podcast default; independent `voice_profile_id`; candidate B defined as FFmpeg post-processing artifact-gated; operator listening approval recorded (`voice_approved`) |
| 11. Placeholder templates look publishable | **Valid** | §12.1: `template_status` (`production_ready|test_placeholder|missing`) in every `template.json`; `publishable` derived (production_ready + confirmed music rights); §12.2 placeholder renders flagged `publishable: false`, new error `TEMPLATE_PLACEHOLDER_NOT_PUBLISHABLE`, Rule 15 |
| 13. Manifest crash/concurrency semantics | **Valid with nuance** — V2.3 already had a Phase 6 lock task and Phase 7 interruption tests; semantics were missing | New §14.4: `run_id`, lock owner/`PODCAST_LOCK_HELD`, stale-`running` → `STAGE_INTERRUPTED` + re-evaluate, checksum-verified reuse, tmp+rename incomplete-output rule, atomic episode-ID allocation. §9.3: cleanup failure preserves transcript, `CLEANUP_FAILED`, not publishable |
| 14. Episode storage undecided | **Valid** (open in plan V2.3 §6.3) | **Resolved:** SQLite primary (`db/podcast-history.db`, repo precedent) + per-episode JSON manifest; `dataset/podcast-episodes.json` superseded (spec §14, §15; plan §3/§6) |

### P2 — during the named phase

| Review issue | Disposition | V2.4 amendment |
|---|---|---|
| 12. Ducking parameters undefined | **Valid** | §12.5: −26 dB defined as music-bus relative gain, −4 dB as additional speech-time reduction; threshold/attack/release are Phase 5 calibration values (starting candidates named, not locked); −14 LUFS/−1 dBTP apply to final mix |
| 15. Provenance record incomplete | **Valid as enhancement** | New §17.8 seven-stage provenance chain (source → transcript → understanding → script → narration → rendering → final), incl. selected caption track, Whisper revision/compute/VAD, voice profile, template/asset hashes, music rights, FFmpeg version + render config, final MP4 hash, validation report; also §14 SQLite row summary |

### Smaller items

| Item | Disposition / amendment |
|---|---|
| Episode IDs `BN-YYYY-NNN` undefined | **Valid** — §14.4 defines literal `BN` prefix, year, per-year sequence zero-padded to ≥3 digits (expands past 999), atomic allocation, IDs never reused, gaps allowed |
| Script-mode selection | **Nuance:** V2.3 §16 already had `default_mode: faithful` and §4.1 a `--category` override; the gap was mode-override precedence. §16 now: config default, CLI `--script-mode` per-run override, effective mode recorded |
| Title constraints | §12.3: ≤6 words, ≤2 lines, template safe zone, shrink→wrap→truncate-with-diagnostic overflow order |
| Foreground alpha | §12.1: `.mov`/`.webm`/`.png` probed for actual alpha + decodable codec at load |
| Template duration | §12.1: stills held / loops looped to cover full narration; music probed + looped/faded or diagnosed |
| LLM failure modes | §9.1 per-class table; Phase 0 task 21 records existing Groq client retry/timeout behaviour as baseline |
| Output validation breadth | §12.6: duration, frame count, black-frame, silent-gap and A/V-sync checks added to codec/dimension/loudness |
| Temporary-media retention/disk | §9.3 retained-media surfacing; Phase 7 task 19 disk safeguards |
| yt-dlp pinning | Phase 7 task 19 + plan §6.6: pin and record tested version |
| Model reproducibility | §17.8 + Phase 2 task 19: model revision, compute type, VAD, runtime versions recorded |

## What deliberately did not change

Per the review's §5, kept exactly: additive TypeScript channel layout
(`src/channels/podcast/` + `tools/python/podcast_*.py`); existing Groq
client; existing Chatterbox pipeline behind a thin adapter; caption-first
extraction; local Faster-Whisper small-first; both script modes; the
nine categories with 0.60/0.12 thresholds; evidence QA as a stage;
FFmpeg rendering; hash-based manifest resume; anonymous-only Instagram;
manual publication; phase gates. No architecture was replaced.

## Decisions taken in V2.4 (were open in V2.3)

1. Episode storage → SQLite primary + per-episode JSON manifest (§14).
2. `BN-YYYY-NNN` semantics → defined (§14.4).
3. Retry schedule → 3 attempts total, per-class policies (§9.1).
4. Template publishability → derived flag, placeholders never publishable (§12).

## Still provisional / still needed from the operator

- Caption weight thresholds (0.80/0.75) and Hinglish detector: provisional
  until Phase 1/2 evaluations on real samples exist. No numbers were
  invented to fill them.
- Evidence false-acceptance bound: set from the measured Phase 3 baseline.
- Phase 1: public YouTube + Instagram URLs **and** approved-source
  registry channel/account IDs.
- Phase 1: egress-enforcement mechanism decision (proxy vs equivalent),
  proven against real CDN flows.
- Phase 2: Hindi/Hinglish samples; Phase 4: generic narrator reference;
  Phase 5: nine template sets with rights.
- `yt-dlp` installation route (Phase 1), pinned.

## Files in this revision

```
docs/podcast/
├── SPECIFICATION_V2.3.md            (unchanged historical baseline)
├── IMPLEMENTATION_PLAN_V2.3.md      (unchanged)
├── PHASE0_INSPECTION_REPORT.md      (unchanged)
├── SPECIFICATION_V2.4.md            (new)
├── IMPLEMENTATION_PLAN_V2.4.md      (new)
└── CHANGELOG_V2.4.md                (this file)
```

Next step is operator review of V2.4, then — separately — a freeze
decision and a Phase 0 authorization decision. Nothing here authorizes
implementation.
