# Acharya Prashant URL-to-Video Production Pipeline

## Complete Technical Architecture & Implementation Roadmap

**Project:** GitHub Showcase — Additive Podcast Production Module
**Project / Podcast identity:** ZERO & INFINITY
**Specification baseline:** V2.4 (targeted revision of V2.3)
**Document status:** Implementation blueprint — pending V2.4 freeze approval
**Implementation status:** Not started
**Execution policy:** Phase-gated; no phase advances without passing its acceptance criteria.

> Provenance: V2.3 was supplied by the operator and saved into the
> repository on 2026-12-06; it is retained unchanged as the historical
> baseline (`SPECIFICATION_V2.3.md`). V2.4 preserves the V2.3 architecture
> and changes only the items recorded in `CHANGELOG_V2.4.md`. Neither
> version is frozen, and no implementation phase is authorized by this
> document. The companion `IMPLEMENTATION_PLAN_V2.4.md` records the build
> roadmap, the repository adaptation decisions, and current authorization
> status.

---

# 1. Executive Summary

## 1.1 What are we building?

We are building an automated content-production pipeline that converts an original Acharya Prashant YouTube video or Instagram Reel into a short, English-language philosophical podcast video.

The operator should only need to provide one thing:

**The original YouTube or Instagram URL.**

The system handles everything else:

1. Validates the URL and identifies the platform.
2. Probes the source and verifies the creator identity against the
   approved-source registry (§6.5). Unverified sources stop the run.
3. Extracts video metadata and available subtitles.
4. Evaluates subtitle quality (§7.4).
5. Uses subtitles if they meet the quality threshold.
6. Otherwise extracts audio and transcribes it locally.
7. Understands the central philosophical argument.
8. Classifies the content into one of nine categories.
9. Generates an English script.
10. Checks the script against the original transcript.
11. Synthesizes narration using the existing Chatterbox TTS system.
12. Renders a vertical video using category-specific visual templates.
13. Validates the final video and audio.
14. Produces the final MP4 and supporting episode artifacts, with a
    complete provenance record (§13, §14, §17.8).

The original source video must never appear in the final output.

Publishing is manual. The pipeline must not automatically upload or publish content.

## 1.2 Core engineering principle

This is an additive extension, not a rewrite of the existing application.

Existing GitHub and News functionality must remain operational.

We will reuse the existing:

- LLM endpoint and configuration.
- Chatterbox TTS implementation.
- Voice preparation and batch synthesis functionality.
- Existing Python virtual environment.
- Existing launcher architecture.
- Existing FFmpeg installation where available.

We will not introduce:

- Paid APIs or subscriptions.
- Google Data API.
- YouTube Transcript API.
- New API credentials or registrations.
- Paid transcription services.
- Voice cloning.
- Automated publishing.
- Manual video-download workflows.

## 1.3 Expected output

Every successful run produces:

- One vertical MP4.
- English narration script.
- Source transcript.
- TTS input.
- Episode metadata.
- Source attribution.
- Description and publication checklist.
- Production manifest.
- Stage execution history.

---

# 2. Locked Product Requirements

These are the constraints that implementation must not silently change.

| Requirement            | Locked decision                                              |
| ---------------------- | ------------------------------------------------------------ |
| Source                 | Acharya Prashant content only, creator-verified (§6.5)       |
| Source identity        | Approved-source registry match required; fail closed         |
| Network security       | Enforced at connection time for every outbound connection (§6.6) |
| Input                  | One original YouTube or Instagram URL                        |
| Operator interaction   | One URL, then automatic processing                           |
| Caption extraction     | yt-dlp manual and automatic subtitles                        |
| Transcription          | Local Faster-Whisper                                         |
| Transcription language | Hindi/English detection; preserve code-switching             |
| Script language        | English                                                      |
| Script modes           | Faithful reconstruction or original commentary               |
| Narration              | Existing Chatterbox TTS                                      |
| Voice                  | Generic narrator; no voice imitation                         |
| Categories             | Exactly nine                                                 |
| Rendering              | 1080×1920 at 30 FPS                                          |
| Video codec            | H.264                                                        |
| Audio codec            | AAC                                                          |
| Publication            | Manual                                                       |
| Paid services          | None                                                         |
| New credentials        | None                                                         |
| Recovery               | Persistent stage manifest                                    |
| Concurrency            | One podcast run at a time; no concurrent GitHub/News GPU run |

---

# 3. Overall System Architecture

## 3.1 End-to-end architecture

```
                 OPERATOR
                    |
                    v
          Original YouTube/Instagram URL
                    |
                    v
             URL SECURITY LAYER
                    |
                    v
              SOURCE PROBE
                    |
                    v
          SOURCE CREATOR IDENTITY
          VALIDATION (§6.5)
        (fail closed: SOURCE_
         IDENTITY_UNVERIFIED)
                     |
                     v
          PLATFORM ADAPTER ROUTER
              /           \
             /             \
        YouTube          Instagram
             \             /
              \           /
                    |
                    v
           CAPTION EXTRACTION
             /           \
       Suitable         Unsuitable
           |                |
           |                v
           |          AUDIO EXTRACTION
           |                |
           |                v
           |          FASTER-WHISPER
           |                |
           \________________/
                    |
                    v
             TRANSCRIPT NORMALIZER
                    |
                    v
            ARGUMENT UNDERSTANDING
                    |
                    v
            CATEGORY CLASSIFICATION
                    |
                    v
               SCRIPT ENGINE
               /          \
          FAITHFUL      COMMENTARY
               \          /
                    |
                    v
             EVIDENCE VALIDATION
                    |
                    v
                CHATTERBOX
                    |
                    v
             AUDIO MASTERING
                    |
                    v
             CATEGORY TEMPLATE
                    |
                    v
              VIDEO RENDERER
                    |
                    v
             OUTPUT VALIDATOR
                    |
                    v
             FINAL EPISODE PACKAGE
```

All outbound network connections — initial page, redirects, manifests,
media segments, and subtitle/API calls made by yt-dlp or any helper —
pass through the connection-time enforcement boundary in §6.6. Validating
the operator-supplied URL string alone is not sufficient.

## 3.2 Separation of responsibilities

Every major stage must be independently testable.

The system should not have one large function responsible for downloading, transcribing, writing, synthesizing, and rendering.

Each stage receives structured input and returns structured output.

This is important for:

- Debugging.
- Resuming failed runs.
- Testing without external services.
- Replacing an implementation later.
- Preventing changes in one subsystem from breaking another.

---

# 4. Content Categories and Classification

There must be exactly nine categories.

Each category has one corresponding template folder.

| Category       | Scope                                |
| -------------- | ------------------------------------ |
| `advaita`      | Advaita, Ashtavakra, consciousness   |
| `gita`         | Bhagavad Gita, karma yoga            |
| `mahabharata`  | Dharma dilemmas, ego, power          |
| `ramayana`     | Duty versus imposed roles            |
| `kabir`        | Ritual, hypocrisy, borrowed belief   |
| `mind`         | Dukh, vasana, anxiety, relationships |
| `politics`     | Obedience, power, crowd psychology   |
| `civilization` | Climate, consumption, civilization   |
| `default`      | General philosophical content        |

## 4.1 Classification logic

Classification must be based on the primary argument, not merely keywords.

For example, a video mentioning the Bhagavad Gita does not automatically belong to `gita`. Its central argument determines the category.

The LLM produces a score for every category.

Acceptance conditions:

```
top_score >= 0.60
AND
(top_score - second_score) >= 0.12
```

If either condition fails:

```
AMBIGUOUS_CATEGORY
```

The run stops rather than silently choosing an incorrect category.

A CLI override is available:

```
run.bat podcast --input "URL" --category gita
```

The classification scores and override status must be recorded in the episode metadata.

---

# 5. Argument Understanding and Script Generation

This is the intellectual core of the pipeline.

We must not simply summarize a transcript and turn that summary into narration.

The system must understand the argument, its reasoning, its examples, and the conclusion.

## 5.1 Shared understanding structure

Every transcript must first produce a structured understanding object.

Conceptual schema:

```
{
  "category": "gita",
  "subtheme": "attachment",
  "primary_argument": "...",
  "daily_life_context": "...",
  "underlying_assumption": "...",
  "reasoning": [],
  "examples": [],
  "scripture_references": [],
  "closing_insight": "...",
  "confidence": 0.0
}
```

This object is the common input to both script modes.

## 5.2 Script mode A — Faithful reconstruction

Purpose: Reconstruct the source argument in clear English.

Rules:

- Preserve the original meaning.
- Preserve the reasoning sequence.
- Preserve relevant examples.
- Preserve important Sanskrit terminology.
- Remove unnecessary repetition.
- Do not introduce unsupported conclusions.
- Do not fabricate quotations.
- Do not invent scripture references or verse numbers.

The final script should sound natural in English without pretending to be an exact transcript.

The output must be labelled as a derivative English reconstruction.

## 5.3 Script mode B — Original commentary

Purpose: Develop an independent commentary inspired by the central philosophical idea.

Rules:

- Extract the central idea correctly.
- Rebuild the explanation independently.
- Introduce fresh everyday examples.
- Do not copy substantial source passages.
- Do not fabricate quotations.
- Do not invent philosophical doctrines or scripture conclusions.
- Mark the result as original commentary inspired by the source.

New illustrative examples are permitted, provided they do not introduce unsupported doctrinal claims.

## 5.4 Duration and writing constraints

Target narration: approximately 110 seconds.

Hard maximum: 125 seconds.

The actual synthesized audio duration is authoritative, not the LLM's estimated word count.

The pipeline gets one automatic opportunity to tighten and regenerate an overlong script.

If it remains above the maximum, the run fails.

