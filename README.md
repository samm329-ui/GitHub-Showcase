# GitHub Showcase Generator

<div align="center">

<img src="assets/github/presenter/character.png" alt="GitHub Showcase Generator mascot" width="170" />

**From repository link to reel — automatically, locally, and for free.**

<p>
  <a href="https://github.com/samm329-ui/GitHub-Showcase/stargazers"><img src="https://img.shields.io/github/stars/samm329-ui/GitHub-Showcase.svg?style=social&amp;label=Star" alt="GitHub stars" /></a>
  <a href="https://github.com/samm329-ui/GitHub-Showcase/network/members"><img src="https://img.shields.io/github/forks/samm329-ui/GitHub-Showcase.svg?style=social&amp;label=Fork" alt="GitHub forks" /></a>
  <a href="https://github.com/samm329-ui/GitHub-Showcase/watchers"><img src="https://img.shields.io/github/watchers/samm329-ui/GitHub-Showcase.svg?style=social&amp;label=Watch" alt="GitHub watchers" /></a>
</p>

<p>
  <img src="https://img.shields.io/badge/version-1.1.0-blue.svg" alt="version 1.1.0" />
  <img src="https://img.shields.io/badge/license-MIT-brightgreen.svg" alt="MIT license" />
  <img src="https://img.shields.io/badge/node-%3E%3D22.5-green.svg" alt="Node.js 22.5 or newer" />
  <img src="https://img.shields.io/badge/language-TypeScript-3178C6.svg" alt="TypeScript" />
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20macOS-lightgrey.svg" alt="Windows, Linux, macOS" />
  <img src="https://img.shields.io/badge/TTS-Chatterbox%20Turbo%20350M-7B61FF.svg" alt="Local Chatterbox-Turbo 350M TTS" />
  <img src="https://img.shields.io/badge/narration-Groq-orange.svg" alt="Groq narration" />
  <img src="https://img.shields.io/badge/output-9%3A16%20MP4-red.svg" alt="9:16 MP4 output" />
  <img src="https://img.shields.io/badge/subscriptions-none-brightgreen.svg" alt="No paid subscriptions" />
  <img src="https://img.shields.io/badge/PRs-welcome-brightgreen.svg" alt="Pull requests welcome" />
</p>

</div>

A local, zero-cost pipeline that turns a GitHub repository into a narrated,
captioned, 9:16 showcase video — and powers a second channel,
**Lazy News Commentary**, plus a third, **Octavia** long-form 16:9 show, from
the same engine.

- **Input:** a GitHub repository URL, or automatic discovery mode (`--discover`)
- **Output:** `output/<owner>-<repo>-<runId>.mp4` plus a per-run artifact directory in `temp/`
- **Stack:** TypeScript/Node.js, GitHub REST API, Groq (groq.com) for narration, Chatterbox-Turbo 350M TTS, Chromium (CDP), FFmpeg, `node:sqlite`
- **No:** paid subscriptions beyond a free Groq API key, n8n, Playwright, local LLM

> [!TIP]
> New here? Install with the one-click scripts in [`install/`](install/), launch
> Chrome with remote debugging, then run `npm run start -- --repo owner/repo`.
> Windows/macOS users can just double-click `run.bat` / `run.command` instead.

## Highlights

| | |
| --- | --- |
| 🎬 **Three shows, one engine** | 9:16 GitHub Showcase, 9:16 Lazy News Commentary, and 16:9 Octavia long-form — all additive, all local. |
| 🧠 **Evidence before script** | A typed fact ledger with provenance grounds narration; news goes further through a claim-level verifier and two human gates. |
| 🗣️ **Local voice, no cloud TTS bill** | Chatterbox-Turbo (350M) runs on your machine with the auditioned mascot voice and expressive delivery. Captions and gestures are timed from the *measured* audio, not guessed. |
| 🎨 **Live visual tuner** | A browser preview with deterministic sliders for mascot, captions, callouts and impact strokes — saved with one click. |
| 🔁 **It never repeats a repository** | History, dataset and GitHub node IDs are cross-checked, so renames can't sneak a repo back in. Use `--force` to override. |
| 🆓 **Free by design** | One free Groq key is the only external dependency. No n8n, no Playwright, no local LLM, no subscription. |
| 📦 **Full audit trail** | Every run writes prompt, response, script, timeline, QA and render metadata next to the MP4. |

## Quick start

```bash
npm install                 # or run install/node.* for your OS
./install/python.sh         # Windows: install\python.bat · macOS: install/python.command
npm run check && npm test   # verify the toolchain

# Start Chrome with a temporary debug profile first (port 9222), then:
npm run start -- --repo owner/repo --length 35
# or let the engine pick an unused repository:
npm run start -- --discover --dry-run
```

