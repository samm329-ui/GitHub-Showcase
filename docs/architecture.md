# Architecture

One engine, two channels. Both render a 1080Ã—1920 (9:16) narrated, captioned
Reel with the same rules: Chatterbox-Turbo 350M TTS locally, measured-audio timeline, real
mobile-width browser screenshots driven over Chrome DevTools Protocol, FFmpeg
H.264 export, QA gates, SQLite run history.

## Channels

| Channel | Entry point | Flow |
| --- | --- | --- |
| GitHub Repository Showcase | `npm run start -- --repo owner/name` | discover â†’ fetch â†’ fact ledger â†’ Groq script â†’ Chatterbox-Turbo â†’ render |
| Lazy News Commentary | `npm run start:news -- --discover --topic ai` | discover (RSS/GDELT/Bluesky) â†’ evidence ledger â†’ Gates A/B â†’ Chatterbox-Turbo â†’ render |

Lazy News is **not** a genre fork: it is the same pipeline with a different
content-intelligence stage (corroborate â†’ claim ledger â†’ script) and a different
presenter (the lazy office commentator from `assets/news/`). See
[`lazy-news.md`](lazy-news.md) for the channel spec.

## Runtime environment (cross-OS)

- **Installers** (`install/`): `node` checks Node â‰¥ 22.5, `npm install`, type-check;
  `python` run-tests `python`/`python3`/`py` (the Windows Store stub is skipped
  because it isn't an interpreter), creates a repo-local `.venv`, installs
  `requirements.txt`, and prefetches the Chatterbox-Turbo checkpoint into the HF cache.
  One file per OS: `node.bat` / `node.sh` / `node.command` (macOS double-click),
  same for python.
- **Runners** (repo root): `run.bat` (Windows), `run.sh` (Linux/macOS),
  `run.command` (macOS double-click). Same interactive menu; direct invocation
  via arguments passes straight to the pipeline.
- **Python resolution** (`src/python.ts`): `PYTHON` â†’ repo `.venv` (POSIX or
  Windows layout) â†’ `python` â†’ `python3`, probed by importing the required
  modules. npm scripts route Python through `tools/run-python.mjs`, the same
  resolution, so `npm run voice:audition` works on every OS.
- **Chrome/Edge discovery** (`src/chrome-paths.ts`): env override (`CHROME_BIN`
  / `LAZY_NEWS_CHROME`) â†’ well-known install locations per OS â†’ `which`/`where`
  on PATH. Shared by the GitHub CDP harness and the Lazy News Chromium pair.
- **Fonts** (`assets/shared/fonts/`): the latin subsets the renderers use
  (Roboto 400/700/900, Inter 700/900, Inter ExtraBold Italic, Montserrat
  ExtraBold Italic, Roboto Mono 400) are inlined as `@font-face` data URIs at
  render time (`src/font-faces.ts`), so the output is identical on Windows,
  Linux and macOS regardless of installed system fonts.

## Pipeline stages (GitHub channel)

1. **Selection** (`src/github.ts`) â€” rotating discovery modes with hard rejection
   gates and a transparent 0â€“100 score; never-before-used repositories only,
   excluded by full name and node ID from both the history ledger and the
   video archive (`--force` with `--repo` deliberately overrides).
   Tiered priority categories (S: AI; A: finance, cybersecurity, life tools,
   media studio, 3D graphics, scrapers; B: innovation, dev tools) add +12/+10/+6
   and lower the eligibility floor to `SHOWCASE_PRIORITY_MIN_SCORE` (55); the
   `mainstream` mode sweeps one `topic:` query per S/A zone ranked by stars and
   is the default discovery mode (`SHOWCASE_DISCOVER_MODE` overrides); a
   repository matching no priority zone cannot win it.
2. **Facts** (`src/facts.ts`) â€” typed fact ledger with provenance and confidence.
3. **Script** (`src/llm-script.ts`, default; `src/script-composer.ts` for
   `SHOWCASE_SCRIPTER=rule`) â€” Groq writes grounded JSON segments; sanitized and
   mapped onto the same `NarrationPlan` the rest of the pipeline consumes.
4. **Speech** (`src/voice.ts` â†’ `tools/python/chatterbox-tts.py`) â€” Chatterbox-Turbo (350M) with the auditioned mascot reference clip
   locally; speech passes through `src/tts-text.ts` which expands versions,
   dates, acronyms etc. Captions use the authored `captionText` untouched.
5. **Alignment & timeline** (`src/timeline.ts`) â€” measured per-chunk audio durations
   are authoritative; captions, scroll and gestures are rebuilt from them. A too-long
   script is shortened and regenerated, never sped up.
6. **Render** (`src/card.ts`, `src/browser-capture.ts`, `src/render.ts`) â€” real
   mobile-width screenshot of the public GitHub page inside a stationary card;
   FFmpeg crops/composes; `-16 LUFS` loudnorm.
7. **QA** (`src/qa.ts`) â€” per-run `qa.json`; history in `db/showcase-history.db`.

## Visual composition & the preview

Presentation tuning (mascot width/offset/shadow, card geometry and radius,
caption style/motion, callout bubble, impact accents, highlight colours) is
authored in the live preview:

- `npm run preview:launch` starts the helper server and opens
  `tools/preview/github/preview-live.html` in your browser.
- Save writes **`visual-overrides.json`** at the repo root â€” the one file the
  preview owns â€” via `tools/preview/shared/config-writer.ts` (server path) or the
  shared `tools/preview/shared/config-model.js` (browser folder fallback).
- The pipeline merges that file over the committed composition at startup
  (`src/visual-overrides.ts`). Precedence: env var â†’ file â†’ committed default.
  Invalid files are ignored with a warning; the card re-centres from the
  stored width/height.
- The two halves never touch â€” `tests/config-writer.test.ts` asserts the
  preview and the renderer consume the same defaults.

## Repository layout

```
src/            pipeline engine (TypeScript, ESM)
  channels/     channel-specific code (news/)
tools/
  preview/      live preview: server, page, shared model, writer
  python/       Chatterbox-Turbo wrapper, audio aligner, asset prep
  assets/       media processing utilities
  windows/      Chrome launcher helpers
assets/
  github/       GitHub channel artwork (presenter, callout, sfx)
  news/         Lazy News artwork (original, layers, reference)
  shared/fonts/ bundled latin subsets (Roboto, Inter, Montserrat, Roboto Mono)
install/        one-click installers per OS (node + python)
docs/           architecture.md, configuration.md, lazy-news.md, archive/ (historical plans)
samples/        voice auditions (gitignored)
assets/github/voice/  committed mascot voice reference clip
assets/news/voice/    committed commentator voice reference clip
temp/           per-run artifacts + scratch/ for experiments
output/         final MP4s
db/             SQLite history DBs (one per pipeline â€” see db/README.md)
dataset/        archived narration scripts, one per channel (see dataset/README.md)
```

## Cross-cutting rules

- One timeline: measured audio is the single source for captions, scroll and
  gestures â€” nothing else schedules time.
- Nothing is invented: Groq writes only from the fact ledger/README excerpt;
  Lazy News facts must pass the claim-level verifier before reaching the script.
- Failures are loud. There is no silent fallback between writers, and no
  bypass for the Lazy News human gates.