Target speaking rate: approximately 130–145 words per minute.

---

# 6. Source Extraction and URL Security

## 6.1 Supported URL domains

YouTube:

- `youtube.com`
- `www.youtube.com`
- `m.youtube.com`
- `music.youtube.com`
- `youtu.be`

Instagram:

- `instagram.com`
- `www.instagram.com`

Only HTTPS is accepted.

## 6.2 URL validation

Before invoking yt-dlp, validate:

- Scheme is HTTPS.
- Host is allowlisted.
- URL length does not exceed 2048 characters.
- No embedded credentials.
- No nonstandard ports.
- No IP-literal host.
- No localhost.
- No control characters.
- No non-allowlisted scheme.

Reject invalid URLs using:

```
URL_REJECTED
```

After extraction, validate the final webpage URL again to detect redirects outside the allowlist.

Resolved media destinations must also be checked to prevent access to localhost, private, or link-local destinations. Checking a URL string, or a destination after extraction, does not by itself enforce this: enforcement at connection time is required — see §6.6.

External processes must be spawned using argument arrays.

Never construct a shell command by concatenating untrusted URL strings.

On Windows, document the need to quote URLs because `&` has special meaning in CMD.

Example:

```
run.bat podcast --input "https://www.instagram.com/reel/XXXXXXXX/"
```

## 6.3 YouTube extraction

Use yt-dlp.

Request both manual and automatic subtitles:

```
yt-dlp \
  --skip-download \
  --write-info-json \
  --write-subs \
  --write-auto-subs \
  --sub-langs "hi.*,en.*" \
  --sub-format "srt/vtt/best" \
  "<VIDEO_URL>"
```

Do not download the video if suitable subtitles are available.

Subtitle-track provenance (V2.4): `--sub-langs "hi.*,en.*"` requests
tracks; it does not identify them. For every candidate track, preserve
and record in the episode manifest: track identifier, declared language,
kind (`manual` / `automatic` / `translated` / `unknown`, as reported by
yt-dlp metadata — `unknown` when the metadata does not say), and whether
it purports to be in the spoken/source language. Selection preference,
highest first:

1. Manual track in the detected spoken language.
2. Automatic (original-language) track in the detected spoken language.
3. Translated track — only if no original-language track is usable, and
   only recorded as translated provenance. A translated track's language
   must never be treated as evidence of the spoken language, and the
   resulting transcript provenance must say `captions-translated`, not
   `captions-manual`/`captions-auto`.

The exact selected track identifier and its metadata are part of the
transcript provenance (§17.2). If track kind/language cannot be
established, record `unknown` — do not guess.

## 6.4 Instagram extraction

Instagram extraction must use yt-dlp first.

Any additional inspection is limited to publicly accessible media resources served without authentication.

Prohibited:

- Cookies.
- Session tokens.
- Browser login automation.
- Account credentials.
- Authenticated endpoints.
- Private-account access.
- Authentication bypass.
- Access-control circumvention.

If anonymous extraction is not possible, return:

```
INSTA_ACCESS_BLOCKED
```

Provide useful diagnostic information about the failed extraction steps.

There must be no manual-download or authenticated fallback.

## 6.5 Source creator identity validation (V2.4, new)

Domain allowlisting (§6.2) proves a URL is on YouTube or Instagram. It
does not prove the content is Acharya Prashant's. A video *about* him, a
commentary about him, or any unrelated creator's video passes the domain
check. Identity verification is therefore its own stage, after source
probing and before captions are accepted or audio is extracted:

```
URL → probe (metadata) → SOURCE CREATOR IDENTITY VALIDATION (§6.5)
                       → captions / audio extraction
```

Validation is against an operator-maintained approved-source registry
(`config/podcast-sources.json`, non-secret, validated at startup;
template only — an empty or missing registry fails closed for every
source). Each entry records, as available per platform:

- Platform (`youtube` / `instagram`).
- Platform channel/account identifier (channel ID / account ID) — the
  primary key. Handle/username is secondary and must resolve to that ID.
- Creator display name and known aliases.
- Approved source URL patterns, where applicable (supplementary only;
  a matching URL pattern without a matching channel ID is not proof).

Rules:

- Match on platform identifiers from probe metadata, never on the title
  alone. A title mentioning Acharya Prashant is not evidence of authorship.
- Record confidence and provenance: which registry entry matched, on
  which field(s) (ID / handle+ID / name+ID), and the probed values.
- If metadata needed for a match is unavailable (e.g. an Instagram probe
  that returns no channel ID), identity is unverified — fail closed.
  Unavailability of proof is not proof of belonging.
- On any non-match, stop before transcription/extraction of media with:

  ```
  SOURCE_IDENTITY_UNVERIFIED
  ```

- The registry is configuration maintained by the operator offline. It
  is not a per-run manual fallback: a run must never prompt for, or
  silently accept, an unregistered creator. Adding a source means
  editing the registry deliberately, outside a production run.
- Identity verification is distinct from rights clearance (§13):
  `source_identity_verified` says whose content it is; it says nothing
  about permission to publish a derivative.

## 6.6 Connection-time network enforcement (V2.4, new)

The application delegates network access to yt-dlp, which makes its own
connections (pages, redirects, manifests, media and subtitle segments,
CDN hosts). Validating the initial URL, and re-checking a final URL
after extraction, cannot prevent an unsafe *connection* from already
having occurred — redirects, DNS answers, playlist/manifest entries and
segment URLs can each introduce new destinations.

