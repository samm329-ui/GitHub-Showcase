# Acharya Prashant URL-to-Video Production Pipeline

## Complete Technical Architecture & Implementation Roadmap

**Project:** GitHub Showcase — Additive Podcast Production Module
**Project / Podcast identity:** ZERO & INFINITY
**Specification baseline:** V2.3
**Document status:** Implementation blueprint — pending V2.3 freeze approval
**Implementation status:** Not started
**Execution policy:** Phase-gated; no phase advances without passing its acceptance criteria.

> Provenance: Recovered V2.3 specification, supplied by the operator and
> saved into the repository on 2026-12-06. Substantive content is preserved
> in full below; formatting is normalized to Markdown. The companion
> `IMPLEMENTATION_PLAN_V2.3.md` records the build roadmap, the repository
> adaptation decisions, and current authorization status.

---

# 1. Executive Summary

## 1.1 What are we building?

We are building an automated content-production pipeline that converts an original Acharya Prashant YouTube video or Instagram Reel into a short, English-language philosophical podcast video.

The operator should only need to provide one thing:

**The original YouTube or Instagram URL.**

The system handles everything else:

1. Validates the URL and identifies the platform.
2. Extracts video metadata and available subtitles.
3. Evaluates subtitle quality.
4. Uses subtitles if they meet the quality threshold.
5. Otherwise extracts audio and transcribes it locally.
6. Understands the central philosophical argument.
7. Classifies the content into one of nine categories.
8. Generates an English script.
9. Checks the script against the original transcript.
10. Synthesizes narration using the existing Chatterbox TTS system.
11. Renders a vertical video using category-specific visual templates.
12. Validates the final video and audio.
13. Produces the final MP4 and supporting episode artifacts.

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
| Source                 | Acharya Prashant content only                                |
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

Resolved media destinations must also be checked to prevent access to localhost, private, or link-local destinations.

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
- Coverage below 0.80.
- Exact duplicate segment ratio above 30%.

Opening and ending gaps are measured against:

```
max(10 seconds, 5% of media duration)
```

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

A good Hinglish caption must not be rejected simply because it uses Latin characters.

Record the subtitle source and quality score:

```
captions-manual
captions-auto
whisper
```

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

Maximum three attempts.

Backoff:

```
Attempt 1: immediate
Attempt 2: 1 second
Attempt 3: 2 seconds
Final backoff allowance: 4 seconds where applicable
```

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

The evidence checker must be separate from the script generator.

The checker receives:

- Source transcript.
- Referenced segment IDs.
- Script claims.
- Anchor phrases.
- Script mode.

The checker determines whether the source actually supports the claim.

Generator confidence is never proof.

If the checker returns uncertain, QA fails.

One regeneration using the failing-claim list is permitted.

If the second attempt still fails:

```
SCRIPT_EVIDENCE_FAILED
```

Preserve the claim map and diagnostic information.

A 100% claim-to-segment mapping does not by itself establish correctness. The actual support classification is what matters.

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

Phase 4 tests three candidate configurations:

A. Existing reference voice.

B. Pitch/tempo variation, only if artifact-free.

C. Warm EQ variation.

Score on:

- Naturalness.
- Pronunciation.
- Clarity.
- Warmth.
- Listening fatigue.

Lock the winning version.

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

Starting defaults:

```
Music level: -26 dB
Sidechain ducking: -4 dB
```

Music must remain below narration.

Music fades in and out smoothly.

## 12.6 Export quality

Start with CRF 18 and a reasonable encoding preset.

Calibrate the final settings during Phase 5.

Do not assume a successful FFmpeg exit means the video is valid.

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

Every episode includes a manual publication checklist.

Default metadata:

```
{
  "publishing_rights_verified": false
}
```

The pipeline must never:

- Set this to true automatically.
- Automatically publish content.
- Represent a completed render as legally cleared.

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

Episode log:

```
dataset/podcast-episodes.json
```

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
└── dataset/
    └── podcast-episodes.json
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
  "classification": {
    "minimum_score": 0.60,
    "minimum_margin": 0.12
  },
  "captions": {
    "minimum_words": 10,
    "minimum_coverage": 0.80,
    "minimum_quality": 0.75,
    "duplicate_ratio_limit": 0.30
  },
  "transcription": {
    "default_model": "small",
    "default_compute_type": "float16",
    "vad": true,
    "chunk_seconds": 45
  },
  "script": {
    "default_mode": "faithful",
    "target_seconds": 110,
    "maximum_seconds": 125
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

This is a starting schema, not permission to invent new credential fields or override the locked V2.3 requirements.

All configuration must be validated before a production run.

---

# 17. Internal Interfaces and Data Contracts

The implementation should establish stable contracts before implementing the full pipeline.

## 17.1 Source adapter

Responsibilities:

- Identify the platform.
- Probe the source.
- Retrieve metadata.
- Retrieve available captions.
- Extract audio when necessary.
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
    "provenance": str,
    "quality": dict
}
```

All segment timestamps must be valid and ordered.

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
```

Every error should include:

- Stage.
- Error code.
- Human-readable explanation.
- Retryability.
- Diagnostic context.
- Resume eligibility.

Never expose credentials or secret values in diagnostics.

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

Acceptance criteria:

- Both adapters return structured results.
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

Acceptance criteria:

- Transcript JSON is valid.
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

Acceptance criteria:

- Existing TTS tests remain unchanged and pass.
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

Acceptance criteria:

A single URL must be sufficient for a normal production run.

The system must not ask for manual downloads, audio files, credentials or media URLs.

A failed stage must stop the pipeline with a meaningful error.

A successful run must create a complete episode package.

Resume must not repeat successful stages unnecessarily.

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

### Reliability

- Failures have stable error codes.
- Retries are limited to transient errors.
- Manifest is persisted.
- Resume works.
- Cleanup is verified.
- No concurrent podcast/GitHub/News GPU runs.

### Safety and rights

- URL security tests pass.
- Instagram does not bypass authentication.
- No new credentials or paid services.
- No voice cloning.
- Source attribution is retained.
- Publication rights default to unverified.
- No automatic publishing.

### Compatibility

- Existing GitHub functionality passes regression tests.
- Existing News functionality passes regression tests.
- Existing launcher behavior is preserved.
- Existing TTS functionality is preserved.

---

# 24. Current Project Status and Immediate Next Step

The recovered V2.3 specification is the baseline. It should not be replaced with a new architecture simply because the previous working session was lost.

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
| Phase 0 implementation  | Not started |
| Full implementation     | Not started |

## Immediate next action

Before writing production code:

1. Open the existing GitHub Showcase repository.
2. Inspect the actual directory structure.
3. Identify the existing launcher, LLM configuration, Chatterbox integration and FFmpeg utilities.
4. Compare the repository against this implementation plan.
5. Record the exact files that need to be added or modified.
6. Establish baseline regression results.
7. Freeze V2.3 and authorize Phase 0.
8. Implement only the Phase 0 skeleton and credential audit.
9. Stop and report the results before proceeding to Phase 1.

**Do not start by implementing the entire pipeline.** The first engineering milestone is proving that the existing repository can support the extension without breaking its current functionality or introducing a new service dependency.

---

**Final architectural decision:** ZERO & INFINITY's podcast production system will be a modular, local-first, URL-to-video pipeline inside the existing GitHub Showcase application. It will reuse existing infrastructure, use local transcription, enforce evidence-based script validation, generate narration through the existing TTS system, render category-specific vertical videos, and preserve manual control over publication and rights verification.