> [!NOTE]
> The Python installer prefetches the ~1.5 GB Chatterbox-Turbo checkpoint into
> the Hugging Face cache once. Set `SKIP_MODELS=1` to let the first run fetch it.
> Keys live in an uncommitted `.env` — see
> [`.env.example`](.env.example).

## Contents

- [1. Requirements](#1-requirements)
- [2. Install](#2-install)
- [3. Repository layout](#3-repository-layout)
- [4. Start Chrome with remote debugging](#4-start-chrome-with-remote-debugging)
- [5. Generate a video from a repository](#5-generate-a-video-from-a-repository)
- [6. Discover a candidate repository automatically](#6-discover-a-candidate-repository-automatically)
- [7. One-command run (every OS)](#7-one-command-run-every-os)
- [8. Output](#8-output)
- [9. Narration and TTS](#9-narration-and-tts)
- [10. Visual composition](#10-visual-composition)
- [11. Commands](#11-commands)
- [12. Configuration](#12-configuration)
- [13. Lazy News (second channel)](#13-lazy-news-second-channel)
- [14. Long-form Video (16:9) — Octavia](#14-long-form-video-169--octavia)
- [15. Known limitations](#15-known-limitations)
- [Topics & tags](#topics--tags)
- [Community](#community)
- [Support](#support)

## Channels at a glance

| Channel | Format | Entry point | Details |
| --- | --- | --- | --- |
| GitHub Repository Showcase | 9:16, 18–58 s | `npm run start` | [§5](#5-generate-a-video-from-a-repository), [§6](#6-discover-a-candidate-repository-automatically) |
| Lazy News Commentary | 9:16, ~49 s | `npm run start:news` | [§13](#13-lazy-news-second-channel) |
| Octavia Long-form | 16:9, ~5 min | `npm run start:longform` | [§14](#14-long-form-video-169--octavia) |

## 1. Requirements

- Node.js 22.5 or newer (the project uses the built-in `node:sqlite`)
- Google Chrome, Chromium, or Microsoft Edge
- FFmpeg and `ffprobe` available in `PATH`
- Python 3.9 or newer (the installers set up a repo-local `.venv` for you)
- Python ≥ 3.10 with `chatterbox-tts` and the Chatterbox-Turbo checkpoint (the Python installer sets this up)
- A free Groq API key (https://console.groq.com/keys) — the narration script is written by Groq
- A GitHub token in `GITHUB_TOKEN` (raises the GitHub API rate limit)
- Internet access for GitHub, Groq and loading the repository page

## 2. Install

**One click per OS** (from the repository root, in this order):

| Step | Windows | Linux | macOS |
| --- | --- | --- | --- |
| 1. Node | `install\node.bat` | `./install/node.sh` | `install/node.command` (double-click) |
| 2. Python | `install\python.bat` | `./install/python.sh` | `install/python.command` (double-click) |

`node` installs the npm dependencies and type-checks the repo. `python`
creates a repo-local `.venv`, installs `requirements.txt` (Chatterbox-Turbo
350M + PyTorch), and prefetches the `ResembleAI/chatterbox-turbo` checkpoint
into the Hugging Face cache (~1.5 GB, one time — set `SKIP_MODELS=1` to let the
first synthesis fetch it). The pipeline finds `.venv` automatically; you never
activate it by hand. See
[install/README.md](install/README.md) for details and troubleshooting.

Manual equivalent, if you'd rather do it yourself:

```bash
npm install
python -m venv .venv               # or: python3 -m venv .venv
.venv/bin/pip install -r requirements.txt   # Windows: .venv\Scripts\pip install ...
npm run check
npm test
```

The TTS checkpoint is **not** in git (too large). The Python installer
prefetches it into the Hugging Face cache; or point `CHATTERBOX_MODEL_DIR` at a
local snapshot of `ResembleAI/chatterbox-turbo`. The first synthesis downloads
it automatically if neither is set.

Both API keys are read from `.env` in the repository root (see `.env.example`),
or from the shell — the file is gitignored and never committed. The run
scripts (`run.bat` / `run.sh` / `run.command`) and the pipeline entry points
load it automatically; a shell-exported value always
wins over the file:

```bash
GITHUB_TOKEN=ghp_...
GROQ_API_KEY=gsk_...
```

`GITHUB_TOKEN` raises GitHub's anonymous rate limit; `GROQ_API_KEY` is required
for the default (Groq) narration writer. Set `SHOWCASE_SCRIPTER=rule` to use the
legacy offline writer instead (no key needed).

## 3. Repository layout

```
src/            the pipeline engine (TypeScript, ESM)
  channels/     channel-specific code (news/)
tools/
  preview/
    shared/       channel-agnostic tuner engine: config model, writer, server, launcher
    github/       GitHub Showcase tuner: page, capture-path preview, Save GitHub Frame.*
    news/         Lazy News scene tuner (placeholder)
  python/       Chatterbox-Turbo wrapper, audio aligner, asset prep
  assets/       media-processing utilities
  windows/      Chrome launcher helpers
install/        one-click installers per OS (node + python)
assets/         artwork, split per channel: github/ (presenter, callout, sfx) · news/ (scene layers)
docs/           README.md (index), architecture.md, configuration.md, lazy-news.md, archive/ (historical plans)
samples/        Chatterbox-Turbo voice auditions (gitignored)
assets/github/voice/  committed mascot reference clip for the narrator voice
assets/news/voice/    committed commentator reference clip (Lazy News)
temp/           per-run artifacts · scratch/ for experiments
output/         final MP4s
db/             SQLite history DBs (one per pipeline — see db/README.md)
dataset/        archived narration scripts, one per channel (see dataset/README.md)
vendor/         vendored third-party source: fortress-reach/ (MIT) — optional browser lane, see docs/lazy-news.md §6.4
```

The [docs index](docs/README.md) maps everything in `docs/`. The full tour
lives in [docs/architecture.md](docs/architecture.md); every environment
variable is documented in
[docs/configuration.md](docs/configuration.md). Point-in-time design plans and
completed checklists are preserved under `docs/archive/`.

## 4. Start Chrome with remote debugging

This project controls a separate Chrome instance. Use a temporary profile; do not
expose the debugging port to the public internet. `run.bat` does this for you on
Windows; on other platforms:

```bash
google-chrome --remote-debugging-port=9222 --user-data-dir=/tmp/github-showcase-chrome
```

Leave the browser open while generating the video.

## 5. Generate a video from a repository

```bash
npm run start -- --repo https://github.com/owner/repo
```

You can also pass `owner/repo`:

```bash
npm run start -- --repo owner/repo
```

Video length is configurable per run with `--length` (18–58 seconds, default 35):

```bash
npm run start -- --repo owner/repo --length 45
npm run start -- --discover --length 58
```

## 6. Discover a candidate repository automatically

```bash
npm run start -- --discover
```

It runs the **mainstream sweep** by default (one `topic:` query per winning
mainstream zone, ranked by stars; `SHOWCASE_DISCOVER_MODE` overrides, `--mode`
forces another), applies hard rejection gates and a transparent 0-100 score, and
picks the best eligible repository that has **never been used** — strict
exclusion covers every previously attempted repository plus every script/video
in `dataset/github/`, matched by both name and GitHub node ID (so renames can't
slip through). To deliberately regenerate one, pass `--force` with `--repo`. Repositories in
**priority categories** — AI (Tier S, +12); finance, cybersecurity, life tools,
media studio, 3D graphics, scrapers (Tier A, +10); innovation, dev tools
(Tier B, +6) — receive a score boost and may clear a lower eligibility floor
(+55 by default). A repository matching no priority zone **cannot** win a
`mainstream` sweep; see
[docs/configuration.md](docs/configuration.md#github-showcase-channel--shared-engine).
Use `--dry-run` to
report the selection and narration without rendering, and `--mode` to force a
mode:

```bash
npm run start -- --discover --dry-run
npm run start -- --discover --mode underdog
npm run start -- --discover --mode mainstream
```

## 7. One-command run (every OS)

| OS | Launcher |
| --- | --- |
| Windows | `run.bat` (or `run.bat github --repo owner/name`) |
| Linux | `./run.sh` (or `./run.sh github --repo owner/name`) |
| macOS | `./run.command` in Finder, or `./run.sh` in Terminal |

The runners check for Chrome/Edge, FFmpeg, FFprobe and Python, start a visible
browser, and run the pipeline. Direct invocations pass straight through:
`run.sh news --topic ai --discover`, `run.bat --discover`, etc.

## 8. Output

- Final MP4: `output/<owner>-<repo>-<runId>.mp4`
- Per-run artifacts: `temp/<owner>-<repo>-<runId>/`
  - `repository.json`, `selection.json`, `facts.json`, `narration.json`, `timeline.json`
  - `llm-prompt.json`, `llm-response.json`, `llm-script.json` — the exact Groq
    request, the raw completions (with token usage), and the sanitized plan
    (`SHOWCASE_SCRIPTER=llm` only)
  - `explanation-plan.json`, `script-quality.json` — the legacy rule-based
    writer's artifacts (`SHOWCASE_SCRIPTER=rule` only)
  - `render-metadata.json` — the voice preset (id/speed/language), the exact
    Chatterbox engine/model/device/reference, the video spec and the mascot layout used
  - `speech-envelope.json` — the measured 25 Hz amplitude envelope that drives the character
  - `story.json` — the mobile-capture source, crop end and scroll-budget warnings
  - `audio/segment-*.wav`, `narration.wav`, `captions.ass`
  - `work/capture/mobile-page-full.jpg`, `mobile-page.json`, `story-page.jpg`
  - `work/visual/reference-*.jpg` (0/25/50/75/100%), `contact-sheet.jpg`, `ffmpeg-stderr.log`
  - `qa.json`, `run.log`
- History databases (one per pipeline): `db/showcase-history.db` (GitHub), `db/news-history.db` (Lazy News) — see `db/README.md`
- Script dataset (both pipelines): `dataset/github/` · `dataset/news/` — every generated script saved as-is with provenance, reusable for compilations; `dataset/index.jsonl` indexes each channel. Query with `npm run scripts:list` / `npm run scripts:show`

## 9. Narration and TTS

**Default writer: Groq (`SHOWCASE_SCRIPTER=llm`).** The script is written by a
Groq chat model in a single request per video, grounded on the typed fact
ledger (purpose, features, use cases, install, license, activity, release —
with provenance), the repository metadata, a trimmed README excerpt
(`GROQ_MAX_INPUT_CHARS`) and the requested length budget. The model is told to
open with the name and one-line purpose, explain the mechanism before any
metrics, give one concrete use case, keep commands spoken-as-words, and to
never invent claims. It returns JSON segments, which are sanitized (unknown
purposes coerced, terminal punctuation repaired) and mapped onto the same
`NarrationPlan` the rest of the pipeline consumes — Chatterbox-Turbo, captions, callouts,
scroll, QA all work unchanged. Example:

- One request per video (plus at most one "shorten it" retry when the draft
  overshoots the 58-second ceiling); token usage is logged on every call.
- Rate-limit discipline: `Retry-After` is honoured on HTTP 429 and used as a
  floor, otherwise exponential backoff with full jitter (3s → 6s → 12s),
  other 5xx get one retry, 4xx fails fast. Retries are capped by
  `GROQ_MAX_RETRIES` (default 3). If the free-tier budget is exhausted the
  run fails loudly; point `GROQ_MODEL` at a lighter model (e.g.
  `openai/gpt-oss-20b`) if that keeps happening.
- Minimal gates by design: the LLM path requires parseable JSON, 3+ usable
  segments, and estimated duration ≤ 58s. The legacy citation/repetition
  gates do not run on this path. If Groq errors or the draft is
  unrecoverably over-long, the run fails loudly — there is no silent
  fallback.
- `SHOWCASE_SCRIPTER=rule` reproduces the legacy writer exactly: a typed fact
  ledger feeds a constrained story grammar (`identity → value → proof/demo →
  setup → availability → caveat → cta`), evidence-ranked clauses and a quality
  gate before TTS.
- Priority categories: tiered score boosts (S: AI agents, AI/ML +12; A: finance,
  cybersecurity, life tools, media studio, 3D graphics, scrapers +10; B:
  innovation, dev tools +6) added via the `priority` breakdown dimension, plus a
  lower eligibility floor for priority matches (`SHOWCASE_PRIORITY_MIN_SCORE`,
  default 55). The boost never bypasses the hard rejection gates.
- Chatterbox-Turbo (350M, English) runs locally. The mascot keeps the voice
  that won the identical-script audition: the `am_fenrir` sample is committed
  as `assets/github/voice/mascot-reference.wav` and passed to the model as a
  reference clip, so the new engine supplies the emotional delivery without
  changing the character. The preset lives in one place (`VOICE_PRESET` in
  `src/config.ts`) and is recorded in every run's `render-metadata.json`.
  Turbo has no `speed` or `exaggeration`/`cfg_weight` controls — those are not
  faked. Emotion comes from the reference clip and paralinguistic tags such
  as `[laugh]` written into the speech text (`src/tts-text.ts` preserves them).
  Set `CHATTERBOX_VOICE` / `CHATTERBOX_REFERENCE` to audition another clip with
  `npm run voice:audition`; `"builtin"` uses the checkpoint's own voice.
- Captions and speech are separate. Captions use `captionText` exactly as
  authored; only speech passes through `src/tts-text.ts`. That boundary removes
  Markdown, fenced code, URLs and raw command syntax and expands versions,
  dates, times, percentages and technical acronyms before the TTS engine sees them.
- Narration never sends README prose, Markdown, code, URLs or metadata directly
  to the TTS engine. The rule-based compiler writes a short sentence first; the speech
  normaliser is a safety net, not a second writer.
- Chatterbox-Turbo exposes no phoneme timings, so caption timing uses measured
  per-chunk audio durations with syllable and punctuation weighting. There is
  no exact word-level alignment claim; phrase boundaries are estimated inside
  a measured segment. Phoneme timings are used automatically if a future model
  provides them.
- Audio duration is authoritative for the final timeline. A script that runs
  long is shortened and regenerated, never sped up. Every sentence is timed by
  the synthesizer's measured output — fixed per-sentence durations are never
  assigned — and captions, scroll and gestures are rebuilt from those timings.
- A structural gate runs before TTS (`src/narration-ir.ts`) on the **legacy
  writer** (`SHOWCASE_SCRIPTER=rule`): the script must compile to a narration
  that states the repository purpose, explains how it works, and gives a
  practical use case. Popularity metadata (stars, forks, license) may not
  exceed 35% of narration words when real explanation evidence exists. The
  Groq writer does not run this gate; its contract is parseable JSON plus the
  58-second ceiling.

## 10. Visual composition

- 1080 x 1920, 9:16, solid `#F2EFE9` background.
- One upright `#0D1117` card, 810 x 1668 px, 28 px radius, neutral multi-layer
  shadow. No tilt, phone frame, scenery, or neon glow.
- The repository content is a **real mobile-width screenshot** of the public
  GitHub page: 405 x 720 CSS px at device scale factor 2, captured once and
  normalized to the 810 px card width. It is one tall image, not a rebuilt
  desktop mock.
- The card, browser bar, caption overlay and character stay stationary. Only the
  tall page image is translated inside a clipped 810 x 1584 viewport.
- The story is cropped to the last narrated section, the scroll-speed budget and
  a five-viewport cap. If the install section sits farther down than the budget
  allows, the video ends earlier instead of racing.
- GitHub's mobile DOM does not always expose a `features` heading. The scroll
  planner falls back to the README intro so a feature tour does not park on the
  file list.
- Captions are 42 px bold white text with selective `#FFD629` highlights, seated
  over the lower-middle of the page with an outline and shadow. Phrases break at
  strong clause marks and wrap to at most two lines. No filled word boxes, no
  progress bar, no scrubber.
- The presenter is a configurable mascot layer (`MASCOT_LAYOUT` in
  `src/config.ts`), sized by **width ratio of the 1080 px canvas** (681 px) and
  anchored to the lower-right **canvas corner**, not the card. It overlaps the
  card, enters from the bottom-right and settles smoothly within the first
  380 ms. Pose selection is narration-driven: `present` for the introduction,
  `point` when explaining a feature or install step, and `close` for the CTA.
  Framing and a small lean change with the role; body bob and tilt follow the
  measured speech envelope.
- **Animated Comic Speech Bubble Callouts**: Multi-cue callout system scheduled
  chronologically across the timeline (`src/callout-overlay.ts`). Derives short,
  concise, evidence-backed headlines from verified proposition roles (purpose,
  mechanism, workflow/example, benefit). The bubble shell uses a transparent PNG
  with separate rendered text. Bubble placement and safe text bounding box are
  asset-aware (`CalloutAssetProfile`), precisely targeting the mascot's head
  anchor across per-frame animated bobs and leans while respecting face/glasses
  protection and caption collision bounds.
- **Mascot Comic Impact Accents**: Dynamic yellow SVG strokes (`src/impact-accents.ts`)
  authored with varied ray, spark and sweep shapes. Bursts are scheduled with
  reproducible seeded jitter at semantically meaningful beats (idea presentation,
  bubble entrance), rendering on independent rear and front SVG layers without
  obscuring text or mascot facial features.
- **Live Preview & Visual Tuning**: double-click `tools/preview/github/Save GitHub Frame.bat`
  (Windows), `tools/preview/github/Save GitHub Frame.command` (macOS) or
  `Save GitHub Frame.sh` (Linux) — a browser preview opens with sliders, no terminal
  required, and changes
  auto-save 1.5 seconds after you stop moving (or click **Save (one click)** to save
  immediately); `npm run preview:launch` remains as the manual path to tweak the
  visual composition —
  mascot sizing, shadow, caption panel, callout typography, timing and impact
  strokes with deterministic sliders, one-click save, live Instagram Reels safe
  zones and a mock Reels overlay (top bar, action rail, caption bar) — the
  mascot, speech bubble and caption panel ship positioned as one Instagram-safe
  group (`MASCOT_LAYOUT.offsetY`, `CAPTION_OVERLAY.topPx`) so subtitles never
  hide behind the Reels caption bar. Save writes **`visual-overrides.json`** at
  the repository root — the only file the preview owns — and the pipeline
  merges it over the committed composition at startup. Delete the file to
  return to the committed look. A browser-folder fallback (Save to folder…)
  and an "Copy text" textarea are also available when the helper server is
  not running.
- Scroll scheduling includes a travel-time pass: a narrated section whose
  speech hint arrives earlier than the speed ceiling permits is reached **late
  in full** rather than stopped halfway. The measured audio timeline is the
  single source for caption, scroll and gesture timing, in this order:
  generate + validate narration → synthesize → measure durations → align
  captions → schedule scroll reveals → trigger gestures → render + validate.
- `assets/github/presenter/character-close.png` is a medium close-up crop of the same supplied
  artwork. It keeps the face and hands in frame at the CTA. The artwork
  contains a single pose, so the renderer does not invent arm or hand
  articulation. Real pointing/gesture art can be dropped in through
  `SHOWCASE_CHARACTER_POINT_PNG` / `SHOWCASE_CHARACTER_CLOSE_PNG` without code
  changes. This is presenter motion, not lip-sync or skeletal animation.

## 11. Commands

```bash
npm run check           # TypeScript type check (src + tests + tools)
npm test                # Run all tests
npm run preview         # Render a single preview (uses a fixture repository)
npm run preview:launch  # Live preview; Save writes visual-overrides.json
npm run voice:audition  # Generate Chatterbox-Turbo voice samples
npm run start:news      # Lazy News channel (see §13)
npm run news:prepare-assets  # Cut RGBA layers from the Lazy News artwork
npm run news:selftest-alignment   # Alignment structural self-check
```

## 12. Configuration

Every environment variable, file and precedence rule is documented in
[docs/configuration.md](docs/configuration.md). `.env.example` shows the common
ones inline. The product rule is a hard maximum of 58 seconds.

## 13. Lazy News (second channel)

The same automation engine powers a second show: one story per episode, English
only, non-commercial. It is NOT a genre fork — it is the same pipeline with a
different content-intelligence stage (discover → corroborate → ledger → script),
a different presenter (the lazy office commentator from `assets/news/`), and
the same rules: Chatterbox-Turbo voice, measured audio timeline, captions/waveform from
alignment, Chromium→FFmpeg render, QA, SQLite history.

**How it works**

`run.bat` → choose `[1] GitHub Repository Showcase` (launches Chrome on port 9222
exactly as before) or `[2] Lazy News Commentary` (uses its own headless Chromium —
evidence on 9223, render on 9224 — and never touches the GitHub Chrome window).
Direct invocations also work: `run.bat github --repo owner/name` (or `./run.sh github --repo owner/name`),
`run.bat news --topic ai --discover` (or `./run.sh news --topic ai --discover`), and legacy `run.bat --discover` still routes
to the GitHub channel with Chrome launched.

```bash
npm run start:news -- --discover --topic ai          # discover + shortlist from permitted sources
npm run start:news -- --url https://pib.gov.in/...    # story from a permitted primary source
npm run start:news -- --url <url> --dry-run           # artifacts + reports, no media
npm run start:news -- --approve A --run-dir temp/news-<slug>   # Gate A (facts)
npm run start:news -- --resume temp/news-<slug>                 # resume after Gate A → Gate B
npm run start:news -- --approve B --run-dir temp/news-<slug>   # Gate B (script + voice)
npm run start:news -- --resume temp/news-<slug>                 # render + QA → output/news/
npm run start:news -- --skip-audio --resume temp/news-<slug>    # re-render without re-synthesizing
```

**Two mandatory human gates before rendering.** Gate A (factual package) and
Gate B (script + voice) block the render under every configuration; Gate C
(final MP4 preview) blocks publication. No environment variable bypasses them.
Approvals are recorded in `gate-approvals.json` with a SHA-256 of the exact
payload shown.

**Evidence before writing.** Discovery (RSS/GDELT/Bluesky, plus the optional Fortress-Reach browser lane — see docs/lazy-news.md §6.4) is a signal layer
only. The script may only use facts that passed a claim-level ledger verifier:
every number/date/name/quote must appear in collected evidence from **permitted
primary records** (Government of India, RBI, MEA, Sansad, ECI, Supreme Court, UN,
SEC EDGAR, company newsrooms, arXiv). Every enabled source has an individual
policy with an explicit `permissionBasis` (`public_domain | explicit_license |
written_permission | terms_reviewed | discovery_only`);
`config/news-sources.json` lists them. BBC/Guardian-style discovery sources can
never reach evidence or the Groq prompt. Groq never touches the evidence: atomic
claims are extracted deterministically (`src/channels/news/claims.ts`, verbatim
rule grammars) and decided by the deterministic claim-level verifier; Groq writes
only the narration script. `--assist claims` re-enables LLM claim proposals for
comparison, but it is off by default. You approve what is safe to say.

**Alignment.** `tools/python/align_audio.py` aligns the approved transcript
against `narration.wav` with a transcript-conditioned forced aligner (WhisperX/
Montreal Forced Aligner preferred; `faster-whisper` CTranslate2 fallback,
installed via `pip install faster-whisper` or `pip install -r requirements.txt`).
≥99% token coverage is enforced; monotonicity is mandatory; missing words are
listed, never silently interpolated. Captions & callouts burn at the measured
word onsets.

**Scene.** 941×1672 native artwork (`assets/news/original/`), RGBA-cut
layers (`tools/python/prep_lazy_news_assets.py` — never use a global white
color key; the white shirt/paper must survive). Opening has the headline on
the noticeboard; `narration_focus` dims/blurs only the background group;
`board_callout` restores it with a type-on reveal and yellow marker strip;
sticky notes drift at independent phases; the narrator enters from the left and
idles. Export 1080×1920 H.264/yuv420p, 30 fps, ~49 s episode, `-16 LUFS` loudnorm.

**Discovery vs evidence, honestly:** `--discover` uses RSS on registered outlets
(BBC, Guardian, AJ, NPR, CNBC, and the now-registered
`economictimes.indiatimes.com` / `thehindu.com` for non-commercial commentary
with on-screen attribution). Outlets whose article text is not licence-cleared
never reach evidence or Groq — instead the episode rides on their **metadata**
(title + one-line description) and every claim stays attributed to the outlet
("according to BBC…"). The pipeline never fetches, quotes or cites what it is
not permitted to use.

**JS-rendered stories:** if the article body is loaded by the client (Economic
Times, many news sites), the collector first tries JSON-LD `articleBody`
extraction, then falls back to headless Chromium (`NEWS_EVIDENCE_PORT`, default
9223) `document.body.innerText`. Frame capture uses a separate headless Chromium
(`NEWS_RENDER_PORT` / `NEWS_CHROME_DEBUG_URL`, default `http://127.0.0.1:9224`) —
neither touches the GitHub channel's port-9222 Chrome. No paywall, 403 or CAPTCHA
bypass exists anywhere in the code; failures are loud.

**Outputs:** `output/news/<slug>-<runId>.mp4` and the full episode audit bundle
in `temp/news-<slug>/` (evidence ledger, source records, script, gate approvals,
alignment, QA).

**Editing:** unlike the GitHub mascot preview, v1 tuning is code-driven — the
scene constants live in `src/channels/news/scene.ts` (no `config/news-scene.json`
exists yet); a `--skip-audio` fast pass makes visual iterations ~90 s. A browser
editor with one-click save is planned (needs the same `visual-overrides`
mechanism as the GitHub channel — see `docs/lazy-news.md` §"preview:news:live").

See [docs/lazy-news.md](docs/lazy-news.md) (FINAL IMPLEMENTATION SPECIFICATION)
for the full specification, legal source policies, gates, acceptance criteria and
phase plan.

## 14. Long-form Video (16:9) — Octavia

A third production mode inside the same application: five open-source GitHub
repositories per episode, presented countdown-style (weakest first → strongest
as #1, ranks never shown on screen), one continuous ~5-minute landscape video.

```bash
npm run start:longform            # console entry; press any key at the end
run.bat longform                  # Windows helper
./run.sh longform                 # Linux/macOS
# or interactively: [1] GitHub Repository Showcase → [2] Long-form Video (16:9)
```

How it works (all stages additive; Short-form and News are untouched):

- **Selection** — deterministic quality-based ranking over `dataset/github/*.json`
  (completed Short-form script archives). Five repos per episode, strongest
  selected last, `node_id` identity, committed atomically in
  `db/longform-history.db` with `UNIQUE(repository_node_id)` — a repository
  used once can never enter another Long-form episode. Resume with
  `--resume` picks up an interrupted episode with its original five.
- **Script** — one cohesive Groq-written episode built from evidence packets
  (fact ledgers + README excerpts), validated (word floor, factIds ⊆ packet,
  repo-name present, exact presentation order) and regenerable once on failure.
- **Media** — local Chatterbox-Turbo narration (measured, forced word alignment via
  faster-whisper/WhisperX), deterministic asset pipeline (authentic desktop
  captures of each repository, no mock fallback), camera keyframes, exact-text
  highlight engine, typography-reveal intros (no countdown cards), kinetically
  animated word-timed captions, licensed SFX set and one ducked BGM bed.
- **Render** — hybrid compositor: authentic capture files + FFmpeg crop/scale
  cameras, per-scene bounded MP4 segments joined with the concat demuxer, then
  one AAC mux. Segment reuse across resumes is content-hash based.
- **Recovery** — every expensive stage is fingerprinted
  (`temp/longform/<episodeId>/checkpoints/`); `--resume` reuses anything the
  unchanged inputs can prove valid.

Output: `output/longform/<episodeId>/` with `final.mp4`, `episode-metadata.json`,
`chapters.json`, `captions.srt|.ass`, `scene-manifest.json`, `asset-licenses-used.json`
and `qa-report.json`.

Environment: `LONGFORM_ALLOW_UNVERIFIED_ASSETS=1` (development only — permits
unverified BGM/SFX/mascot assets; the episode MUST NOT be published in that
state). See `assets/longform/asset-licenses.json`.

## 15. Known limitations

- Narration is written by Groq (`SHOWCASE_SCRIPTER=llm`, the default). It is
  grounded on the typed fact ledger and the README excerpt, but unlike the
  legacy rule-based writer it is not fact-citation-gated — the prompt's
  no-invention rule is the guardrail, and `llm-prompt.json` /
  `llm-response.json` in the run directory record exactly what the model saw
  and said. Set `SHOWCASE_SCRIPTER=rule` for the deterministic offline writer
  (no API key, no non-determinism, duller copy).
- Groq output is non-deterministic: the same repository can produce a
  different script on re-run. The script hash recorded in history is still
  stable per output, not per input.
- Priority discovery is heuristic (topics + description keywords); a priority
  repository with an unparsable README can still lose to a stronger generic
  one, and a non-priority repository can still win outright. Tier bonuses are
  editorial judgements weighted by past channel performance and can be
  re-tuned from the `priorityCategories` recorded in each dataset entry.
- "Trending" is never claimed without dated star snapshots.
- Primary mode uses a real mobile-width screenshot of the public repository
  page. The DOM fallback (used only when that capture fails) is built from
  repository data, so its layout is an approximation.
- Automatic discovery is heuristic. Review the repository and generated claims
  before publishing.
- GitHub unauthenticated API rate limits apply; set `GITHUB_TOKEN` to raise them.
- The first run depends on your local Chrome, FFmpeg, Python and Chatterbox-Turbo setup.

## Topics & tags

GitHub topics are the search surface that makes a repository discoverable — they
are set in the repository settings (or with `gh`), not by a file in the repo.
These are the recommended 20 topics for this project:

```
typescript  nodejs  github  automation  video-generation  video-automation
text-to-speech  tts  chatterbox  ffmpeg  chromium  groq  llm  content-creation
social-media  instagram-reels  short-form-video  cli  sqlite  open-source
```

With an authenticated [GitHub CLI](https://cli.github.com/) you can apply all of
them in one shot (run from this directory):

```bash
gh repo edit samm329-ui/GitHub-Showcase \
  --add-topic typescript --add-topic nodejs --add-topic github \
  --add-topic automation --add-topic video-generation --add-topic video-automation \
  --add-topic text-to-speech --add-topic tts --add-topic chatterbox \
  --add-topic ffmpeg --add-topic chromium --add-topic groq \
  --add-topic llm --add-topic content-creation --add-topic social-media \
  --add-topic instagram-reels --add-topic short-form-video \
  --add-topic cli --add-topic sqlite --add-topic open-source
```

The same command (plus a suggested repository description) is kept in
[`.github/TOPICS.md`](.github/TOPICS.md). GitHub allows at most 20 topics per
repository, so swap rather than add if you want a different mix.

## Community

This project is built in the open. Before contributing, please read:

- [CONTRIBUTING.md](CONTRIBUTING.md) — setup, workflow and review expectations
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) — the standard we hold ourselves to
- [SECURITY.md](SECURITY.md) — how to report a vulnerability privately
- [CHANGELOG.md](CHANGELOG.md) — what changed between versions

Bug reports and feature requests are easiest through the
[issue templates](.github/ISSUE_TEMPLATE/); pull requests use the
[PR template](.github/PULL_REQUEST_TEMPLATE.md).

## Support

If this saved you time, the highest-signal thing you can do is **star the
repository** — it is what makes the next person find it.

<div align="center">

<a href="https://github.com/samm329-ui/GitHub-Showcase/stargazers"><img src="https://img.shields.io/github/stars/samm329-ui/GitHub-Showcase.svg?style=social&amp;label=Star%20this%20repo" alt="Star this repository" /></a>

Built and maintained by [@samm329-ui](https://github.com/samm329-ui) · MIT licensed · [Back to top](#github-showcase-generator)

</div>