Required boundary (enforcement at connection time, for every outbound
connection, including yt-dlp's):

1. Every discovered URL — page, redirect hop, manifest entry, segment,
   subtitle and media URL — is validated before it is fetched: HTTPS,
   no embedded credentials, no IP-literal/localhost host in the URL.
2. The destination address is resolved and classified at connection
   time. Loopback, private, link-local, multicast, unspecified and
   other reserved/non-public ranges are rejected
   (`DESTINATION_REJECTED`).
3. DNS rebinding / TOCTOU is prevented: the address that was validated
   is the address connected to (the enforcement layer resolves,
   validates, then connects to that pinned address, preserving correct
   TLS SNI/certificate verification for the original hostname). A
   second-resolution gap between check and connect is a defect.
4. yt-dlp and any helper cannot bypass the layer: outbound traffic from
   extraction subprocesses is routed through it (e.g. an explicit proxy
   configured for the subprocess, or an equivalent OS/container egress
   control). Direct egress that skips enforcement must fail closed.

One acceptable implementation is a local restricted egress proxy that
yt-dlp is pointed at (`--proxy` / `--source-address` are not substitutes
unless they enforce the same checks). The proxy must not hard-code only
`youtube.com`/`instagram.com`: legitimate delivery uses many public CDN
hosts. It allows a public-HTTPS destination only after steps 1–3 pass
for that connection — i.e. allowlisting is by validated public
destination, not by a static hostname list guessed in advance.

If connection-time enforcement cannot be established for a platform or
extraction path, that path fails closed with a diagnostic. Falling back
to unenforced fetching is prohibited. Phase 1 must prove enforcement
against real YouTube/Instagram CDN flows (§18) before extraction is
accepted; the exact mechanism (proxy vs equivalent) is a Phase 1 design
decision recorded with its test evidence.

---

# 7. Caption Quality Assessment

Captions must be evaluated before they are accepted.

A subtitle file existing does not mean it is usable.

## 7.1 Quality components

| Metric                          | Weight |
| ------------------------------- | ------ |
| Coverage                        | 0.35   |
| Continuity                      | 0.20   |
| Opening and ending completeness | 0.15   |
| Language match                  | 0.15   |
| Non-duplication                 | 0.15   |

## 7.2 Hard-failure conditions

- Fewer than 10 words.
- Coverage below 0.80 (speech coverage per §7.4 when VAD intervals exist; duration-proxy otherwise, provisional).
- Exact duplicate segment ratio above 30%.

Opening and ending gaps are measured against an allowance of
`max(10 seconds, 5% of the measured span)` — speech span when VAD
intervals exist, media duration for the duration-proxy basis (§7.4
gives the exact per-basis definition; this paragraph no longer defines
it against media duration alone).

Suitable captions require:

```
quality_score >= 0.75
AND
no hard-failure condition
```

Otherwise, the pipeline uses Faster-Whisper.

## 7.3 Hinglish language handling

Language mismatch must not be decided from script alone.

Romanized Hindi written using Latin characters is still Hinglish, not necessarily English.

Use content-based detection:

- Hindi function-word lexicon.
- English function-word lexicon.
- Devanagari character ratio.
- Token-level language evidence.

Mixed language content should be tolerated when the declared subtitle track is Hindi or English.

Language evidence may return `hi`, `en`, `mixed`, or `uncertain` — per
segment and aggregated for the file. `uncertain` is a valid result, not
a failure to force into a binary choice; it lowers the language-match
score (§7.4) rather than failing the track outright, unless §7.2 hard
failures apply.

The lexicon/ratio detector is a starting heuristic, not a validated
language identifier. Before its thresholds are frozen it must be
measured on a labelled evaluation set covering: Devanagari Hindi,
Romanized Hindi, English, Hindi–English code-switching, English words
inside Hindi sentences, names/Sanskrit terminology, and short segments
where detection is inherently uncertain. False-English and false-Hindi
rates are reported separately (§18 Phase 1/2). Until that evaluation
exists, language-match thresholds in this section are provisional.

Record the subtitle source and quality score:

```
captions-manual
captions-auto
captions-translated
whisper
```

(`captions-translated` is new in V2.4 — see §6.3. The selected track
identifier and kind are recorded with the source; see §17.2.)

## 7.4 Caption metric definitions (V2.4, new)

V2.3 named five weighted metrics and thresholds without defining the
calculations. The definitions below are the V2.4 contract. The weights
in §7.1 and the thresholds in §7.2 are retained as *starting* values and
remain provisional until calibrated on real Hindi/Hinglish samples
(Phase 1/2 benchmark); the metric version used for a run is recorded in
the manifest.

Inputs: media duration `D`; caption intervals `C` (after clamping to
`[0, D]`; segments outside the media are dropped and counted as invalid);
detected speech intervals `S` when speech activity detection (VAD) on
extracted audio is available.

Overlaps: coverage uses the *union* of intervals, so overlapping
captions never double-count. Duplicate *content* is measured separately
(`non_duplication` below).

| Metric | Definition |
|---|---|
| Coverage (weight 0.35) | `speech_coverage = \|union(C) ∩ union(S)\| / \|union(S)\|`, clipped to `[0,1]`. Silence and music-only spans are absent from `S`, so they do not penalize good captions. If `\|union(S)\| = 0`, coverage is undefined → caption hard-fails as insufficient evidence. |
| Continuity (0.20) | Split `S` into speech runs at silences ≥ 5 s. A run is covered if ≥ 80% of its duration lies in `union(C)`. `continuity = covered runs / total runs`. |
| Opening/ending completeness (0.15) | Each end contributes 0–1: `1` if the first caption starts within, and the last caption ends within, the allowance of the first/last speech interval, decaying linearly to `0` at twice the allowance. Allowance = `max(10 s, 5% of speech span)`. Metric = mean of the two ends. (V2.3 measured this against media duration; with VAD it is measured against actual speech.) |
| Language match (0.15) | Agreement between the track's declared/provenanced language (§6.3, original-language tracks only) and §7.3 evidence over the caption text. `mixed` content whose languages are subset of {Hindi, English} for a Hindi/English original track scores as match. `uncertain` evidence scores 0.5 for its share. Translated tracks score on their own provenance and are flagged, per §6.3. |
| Non-duplication (0.15) | `1 − exact_duplicate_ratio` (§7.2), where a duplicate is a segment whose normalized text (case/whitespace/punctuation-folded) equals the previous segment's, or repeats within an overlapping window. Segmentation repeats caused by rolling captions count here, not in coverage. |

`quality_score = 0.35·coverage + 0.20·continuity + 0.15·opening_ending
+ 0.15·language_match + 0.15·non_duplication`, unchanged from V2.3.

Caption-first limitation (honest): when captions are evaluated *without*
downloading media (the normal caption-first path), `S` is unavailable.
In that case compute a duration-proxy coverage
(`|union(C)| / D`) and opening/ending against `D`, record
`metrics_basis: "duration_proxy"` in the transcript metadata, and treat
the §7.2 thresholds as provisional for that basis — a long-silence video
can be failed by the proxy. If the proxy fails *only* on coverage-type
metrics, the pipeline transcribes (§8) rather than rejecting the source:
transcription then supplies real `S`. Record which basis decided the run.

Edge cases: repeated/rolling captions → `non_duplication`; captions
extending past `D` → clamped + invalid-count recorded; music-only intro
→ excluded from `S`; a track covering 90 s of speech in a 5-minute
video with 210 s silence is judged on the 90 s, not the 300 s.

---

# 8. Faster-Whisper Transcription

## 8.1 Model selection

Start with:

```
small
CUDA
float16
VAD enabled
```

Medium is not automatically preferred.

Candidate configurations:

```
medium + int8_float16
medium + float16
```

Promote a medium configuration only if all benchmark gates pass:

| Metric                         | Requirement                     |
| ------------------------------ | ------------------------------- |
| Peak VRAM during transcription | ≤ 3.0 GB                        |
| Inference real-time factor     | ≤ 0.5                           |
| Cold model-load time           | Recorded and acceptable         |
| Hindi/mixed accuracy           | Material improvement over small |
| English-word retention         | Must not regress materially     |
| Glossary accuracy              | Must be validated               |

The hardware target is GTX 1650 with 4 GB VRAM.

CPU int8 is the fallback if CUDA fails.

CPU fallback must be benchmarked end-to-end, including model load and transcription.

Quality takes priority over speed.

## 8.2 Chunking benchmark

Benchmark two approaches:

1. Whole-file language detection.
2. 30–60-second chunked language detection.

Use real Hindi and mixed Hindi-English recordings.

Compare:

- Hindi word accuracy through spot checks.
- English-word retention inside Hindi sentences.
- Glossary-term accuracy.
- Code-switching preservation.

Do not choose a chunking strategy based only on language-detection success.

## 8.3 Transcription normalization

Transcription must preserve spoken words.

Never:

- Translate Hindi speech into English.
- Convert Romanized Hindi into English.
- Remove English words from Hindi sentences.
- Rewrite speech to improve grammar.

Normalization may correct formatting and glossary names only.

Preserve timestamps and create:

```
transcript.json
transcript.txt
transcript-metadata.json
```

Metadata includes:

- Provenance.
- Dominant language or languages.
- Model and configuration.
- Transcription timings.
- QA results.

## 8.4 Chunking and stitching contract (V2.4, new)

§8.2 benchmarks whole-file vs 30–60 s chunked language detection but did
not define how chunks become one transcript. The contract, if chunking
wins the benchmark:

```
original audio
  → speech-aware segmentation (VAD defines speech intervals first;
    silence is not transcribed, and chunk boundaries prefer silence)
  → overlapping chunks (30–60 s windows; overlap candidate 2–5 s,
    benchmarked — not hard-coded before Phase 2 evidence)
  → per-chunk language detection (hi / en / mixed / uncertain per chunk;
    a mostly-English chunk and a mostly-Hindi chunk may coexist)
  → transcription with the chunk's detected language
  → timestamp restoration (add chunk start offset to every segment)
  → overlap reconciliation
  → one ordered transcript
```

Overlap reconciliation and boundary rules:

- Segments wholly inside the overlap zone are deduplicated by
  (restored timestamp proximity + normalized-text equality/similarity);
  keep the copy from the chunk where the segment is farthest from that
  chunk's edges (least boundary-degraded).
- A sentence crossing a chunk boundary must appear once, complete:
  prefer the chunk in which more of the sentence lies; never emit both
  halves as separate sentences.
- Final segment order is strictly by restored start time; timestamps
  must satisfy §17.2 (valid, ordered, non-overlapping after
  reconciliation — overlaps that survive are merged, not passed on).
- Per-chunk language results are preserved in transcript metadata so a
  code-switch is auditable chunk by chunk.
- Whole-file mode, if it wins, still records one language result for
  the file and must pass the same Hindi/Hinglish acceptance criteria.

---

# 9. Audio Extraction and Temporary File Management

When transcription is required:

1. Prefer an audio-only stream.
2. Otherwise select the smallest suitable combined stream up to 720p.
3. Extract audio with FFmpeg.
4. Convert to 16 kHz mono WAV.
5. Run Faster-Whisper.
6. Write the transcript.
7. Hash the transcript.
8. Validate the transcript.
9. Delete source media and WAV.
10. Verify deletion.

## 9.1 Retry policy

Only transient failures are retried.

| Failure             | Retry |
| ------------------- | ----- |
| Timeout             | Yes   |
| Connection reset    | Yes   |
| HTTP 408            | Yes   |
| HTTP 429            | Yes   |
| HTTP 5xx            | Yes   |
| Login required      | No    |
| Private video       | No    |
| Deleted video       | No    |
| Access denied       | No    |
| Unsupported content | No    |

Maximum three attempts **in total**, per operation class below. (V2.3
also listed a "final backoff allowance: 4 seconds", which three attempts
cannot consume — two waits precede the third attempt. That line is
removed in V2.4.)

Schedule for extraction/HTTP operations:

```
Attempt 1: immediate
Attempt 2: after 1 second
Attempt 3: after 2 seconds
Then fail. No further attempt, no further wait.
```

Operation classes do not share one policy:

| Operation | Retry |
|---|---|
| yt-dlp extraction / HTTP fetch (transient rows above) | 3 attempts total, schedule above; honour `Retry-After` on 429/503 when provided (wait is then the header value, still ≤3 attempts) |
| FFmpeg local transforms | No retry on deterministic failure (bad input, missing stream). Retry once only on transient I/O failure, after verifying free disk space |
| LLM calls (understand / script / evidence) | Existing repo Groq client behaviour (`Retry-After`-honouring backoff, key rotation) — recorded as-is in Phase 0; podcast stages add no second retry loop on top |
| TTS synthesis | Existing batch retry/per-segment fallback in `voice.ts`; podcast adapter adds none |

## 9.2 Cleanup rules

Before a validated transcript exists, retain temporary media for recovery.

After a validated transcript exists:

- Delete source media.
- Delete WAV.
- Verify both are absent.
- Record `cleanup.verified=true`.

Never delete:

- Transcript.
- Script.
- TTS input.
- Metadata.
- Production manifest.
- Final MP4.

## 9.3 Cleanup failure handling (V2.4, new)

If deletion or deletion-verification fails *after* a validated
transcript exists: keep the validated transcript and its hash, record
`cleanup.verified=false` with the failing path(s) and error code
`CLEANUP_FAILED` as a stage diagnostic, and mark the episode **not
publishable** until cleanup is resolved or the operator accepts the
retained media explicitly in the manifest. Never discard the transcript,
never re-run transcription to "fix" cleanup, and never let a cleanup
failure masquerade as a transcription failure. Retained-media size and
age are surfaced so disk-space safeguards (§18 Phase 7) can act.

---

# 10. Independent Script Evidence Validation

This is one of the most important quality controls.

A generated script must not be trusted merely because the LLM says it is confident.

## 10.1 Claim mapping

Every substantive sentence must have:

- Claim type.
- Transcript segment IDs.
- Anchor phrases.
- Support classification.

Claim types:

```
argument
example
scripture
conclusion
```

## 10.2 Support classifications

| Support class           | Faithful | Commentary |
| ----------------------- | -------- | ---------- |
| `direct_support`        | Pass     | Pass       |
| `reasonable_paraphrase` | Pass     | Pass       |
| `unsupported_inference` | Fail     | Fail       |
| `editorial_new_example` | Fail     | Pass       |

A commentary example is allowed only if it is illustrative and does not add a doctrinal claim.

## 10.3 Independent checker

The evidence checker must be separate from the script generator
(separate call, separate judging contract — see the limitation below).

Validation contract (V2.4 strengthened):

1. The generator produces the script and its claim-to-transcript mapping.
2. The checker receives the original transcript, the relevant transcript
   segments, the claims, and the script mode. It does **not** receive
   the generator's confidence, and must not simply trust the generator's
   evidence labels or explanations.
3. For each claim the checker itself identifies the exact supporting
   transcript segment ID(s) and anchor phrase(s), then classifies
   support as `direct_support`, `reasonable_paraphrase`,
   `unsupported_inference`, or `editorial_new_example` (§10.2).
4. If the evidence is insufficient to decide, the checker must return
   `uncertain` for that claim. Guessing in either direction is a
   contract violation.
5. The pipeline rejects every `unsupported_inference` and every
   `uncertain` claim in both modes (and `editorial_new_example` in
   faithful mode), regardless of generator confidence. Generator
   confidence is never proof.

One regeneration using the failing-claim list is permitted.

If the second attempt still fails:

```
SCRIPT_EVIDENCE_FAILED
```

Preserve the claim map and diagnostic information.

A 100% claim-to-segment mapping does not by itself establish correctness. The actual support classification is what matters.

**Honest limitation (V2.4):** the repository has one LLM service (Groq).
A separate call on the same model shares model failure modes: a model
can generate a claim and then wrongly approve it under a different
prompt. This stage is therefore a *model-assisted evidence check*, not
proof of factual correctness, and must be described that way in episode
documentation. Independence here is procedural (separate call/contract,
pipeline-enforced rejection), not model diversity.

**Evaluation requirement (Phase 3 gate):** before evidence QA is trusted
in production, measure it on a manually reviewed evaluation set
containing: correct paraphrases; incorrect paraphrases; meaning-reversing
claims; claims omitting important qualifications; claims combining
unrelated transcript sections; fabricated scripture references; and
commentary examples introducing unsupported doctrine. Report the
**false-acceptance rate** (unsupported/uncertain claims passed) separately
from overall accuracy; overall accuracy alone does not gate Phase 3.

---

# 11. Voice Generation and Audio Mastering

Reuse the existing Chatterbox implementation.

Existing components:

- `chatterbox-tts.py`
- `voice.ts` batch functionality
- `prepareTtsText`
- Existing pronunciation handling

Do not rewrite the existing TTS subsystem.

## 11.1 Voice identity

Use one generic wise-narrator profile.

No:

- Voice cloning.
- Acharya Prashant voice imitation.
- Persona imitation.

Phase 4 prerequisite (V2.4): a designated generic wise-narrator
reference clip, supplied/approved for the podcast channel. The existing
committed presets are channel voices for other pipelines (the GitHub
mascot and the News commentator) — neither becomes the podcast default
merely because it exists. The podcast voice profile is configured
independently of the other channels and identified by a
`voice_profile_id` recorded in every episode (§17.8).

Phase 4 tests three candidate configurations, all built on that
reference:

A. Reference voice, unmodified.

B. Pitch/tempo variation, only if artifact-free. (Chatterbox-Turbo
   exposes no speed/pitch control; candidate B is FFmpeg post-processing
   of synthesized audio, e.g. `atempo`/pitch shift — never a TTS setting.)

C. Warm EQ variation.

Each candidate is auditioned both unmodified and, where applicable,
post-processed; post-processing is not selected merely because it sounds
"warmer". Reject a candidate with audible pitch-shift artifacts,
unnatural pacing, or degraded consonants.

Score on:

- Naturalness.
- Pronunciation.
- Clarity.
- Warmth.
- Listening fatigue.

Code generates candidates; the operator listens and scores. Lock the
winning version only after operator listening approval, recorded as
`voice_approved: true` with the `voice_profile_id` in episode
provenance. Without that approval the voice stage does not pass
Phase 4. The existing TTS pipeline (`voice.ts` batch synthesis,
`prepareTtsText`) remains unchanged.

## 11.2 Synthesis

Use beat-based chunking.

Actual audio duration determines whether the script meets the duration requirement.

One automatic script-tightening and resynthesis attempt is permitted.

## 11.3 Audio mastering

Targets:

| Metric              | Target      |
| ------------------- | ----------- |
| Integrated loudness | -14 LUFS    |
| True peak           | ≤ -1 dBTP   |
| Speaking rate       | 130–145 WPM |
| Maximum duration    | 125 seconds |

Validate the final mixed audio, not only the individual TTS files.

---

# 12. Visual Template and Rendering System

## 12.1 Category templates

Create nine template folders:

```
assets/
└── podcast-templates/
    ├── advaita/
    ├── gita/
    ├── mahabharata/
    ├── ramayana/
    ├── kabir/
    ├── mind/
    ├── politics/
    ├── civilization/
    └── default/
```

Each folder contains:

```
background.mp4
element.png
music.mp3
template.json
```

Accepted background formats:

```
.mp4
.jpg
.png
```

Accepted foreground element formats:

```
.png
.mov
.webm
```

The background must:

- Be at least 1080×1920.
- Have no embedded text.
- Have no watermark.
- Have no embedded audio.
- Loop seamlessly for at least 10 seconds if it is a video.

Foreground elements must support transparency where applicable.

The operator chooses the background music and confirms its usage rights.

Template status and publishability (V2.4): every `template.json`
declares an explicit `template_status`:

```
production_ready | test_placeholder | missing
```

- `production_ready` — operator-supplied assets, rights confirmed.
- `test_placeholder` — generated/synthetic assets for renderer tests.
- `missing` — no usable assets.

Publishability is derived, never asserted by the renderer:

```
publishable = (template_status == "production_ready")
              AND music_rights_status == "confirmed"   (§13)
```

Asset validation at load (fail with a diagnostic, do not render around
it): foreground `.mov`/`.webm`/`.png` probed for an actual alpha channel
and a codec FFmpeg can decode (a `.mov` without alpha, or a `.webm`
whose VP8/VP9 stream carries no alpha, is invalid as an element);
background stills held for the full narration duration and video loops
looped (with the §12.3 slow zoom) to cover the full narration — no
frozen last frame or abrupt loop cut mid-episode; music asset probed
for duration and looped/faded to cover the narration, or rejected with
a diagnostic if it cannot.

## 12.2 Fallback rules

If a category template is unavailable:

```
category template
       |
       v
default template
       |
       v
placeholder template
```

A missing template must not crash the entire application without a diagnostic.

The placeholder step exists for renderer tests only. It must never
silently produce a publishable episode: a render using a placeholder
carries `template_status: "test_placeholder"` and `publishable: false`
in its manifest and validation report (§17.8), and the production
pipeline refuses to mark such an episode publishable. Category →
default fallback with a `production_ready` default template remains
publishable (with the fallback recorded); falling through to a
placeholder does not.

## 12.3 Composition

Target output:

```
Resolution: 1080×1920
Frame rate: 30 FPS
Video: H.264
Pixel format: yuv420p
Audio: AAC, 48 kHz
Faststart: enabled
```

Composition sequence:

1. Deep-black opening.
2. Voice begins at approximately 0.20 seconds.
3. Visual reveal at approximately 1.0 second.
4. Blurred category background.
5. Sharp foreground element or waveform.
6. Category label.
7. Short title, maximum six words.
8. Background music.
9. Audio ducking.
10. Final 0.9-second tail.
11. Fade to black.

Title rendering constraints (V2.4): maximum six words and maximum two
lines, inside the category template's declared safe zone (position/
size in `template.json`). Overflow handling, in order: shrink type →
wrap within the safe zone → truncate with a diagnostic recorded in the
render report. Title text must never overflow the safe zone or the
1080×1920 canvas, and truncation must never silently drop words without
the diagnostic.

Background processing:

- Cover crop.
- Slow zoom from 1.00 to 1.05.
- Gaussian blur approximately σ=20.
- Brightness adjustment approximately -0.08.
- Saturation approximately 0.8.
- Vignette.

## 12.4 Waveform

Use the actual final narration audio.

Starting FFmpeg visualizer dimensions:

```
920 × 300
```

The waveform must be generated from the synthesized narration, not from a fabricated animation.

The renderer should support a sharp category-specific element as an alternative to the waveform.

## 12.5 Music

Mixing contract (V2.4 — values are starting points, calibrated in
Phase 5 by listening + measurement):

```
Music bus gain (no speech):     -26 dB relative gain on the music bus
Sidechain ducking (speech):     additional -4 dB reduction, applied
                                only while narration is active
Sidechain starting points:      threshold / attack / release are
                                Phase 5 calibration values (initial
                                candidates: -40 dB threshold, 10 ms attack,
                                250 ms release — not locked)
```

- `-26 dB` is a relative gain (music bus vs unity), not a target loudness.
- `-4 dB` is the *additional* reduction during speech, on top of the bus
  gain; music is not ducked during narration-free spans beyond the bus gain.
- Music must remain intelligible-below narration at all times; if speech
  intelligibility suffers, music loses — recalibrate, do not ship.
- Music fades in and out smoothly.
- The −14 LUFS / ≤ −1 dBTP targets (§11.3) apply to the **final mixed
  audio** (narration + ducked music), measured on the rendered output,
  not on the voice track alone.

## 12.6 Export quality

Start with CRF 18 and a reasonable encoding preset.

Calibrate the final settings during Phase 5.

Do not assume a successful FFmpeg exit means the video is valid.
Output validation (§17.6, Phase 5/7) also checks: duration vs narration
duration (± tolerance), frame count vs duration×fps, no extended black
frames beyond the authored opening/ending, no silent audio gaps in the
narration span, and audio/video synchronization — in addition to codec,
dimensions, fps and loudness. (V2.4.)

---

# 13. Rights, Attribution and Publication

Every output must retain:

- Original platform.
- Original URL.
- Original title.
- Source attribution.

Even though temporary source media is deleted after transcription, source metadata remains.

Faithful mode description:

```
Derivative English reconstruction of the source.
```

Commentary mode description:

```
Original commentary inspired by the source.
```

Neither label implies endorsement.

Attribution does not equal publication permission.

Four distinct facts must never be conflated (V2.4):

| Fact | Meaning | Set by |
|---|---|---|
| Source identity verified | The content really is from the approved creator (§6.5) | Identity validation stage |
| Source permission status | Whether the source creator's rights holder has permitted this use | Operator evidence only; default `unknown` |
| Script mode | Faithful reconstruction is a derivative adaptation; original commentary is labelled as such (§5). Neither label clears rights by itself | Script stage config |
| Publishing rights verified / publication approved | Operator has verified rights to publish *this episode* and approved it | Operator only; default `false` |

Removing the original video and re-narrating does not by itself resolve
copyright in a faithful reconstruction. The pipeline may produce an
artifact while every rights field below remains unverified/unknown;
such an artifact is not legally cleared and must not be described as
cleared.

Every episode includes a manual publication checklist and this
rights/provenance record (populated only from verified evidence;
anything unproven stays `unknown`/`false`):

```
{
  "source_identity_verified": false,
  "source_identity_match": null,
  "source_url": "",
  "source_platform": "",
  "source_creator": "",
  "source_title": "",
  "script_mode": "faithful",
  "source_permission_status": "unknown",
  "publishing_rights_verified": false,
  "publication_approved": false,
  "music_rights_status": "unknown",
  "template_status": "missing",
  "publishable": false
}
```

The pipeline must never:

- Set `publishing_rights_verified`, `publication_approved`,
  `source_permission_status: "verified"`, or `music_rights_status:
  "confirmed"` automatically — operator evidence only.
- Automatically publish content.
- Represent a completed render as legally cleared, or a
  `test_placeholder` render as publishable (§12.2).

The operator must verify publication rights before uploading.

---

# 14. Persistent Manifest and Recovery

Every run must be recoverable without repeating successful work unnecessarily.

Output directory:

```
output/
└── podcast/
    └── BN-YYYY-NNN/
```

Episode history storage (resolved in V2.4 — was open in V2.3):

- **Primary:** the repository's existing SQLite history pattern
  (`db/podcast-history.db`), one row per episode — queryable history,
  atomic updates, the same convention as the other channels.
- **Portable record:** each episode's detailed production manifest
  (§14.1, §17.8) as JSON inside its `BN-YYYY-NNN/` directory.
- `dataset/podcast-episodes.json` from V2.3 is **superseded** and must
  not be maintained as a second, competing episode-history source. If a
  JSON export is ever needed it is derived from SQLite, never edited
  independently.

## 14.1 Production manifest

The manifest tracks every stage:

- Stage name.
- Stage status.
- Start time.
- Completion time.
- Duration.
- Input SHA-256.
- Output SHA-256.
- Configuration hash.
- Failure code.
- Diagnostic information.

## 14.2 Resume behavior

A stage can be skipped during resume only if its input and configuration hashes still match.

If a configuration changes:

- Invalidate dependent downstream stages.
- Preserve unaffected upstream stages.
- Do not reuse stale outputs.

Examples:

Changing the visual template should not require retranscription.

Changing the TTS voice should not require URL extraction.

Changing script-generation configuration should invalidate dependent script, voice and render stages.

## 14.3 Stage states

Use explicit states:

```
pending
running
success
failed
skipped
invalidated
```

The system must distinguish an actual successful stage from a skipped or invalidated one.

## 14.4 Crash, concurrency and recovery semantics (V2.4, new)

- **Run identity:** every run has a `run_id`; the manifest records the
  owning process (`pid`, start time) alongside each `running` stage.
- **Lock:** one podcast run at a time (§2). The lock records owner
  `run_id`/`pid` and acquisition time. A second run while a live lock is
  held fails with `PODCAST_LOCK_HELD` — it never waits silently and
  never steals a live lock.
- **Stale `running` recovery:** a stage left `running` by a dead process
  (lock owner gone) is **not** success and not resumable as-is: on the
  next run it is marked `invalidated` with code `STAGE_INTERRUPTED` and
  re-evaluated from its captured inputs. Only stages whose recorded
  output hash still verifies against the bytes on disk may be reused.
- **Incomplete outputs:** stage outputs are written to a temp path and
  atomically renamed (§14.1 pattern, CheckpointStore); a partial file is
  never a valid output. Before any stage output is reused on resume, its
  SHA-256 is re-verified (§14.2 hash match is necessary, not sufficient —
  the file must also exist and hash correctly).
- **Episode IDs:** `BN` is the fixed literal podcast brand prefix;
  `YYYY` is the allocation year; `NNN` is a per-year sequence, zero-padded
  to at least three digits (`BN-2026-001` … `BN-2026-1000` — the field
  expands, never wraps). Allocation is atomic (exclusive directory
  creation and/or the SQLite unique key) so concurrent/crashed runs can
  never receive the same ID. IDs are never reused; gaps from failed runs
  are acceptable and expected.
- **Cleanup failure on resume** follows §9.3: the validated transcript is
  preserved and reused; cleanup is retried/reported separately, never by
  re-running transcription.

---

# 15. Proposed Repository Structure

The implementation must be additive.

```
project-root/
│
├── src/
│   └── podcast/
│       ├── __init__.py
│       │
│       ├── adapters/
│       │   ├── base.py
│       │   ├── youtube.py
│       │   └── instagram.py
│       │
│       ├── security/
│       │   ├── url_validation.py
│       │   ├── redirect_validation.py
│       │   └── destination_validation.py
│       │
│       ├── extract/
│       │   ├── probe.py
│       │   ├── captions.py
│       │   ├── caption_quality.py
│       │   └── audio.py
│       │
│       ├── transcribe/
│       │   ├── engine.py
│       │   ├── chunking.py
│       │   ├── benchmark.py
│       │   └── normalize.py
│       │
│       ├── understand/
│       │   ├── prompts.py
│       │   ├── argument.py
│       │   └── classify.py
│       │
│       ├── script/
│       │   ├── generator.py
│       │   ├── faithful.py
│       │   ├── commentary.py
│       │   └── evidence.py
│       │
│       ├── voice/
│       │   ├── adapter.py
│       │   ├── casting.py
│       │   └── mastering.py
│       │
│       ├── templates/
│       │   ├── loader.py
│       │   ├── waveform.py
│       │   └── music.py
│       │
│       ├── render/
│       │   ├── composition.py
│       │   ├── ffmpeg.py
│       │   └── export.py
│       │
│       ├── validate/
│       │   ├── transcript.py
│       │   ├── script.py
│       │   ├── audio.py
│       │   └── video.py
│       │
│       ├── manifest/
│       │   ├── models.py
│       │   ├── storage.py
│       │   └── recovery.py
│       │
│       ├── pipeline/
│       │   ├── orchestrator.py
│       │   ├── stages.py
│       │   └── errors.py
│       │
│       └── cli.py
│
├── config/
│   └── podcast.config.json
│
├── assets/
│   └── podcast-templates/
│
├── temp/
│   └── podcast-<runid>/
│
├── output/
│   └── podcast/
│
└── db/
    └── podcast-history.db        (SQLite primary history, §14 — V2.4)
```

This is the proposed logical structure. Before creating files, inspect the existing repository and adapt naming and module placement to its conventions.

Do not duplicate existing LLM, TTS, FFmpeg, logging or configuration utilities.

---

# 16. Configuration Design

Create:

```
config/podcast.config.json
```

Configuration should contain non-secret settings only.

Suggested sections:

```
{
  "version": 1,
  "input": {
    "allowed_platforms": [
      "youtube",
      "instagram"
    ],
    "max_url_length": 2048
  },
  "source_identity": {
    "registry_file": "config/podcast-sources.json",
    "fail_closed_when_unmatched": true
  },
  "network": {
    "enforcement": "connection_time",
    "reject_non_public_destinations": true
  },
  "classification": {
    "minimum_score": 0.60,
    "minimum_margin": 0.12
  },
  "captions": {
    "minimum_words": 10,
    "minimum_coverage": 0.80,
    "minimum_quality": 0.75,
    "duplicate_ratio_limit": 0.30,
    "metric_version": "7.4-provisional",
    "thresholds_provisional_until_benchmark": true
  },
  "transcription": {
    "default_model": "small",
    "default_compute_type": "float16",
    "vad": true,
    "chunk_seconds": 45,
    "chunk_overlap_seconds_candidate": 3
  },
  "script": {
    "default_mode": "faithful",
    "mode_cli_override_allowed": true,
    "target_seconds": 110,
    "maximum_seconds": 125
  },
  "templates": {
    "require_production_ready_to_publish": true
  },
  "video": {
    "width": 1080,
    "height": 1920,
    "fps": 30,
    "codec": "h264",
    "audio_codec": "aac"
  },
  "audio": {
    "sample_rate": 48000,
    "target_lufs": -14,
    "maximum_true_peak_db": -1
  }
}
```

This is a starting schema, not permission to invent new credential fields or override the locked requirements.

Precedence (V2.4): `default_mode` above is the configuration default.
An explicit CLI `--script-mode faithful|commentary` overrides it for
that run only; the effective mode is recorded in the episode (§17.8).
The §4.1 `--category` override follows the same pattern. Overrides never
change locked thresholds.

All configuration must be validated before a production run — including
`config/podcast-sources.json` (§6.5), whose absence/emptiness fails
closed rather than disabling identity checks.

---

# 17. Internal Interfaces and Data Contracts

The implementation should establish stable contracts before implementing the full pipeline.

## 17.1 Source adapter

Responsibilities:

- Identify the platform.
- Probe the source.
- Retrieve metadata.
- Verify creator identity against the approved-source registry (§6.5)
  and return the match record (entry, fields matched, provenance).
- Retrieve available captions, with per-track metadata (§6.3).
- Extract audio when necessary.
- Route every outbound connection through connection-time enforcement
  (§6.6); no unenforced fetch path exists.
- Return structured diagnostics.

## 17.2 Transcript model

Conceptual contract:

```
Transcript = {
    "source_id": str,
    "language": str,
    "segments": [
        {
            "id": str,
            "start": float,
            "end": float,
            "text": str
        }
    ],
    "provenance": str,          # captions-manual | captions-auto |
                                # captions-translated | whisper (§6.3, §7.3)
    "quality": dict,            # §7.4 metrics + metrics_basis
    "source_identity": dict,    # §6.5 match record
    "caption_track": dict | None  # selected track id/kind/language (§6.3);
                                # None for whisper
}
```

All segment timestamps must be valid and ordered. For chunked Whisper
transcription, per-chunk language results are preserved in metadata
(§8.4).

## 17.3 Understanding model

The shared understanding object from Section 5 is the interface between transcript understanding and script generation.

## 17.4 Script model

Conceptual contract:

```
ScriptResult = {
    "mode": "faithful | commentary",
    "category": str,
    "title": str,
    "script": str,
    "claims": [],
    "estimated_duration": float,
    "evidence_status": str
}
```

## 17.5 Voice result

Must return:

- Audio path.
- Duration.
- Voice configuration ID.
- Synthesis timings.
- Validation results.

## 17.6 Render result

Must return:

- Final MP4 path.
- Resolution.
- FPS.
- Video codec.
- Audio codec.
- Duration.
- Render time.
- Validation report.

## 17.7 Error model

Use stable error codes rather than relying on raw exception text.

Examples:

```
URL_REJECTED
DESTINATION_REJECTED
SOURCE_IDENTITY_UNVERIFIED
SOURCE_UNAVAILABLE
INSTA_ACCESS_BLOCKED
CAPTIONS_UNSUITABLE
TRANSCRIPTION_FAILED
AMBIGUOUS_CATEGORY
SCRIPT_EVIDENCE_FAILED
TTS_FAILED
TEMPLATE_NOT_FOUND
RENDER_FAILED
OUTPUT_VALIDATION_FAILED
CREDENTIAL_AUDIT_FAILED
CLEANUP_FAILED
PODCAST_LOCK_HELD
STAGE_INTERRUPTED
TEMPLATE_PLACEHOLDER_NOT_PUBLISHABLE
```

Every error should include:

- Stage.
- Error code.
- Human-readable explanation.
- Retryability.
- Diagnostic context.
- Resume eligibility.

Never expose credentials or secret values in diagnostics.

## 17.8 Episode provenance record (V2.4, new)

One structured record follows the episode through every stage. It is
data carried between existing modules — not a new service, stage, or
LLM. It is persisted in the episode manifest (§14) and summarized in
the SQLite history row (§14). Fields, by stage:

- **Source:** original URL, platform, source creator + identity match
  (§6.5), probed source metadata (title, duration, IDs).
- **Transcript:** origin (`captions-manual|auto|translated|whisper`),
  selected caption track (§6.3) or Whisper model + revision + compute
  type + VAD settings (§8), chunking mode/overlap (§8.4) where used,
  language result(s), transcript SHA-256, §7.4 metric version + basis.
- **Understanding:** primary argument reference, category scores +
  margin + override status (§4.1).
- **Script:** effective mode (config default vs CLI override, §16),
  script SHA-256, claim-map reference, evidence-check result (§10).
- **Narration:** TTS configuration, `voice_profile_id`, approval state
  (§11.1), measured duration, loudness/true-peak of the final mix.
- **Rendering:** template ID + `template_status`, asset SHA-256s,
  music asset + rights status (§12, §13), FFmpeg version + render
  configuration (CRF/preset, ducking calibration actually used).
- **Final output:** MP4 SHA-256, technical validation report (§12.6),
  rights record + publishable flag (§13), cleanup state (§9.3).

Any field not yet established at a stage is absent/`unknown`, never
filled with a plausible default. Provenance is what makes an episode
reproducible and a defect attributable to its originating stage.

---

# 18. Implementation Phases

Implementation is divided into eight phases.

Each phase has a defined scope, deliverables and exit gate.

No phase should silently expand into later phases.

## Phase 0 — Repository Inspection, Skeleton and Credential Audit

**Objective:** Establish the integration boundary and prove that the existing infrastructure can support the new module.

Tasks:

1. Inspect the repository structure.
2. Identify the existing GitHub pipeline.
3. Identify the News pipeline.
4. Identify launcher entry points.
5. Locate the existing LLM configuration and adapter.
6. Locate `chatterbox-tts.py`.
7. Locate `voice.ts`, batch synthesis and text preparation.
8. Identify FFmpeg installation and invocation conventions.
9. Identify the existing virtual environment and dependency management.
10. Record baseline tests and existing behavior.
11. Create the additive podcast package skeleton.
12. Create the initial configuration schema.
13. Define adapter interfaces.
14. Define the manifest model.
15. Define error codes.
16. Create deterministic offline test fixtures.
17. Audit existing LLM credentials.
18. Resolve episode storage per §14 (SQLite primary + per-episode JSON
    manifest) and the `BN-YYYY-NNN` allocation rule (§14.4).
19. Define the approved-source registry schema (§6.5) and the
    episode provenance record (§17.8) as contracts (no entries required
    yet — an empty registry fails closed, by design).
20. Define manifest crash/concurrency semantics (§14.4): `run_id`, lock
    owner, stale-`running` recovery, checksum-verified reuse.
21. Record the existing Groq client's retry/timeout behaviour (§9.1)
    as the LLM retry baseline.

Credential audit:

- Inventory existing LLM environment-variable names.
- Record only present/missing booleans.
- Never print actual values.
- Perform one minimal smoke call through the existing configuration.
- Confirm no new registration, subscription or payment is required.

Deliverables:

```
repository inspection report
dependency inventory
src/podcast/ skeleton
config/podcast.config.json
interface definitions
manifest foundation
initial tests
credential audit report
```

Acceptance criteria:

- Existing application imports still work.
- Existing GitHub tests pass.
- Existing News tests pass.
- New podcast package imports successfully.
- Configuration validates.
- Manifest tests pass.
- Credential audit passes.
- No new credentials or payments introduced.
- Storage, episode-ID, registry-schema, provenance and lock/recovery
  contracts are defined and covered by offline tests (V2.4).

**Hard gate:** If the existing endpoint is unavailable, stop. Escalate the decision instead of silently introducing a new API.

Do not start Phase 1 until Phase 0 is approved and complete.

## Phase 1 — Extraction Proof

**Objective:** Prove that the system can safely extract usable content from both supported platforms.

Tasks:

1. Implement URL validation.
2. Implement redirect-host validation.
3. Implement resolved-destination security checks.
4. Implement no-shell process invocation.
5. Implement the YouTube adapter.
6. Implement the Instagram adapter.
7. Implement source probing.
8. Retrieve manual and automatic captions.
9. Implement caption parsing.
10. Implement coverage calculation.
11. Implement continuity measurement.
12. Implement opening and ending checks.
13. Implement duplicate detection.
14. Implement content-based language matching.
15. Implement audio-only extraction.
16. Implement combined-stream fallback.
17. Implement FFmpeg WAV conversion.
18. Implement transient retry policy.
19. Implement terminal failure diagnostics.
20. Implement temporary-media cleanup verification.
21. Implement source creator identity validation (§6.5) against the
    approved-source registry, before caption acceptance/audio extraction.
22. Implement connection-time network enforcement (§6.6) for every
    outbound connection, including yt-dlp subprocess traffic; record
    the chosen mechanism and its test evidence.
23. Preserve subtitle-track metadata and selection provenance (§6.3);
    implement §7.4 metrics (speech and duration-proxy bases) and the
    §7.3 labelled language evaluation set, reporting false-Hi/false-En
    separately.

Tests:

- Valid YouTube URL.
- Valid Instagram URL.
- Invalid host.
- HTTP instead of HTTPS.
- Embedded credentials.
- Nonstandard port.
- IP address.
- Localhost.
- Redirect to unapproved domain.
- Private media destination.
- Empty captions.
- Duplicate captions.
- Incomplete captions.
- Hinglish captions.
- Language mismatch.
- Missing captions.
- Instagram anonymous access failure.
- Transient network failure.
- Terminal access failure.
- Cleanup success and failure.
- Third-party creator on an allowlisted domain → `SOURCE_IDENTITY_UNVERIFIED`.
- Title mentions the creator but channel ID does not match → rejected.
- Creator matches on handle but not channel ID → rejected.
- Redirect/DNS answer resolving to a private, loopback or link-local
  address → `DESTINATION_REJECTED`, including via manifest/segment URLs.
- DNS-rebinding simulation (first answer public, second private) → rejected.
- Translated subtitle track selected only with `captions-translated`
  provenance; never counted as source-language evidence.
- Caption metrics on long-silence / music-only fixtures judged on speech
  intervals (§7.4), with `metrics_basis` recorded.
- Retry schedule: exactly 3 attempts (immediate, +1 s, +2 s) then fail (§9.1).

Acceptance criteria:

- Both adapters return structured results.
- Identity validation gates every run; unverified sources never reach
  caption acceptance or audio extraction.
- No outbound connection occurs outside connection-time enforcement;
  unenforced fallback does not exist.
- Caption quality decisions match the specification.
- Instagram never attempts authentication bypass.
- Security tests pass.
- Transient retry behavior is correct.
- Cleanup is verified.
- Real URLs are tested where available, with exact coded diagnostics when extraction is unavailable.

## Phase 2 — Transcription

**Objective:** Establish reliable local Hindi/Hinglish transcription.

Tasks:

1. Integrate Faster-Whisper.
2. Start with small CUDA float16.
3. Enable VAD.
4. Preserve timestamps.
5. Implement transcript normalization.
6. Implement glossary handling without rewriting spoken language.
7. Benchmark whole-file detection.
8. Benchmark 30–60-second chunked detection.
9. Test Hindi and mixed recordings.
10. Measure small model performance.
11. Measure medium int8_float16 performance.
12. Measure medium float16 performance.
13. Record cold model-load times.
14. Record peak VRAM.
15. Measure real-time factor.
16. Benchmark CPU int8 fallback.
17. Generate the benchmark report.
18. If chunking is selected, implement the §8.4 stitching contract
    (speech-aware segmentation, benchmarked overlap, per-chunk language
    incl. `mixed`/`uncertain`, timestamp restoration, overlap dedup).
19. Record model revision, compute type, VAD settings and runtime
    versions for every benchmarked configuration (§17.8).

Acceptance criteria:

- Transcript JSON is valid.
- Chunk-boundary sentences appear exactly once, complete (§8.4), and
  final timestamps are valid and ordered.
- Segment timestamps are valid.
- Hindi speech remains Hindi.
- Romanized Hindi remains unchanged.
- English words inside Hindi speech are retained.
- No translation occurs during transcription.
- Selected model configuration meets the required benchmark gates.
- CPU fallback works.
- Benchmark report is preserved.

Do not automatically promote medium merely because it is faster.

## Phase 3 — Understanding, Classification and Script QA

**Objective:** Convert validated transcripts into reliable philosophical scripts.

Tasks:

1. Define the understanding schema.
2. Implement transcript-to-understanding prompts.
3. Implement primary-argument classification.
4. Implement the nine-category score system.
5. Implement threshold and margin checks.
6. Implement faithful script generation.
7. Implement commentary generation.
8. Implement sentence-level claim mapping.
9. Implement transcript segment references.
10. Implement anchor phrases.
11. Implement independent evidence checking.
12. Implement support classifications.
13. Implement failing-claim regeneration.
14. Implement title generation.
15. Implement duration estimation.
16. Implement final script validation.
17. Build the manually reviewed evidence evaluation set (§10.3) and
    measure false acceptance separately from overall accuracy.

Acceptance criteria:

- All nine categories work.
- Ambiguous classification stops.
- Both script modes work.
- Faithful scripts introduce no unsupported material.
- Commentary supports original illustrative examples.
- Every substantive claim has a traceable evidence reference.
- Unsupported and uncertain claims fail.
- Generator confidence cannot override evidence failure.
- One regeneration attempt works.
- Final scripts meet the maximum-duration constraint.
- Evidence evaluation set measured; false-acceptance rate reported and
  within the operator-agreed bound (set from the measured baseline —
  no invented number), and the single-model limitation (§10.3) is
  documented in episode output.

## Phase 4 — Voice Casting and Calibration

**Objective:** Integrate the existing Chatterbox pipeline without breaking it.

Tasks:

1. Inspect the existing TTS invocation.
2. Create a thin podcast adapter.
3. Reuse existing text preparation.
4. Reuse pronunciation handling.
5. Implement beat-based chunking.
6. Generate A/B/C voice variants.
7. Score pronunciation and naturalness.
8. Select the winning profile.
9. Lock the voice configuration.
10. Implement audio mastering.
11. Validate loudness.
12. Validate true peak.
13. Validate duration.
14. Implement the one-time tighten-and-resynthesize flow.
15. Obtain the designated generic wise-narrator reference (§11.1) as a
    Phase 4 entry prerequisite; audition A/B/C (B as FFmpeg
    post-processing), reject artifact-bearing candidates, and record
    operator listening approval per `voice_profile_id`.

Acceptance criteria:

- Existing TTS tests remain unchanged and pass.
- Podcast voice profile is independent of GitHub/News presets — the
  GitHub mascot reference is not the podcast default.
- Winning profile has recorded operator listening approval; without it
  this phase does not pass.
- Podcast can synthesize a full script.
- Narration sounds consistent.
- No voice cloning or imitation occurs.
- Audio is within the mastering targets.
- Duration is within 125 seconds.

## Phase 5 — Template Renderer

**Objective:** Produce the final vertical video.

Tasks:

1. Define the template JSON schema.
2. Implement template discovery.
3. Implement category fallback.
4. Implement background loading.
5. Implement cover cropping.
6. Implement blur and background treatment.
7. Implement foreground element rendering.
8. Implement narration-derived waveform.
9. Implement category label.
10. Implement title rendering.
11. Implement safe-zone positioning.
12. Implement music mixing.
13. Implement sidechain ducking.
14. Implement opening reveal.
15. Implement ending fade.
16. Implement FFmpeg export.
17. Implement output validation.
18. Calibrate CRF and encoding settings.
19. Implement `template_status`/`publishable` derivation (§12.1–12.2),
    alpha/codec probing of foreground elements, and full-duration
    background/music coverage checks.
20. Calibrate the §12.5 ducking contract (bus gain, sidechain reduction,
    threshold/attack/release) by listening and by measuring the final mix.

Acceptance criteria:

- All nine categories resolve correctly.
- Missing category assets fall back correctly.
- Output is 1080×1920.
- Output is 30 FPS.
- H.264 and AAC are present.
- Waveform derives from narration.
- No original source video appears.
- Audio and video are synchronized.
- No clipping or invalid output is accepted.
- Placeholder renders carry `publishable: false` and cannot be marked
  publishable by any flag or fallback.
- Final mixed audio (not voice-only) meets −14 LUFS / ≤ −1 dBTP.

## Phase 6 — End-to-End Automation

**Objective:** Connect every stage into one automatic URL-to-MP4 workflow.

Tasks:

1. Implement the orchestrator.
2. Connect extraction.
3. Connect captions and transcription.
4. Connect understanding and classification.
5. Connect script generation and evidence validation.
6. Connect Chatterbox.
7. Connect mastering.
8. Connect template selection.
9. Connect rendering.
10. Connect output validation.
11. Connect episode packaging.
12. Implement manifest persistence.
13. Implement resume.
14. Implement hash validation.
15. Implement cleanup.
16. Implement stage-level diagnostics.
17. Add the launcher menu entry.
18. Add the CLI command.
19. Add the concurrency lock.
20. Run complete end-to-end tests.
21. Wire lock ownership/stale-lock recovery (§14.4), atomic episode-ID
    allocation, SQLite history writes (§14), and the §17.8 provenance
    record into packaging.
22. Wire effective script-mode resolution (config default vs CLI
    override, §16) into packaging and the rights record (§13).

Acceptance criteria:

A single URL must be sufficient for a normal production run.

The system must not ask for manual downloads, audio files, credentials or media URLs.

A failed stage must stop the pipeline with a meaningful error.

A successful run must create a complete episode package.

Resume must not repeat successful stages unnecessarily.

Every completed episode package carries a complete §17.8 provenance
record and §13 rights record; a placeholder-templated or
cleanup-failed episode is never reported publishable.

## Phase 7 — Hardening and Regression

**Objective:** Stabilize the pipeline and protect existing application functionality.

Tasks:

1. Run the full regression suite.
2. Run YouTube end-to-end tests.
3. Run Instagram end-to-end tests.
4. Test anonymous-access failure.
5. Test caption quality edge cases.
6. Test Hindi and Hinglish fixtures.
7. Test evidence QA failures.
8. Test TTS failure recovery.
9. Test render failure recovery.
10. Test manifest corruption handling.
11. Test resume after process interruption.
12. Test temporary-file cleanup.
13. Test concurrent-run prevention.
14. Verify no credentials appear in logs.
15. Benchmark total execution time.
16. Document known limitations.
17. Freeze the implementation.
18. Re-run identity (§6.5) and connection-time egress (§6.6) regression
    tests, stale-`running` recovery, lock contention, and
    placeholder-not-publishable tests.
19. Verify retained-media/disk safeguards for any `CLEANUP_FAILED`
    episodes (§9.3), and pin + record the tested `yt-dlp` version.

Acceptance criteria:

- GitHub regression suite passes.
- News regression suite passes.
- Podcast test suite passes.
- Security tests pass.
- Recovery tests pass.
- Output validation passes.
- No new paid dependency or credential exists.
- Known limitations are documented.

---

# 19. Testing Strategy

Testing must not depend entirely on real YouTube or Instagram requests.

Use injectable interfaces for:

- LLM.
- ASR.
- TTS.
- Platform adapters.
- FFmpeg execution where appropriate.

This allows deterministic offline tests.

## 19.1 Unit tests

Test individual functions:

- URL parser.
- Security validator.
- Caption parser.
- Caption scoring.
- Language detection.
- Transcript normalization.
- Category scoring.
- Evidence classification.
- Manifest hashing.
- Template loader.
- Audio validation.
- Video metadata validation.

## 19.2 Integration tests

Test boundaries:

- yt-dlp adapter to caption parser.
- yt-dlp audio extraction to Faster-Whisper.
- Transcript to understanding.
- Understanding to script generation.
- Script to evidence checker.
- Script to Chatterbox.
- Audio to renderer.
- Renderer to validator.

## 19.3 End-to-end fixtures

Prepare deterministic test fixtures:

1. Hindi with suitable manual captions.
2. Hindi with unsuitable automatic captions.
3. Hinglish with Romanized Hindi.
4. English content.
5. Missing captions.
6. Duplicate captions.
7. Incomplete captions.
8. Ambiguous category.
9. Faithful script with unsupported claim.
10. Commentary with new illustrative example.
11. TTS timeout.
12. Render interruption.
13. Resume after successful transcription.
14. Instagram anonymous access blocked.
15. Unverified creator (allowlisted domain, wrong channel) (§6.5).
16. Translated-only subtitle track (§6.3).
17. Chunk-boundary sentence in chunked transcription (§8.4).
18. Evidence false-acceptance probes (§10.3 evaluation set).
19. Stale `running` stage after simulated crash (§14.4).
20. Placeholder template render must be `publishable: false` (§12.2).

## 19.4 Regression requirements

The new module must not alter the existing GitHub or News pipelines.

The only planned existing-application changes are:

- Additive launcher menu entry.
- Necessary dependency installation/probing.
- Shared integration points explicitly verified as backward-compatible.

---

# 20. Launcher and Operator Experience

The user-facing workflow must remain simple.

Menu:

```
Existing Application

[G] GitHub Showcase
[N] News
[P] Podcast Production
[Q] Quit
```

Podcast menu:

```
Podcast Production

Paste YouTube/Instagram URL:
```

After receiving the URL, the application handles processing automatically.

Example stage log:

```
[1/8] Probing source...
      YouTube detected
      Duration: 02:14
      Creator identity verified (approved registry match)

[2/8] Checking captions...
      Hindi automatic captions detected
      Quality: 0.86
      Captions accepted

[3/8] Understanding argument...
      Category: gita
      Score: 0.91

[4/8] Generating English script...
      Mode: faithful
      Evidence validation passed

[5/8] Synthesizing narration...
      Chatterbox batch synthesis complete

[6/8] Preparing visual template...
      Category: gita

[7/8] Rendering video...
      1080 × 1920
      30 FPS

[8/8] Validating output...
      Passed

Episode completed.
```

If something fails, display the stage, error code and useful diagnostic.

Do not show fake progress or claim that a stage succeeded before it actually has.

---

# 21. Implementation Rules

These rules govern every development phase.

## Rule 1 — No unnecessary rewrites

Reuse existing working infrastructure.

## Rule 2 — No new paid dependencies

Do not introduce paid APIs, paid subscriptions or services.

## Rule 3 — No silent credential changes

The Phase 0 audit is mandatory.

## Rule 4 — No manual operator fallback

The operator supplies one original URL only.

## Rule 5 — No platform access bypass

Instagram extraction remains anonymous and public-only.

## Rule 6 — No translation during transcription

Transcription preserves the source language and code-switching.

## Rule 7 — Evidence over LLM confidence

Unsupported or uncertain script claims must fail.

## Rule 8 — No voice cloning

Use a generic narrator.

## Rule 9 — No original source video in final output

The final video is generated from the category template, narration and other authorized assets.

## Rule 10 — No automatic publication

Every final episode requires manual rights verification.

## Rule 11 — No unverified phase progression

A phase is complete only after its tests and acceptance criteria pass.

## Rule 12 — Protect existing functionality

Run regression tests before and after integration.

## Rule 13 — Source identity fails closed (V2.4)

No caption acceptance or audio extraction for a source whose creator
does not match the approved-source registry (§6.5). Title mentions are
not identity evidence.

## Rule 14 — Enforcement at connection time (V2.4)

Every outbound connection passes validated, pinned-address,
non-public-destination-rejecting enforcement (§6.6). No unenforced
fetch fallback for any subprocess.

## Rule 15 — Placeholders are never publishable (V2.4)

Renderer-test placeholder templates may render, but their output is
`publishable: false` by construction (§12.2) and cannot be overridden
by configuration or CLI flags.

---

# 22. Recommended Execution Order

The exact development order should be:

```
1. Repository inspection
2. Existing dependency and credential audit
3. Podcast skeleton
4. Data contracts and manifest
5. Phase 0 acceptance
6. URL security
7. YouTube extraction
8. Instagram extraction
9. Caption quality engine
10. Audio extraction
11. Phase 1 acceptance
12. Faster-Whisper integration
13. Language and chunking benchmark
14. Phase 2 acceptance
15. Argument understanding
16. Classification
17. Faithful and commentary scripts
18. Independent evidence QA
19. Phase 3 acceptance
20. Chatterbox adapter
21. Voice calibration
22. Audio mastering
23. Phase 4 acceptance
24. Template loader
25. Composition renderer
26. Waveform and music
27. Video validation
28. Phase 5 acceptance
29. Pipeline orchestrator
30. Manifest and resume integration
31. Launcher and CLI integration
32. Phase 6 acceptance
33. Full regression and hardening
34. Phase 7 acceptance
35. Implementation freeze
```

Do not develop the entire pipeline in one large implementation pass.

(V2.4 placement notes: the approved-source registry schema, storage/
episode-ID decision, provenance record, and lock/recovery contracts are
Phase 0 items 18–20. Creator identity validation and connection-time
egress enforcement are Phase 1 items 21–22 and gate Phase 1 acceptance.
Caption/Hinglish/chunk evaluations gate Phases 1–2 threshold-freezing;
the evidence false-acceptance evaluation gates Phase 3. Nothing above
changes the phase order.)

---

# 23. Final Definition of Done

The project is complete only when all the following are true.

### Product behavior

- One original URL is sufficient.
- YouTube and Instagram adapters work within their access boundaries.
- Caption-first extraction works.
- Local transcription fallback works.
- Nine-category classification works.
- Both script modes work.
- Independent evidence QA works.
- Existing Chatterbox synthesis works.
- Category templates work.
- Final MP4 renders correctly.
- Output package is complete.
- Source creator identity is verified against the approved registry
  before caption/audio acceptance; unverified sources fail closed.
- Caption decisions use the §7.4 metric definitions (basis recorded);
  Hinglish detection passes its labelled evaluation.

### Reliability

- Failures have stable error codes.
- Retries are limited to transient errors, per operation class (§9.1).
- Manifest is persisted; crash recovery follows §14.4 (stale `running`
  invalidated, checksum-verified reuse, atomic episode IDs).
- Resume works.
- Cleanup is verified; cleanup failure preserves the transcript (§9.3).
- No concurrent podcast/GitHub/News GPU runs.

### Safety and rights

- URL security tests pass, including connection-time egress enforcement
  (§6.6) against redirects, manifests, segments and DNS rebinding.
- Instagram does not bypass authentication.
- No new credentials or paid services.
- No voice cloning; podcast voice profile has operator listening approval.
- Source attribution is retained.
- Publication rights default to unverified; complete §13 rights record
  present on every episode; placeholder renders are never publishable.
- No automatic publishing.

### Compatibility

- Existing GitHub functionality passes regression tests.
- Existing News functionality passes regression tests.
- Existing launcher behavior is preserved.
- Existing TTS functionality is preserved.

---

# 24. Current Project Status and Immediate Next Step

V2.3 remains the historical baseline; V2.4 is the current revision
candidate. The architecture is unchanged — V2.4 amends definitions,
gates, and records only (see `CHANGELOG_V2.4.md` for the issue-by-issue
mapping). Neither version is frozen.

**Current status:**

| Item                    | Status      |
| ----------------------- | ----------- |
| Product definition      | Defined     |
| Architecture            | Defined     |
| Platform boundaries     | Defined     |
| Category system         | Defined     |
| Script modes            | Defined     |
| Evidence QA             | Defined     |
| Transcription strategy  | Defined     |
| Voice strategy          | Defined     |
| Rendering specification | Defined     |
| Rights safeguards       | Defined     |
| Manifest and recovery   | Defined     |
| Source identity (§6.5)  | Defined (V2.4); registry entries operator-supplied |
| Connection-time egress (§6.6) | Defined (V2.4); mechanism proven in Phase 1 |
| Caption metrics (§7.4)  | Defined (V2.4); thresholds provisional pending benchmark |
| Freeze (any version)    | **Not given** |
| Phase 0 implementation  | Not started / not authorized |
| Full implementation     | Not started |

## Immediate next action

Before writing production code:

1. Open the existing GitHub Showcase repository.
2. Inspect the actual directory structure.
3. Identify the existing launcher, LLM configuration, Chatterbox integration and FFmpeg utilities.
4. Compare the repository against this implementation plan.
5. Record the exact files that need to be added or modified.
6. Establish baseline regression results.
7. Review this V2.4 revision against `CHANGELOG_V2.4.md`; only then
   decide freeze (V2.4) and authorize Phase 0 — separately.
8. Implement only the Phase 0 skeleton and credential audit.
9. Stop and report the results before proceeding to Phase 1.

**Do not start by implementing the entire pipeline.** The first engineering milestone is proving that the existing repository can support the extension without breaking its current functionality or introducing a new service dependency.

---

**Final architectural decision:** ZERO & INFINITY's podcast production system will be a modular, local-first, URL-to-video pipeline inside the existing GitHub Showcase application. It will reuse existing infrastructure, use local transcription, enforce evidence-based script validation, generate narration through the existing TTS system, render category-specific vertical videos, and preserve manual control over publication and rights verification.
